const { AppError } = require('../utils/errors');
const { toCents, fromCents } = require('../utils/money');
const { generateReference } = require('../utils/reference');
const rules = require('./rules');

/**
 * Lock wallets in ID ORDER (always) so two people transferring to each other at the same moment
 * can never deadlock. Returns Map(id -> {id, user_id, balance, currency}).
 */
async function lockWallets(conn, ids) {
  const unique = [...new Set(ids)];
  const [rows] = await conn.query('SELECT id, user_id, balance, currency FROM wallets WHERE id IN (?) ORDER BY id FOR UPDATE', [unique]);
  return new Map(rows.map((r) => [r.id, r]));
}

const insufficient = (balance) => new AppError(409, 'INSUFFICIENT_FUNDS', `Not enough demo funds. Your balance is ${balance}.`, { balance });

/**
 * Post ONE ledger movement: a demo_transactions row, one immutable ledger entry, and the guarded balance update,
 * all inside the caller's transaction (the caller must already hold the wallet row lock).
 */
async function postEntry(conn, { wallet, type, direction, cents, description, counterpartyWalletId = null, relatedTransactionId = null }) {
  const amount = fromCents(cents);
  if (direction === 'DEBIT') {
    const [u] = await conn.query('UPDATE wallets SET balance = balance - ? WHERE id = ? AND balance >= ?', [amount, wallet.id, amount]);
    if (!u.affectedRows) throw insufficient(wallet.balance);
  } else {
    const max = fromCents(rules.WALLET_MAX_CENTS);
    const [u] = await conn.query('UPDATE wallets SET balance = balance + ? WHERE id = ? AND balance + ? <= ?', [amount, wallet.id, amount, max]);
    if (!u.affectedRows) throw new AppError(409, 'WALLET_LIMIT', `A demo wallet can hold at most ${max}.`);
  }
  let id; let reference;
  for (let attempt = 0; attempt < 3; attempt++) {
    reference = generateReference('demoTransaction');
    try {
      const [r] = await conn.query(
        `INSERT INTO demo_transactions (reference, wallet_id, type, amount, status, description, counterparty_wallet_id, related_transaction_id)
         VALUES (?, ?, ?, ?, 'DEMO_COMPLETED', ?, ?, ?)`,
        [reference, wallet.id, type, amount, description, counterpartyWalletId, relatedTransactionId]);
      id = r.insertId; break;
    } catch (err) { if (err.code !== 'ER_DUP_ENTRY' || attempt === 2) throw err; }
  }
  await conn.query('INSERT INTO ledger_entries (transaction_id, wallet_id, direction, amount) VALUES (?, ?, ?, ?)', [id, wallet.id, direction, amount]);
  // keep the in-memory copy honest for later checks within the same transaction
  wallet.balance = fromCents(toCents(wallet.balance) + (direction === 'CREDIT' ? cents : -cents));
  return { id, reference };
}

module.exports = { lockWallets, postEntry, insufficient };
