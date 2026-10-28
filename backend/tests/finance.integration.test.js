const test = require('node:test');
const assert = require('node:assert');
const { pool, api, loginAs, makeUser } = require('./helpers');

test.after(async () => { await pool.end(); });

let customer, financeOp, admin;
const bal = async (agent) => (await api(agent, 'get', '/finance/wallet')).body.data.balance;
const topUp = (a, amount, headers) => api(a, 'post', '/finance/wallet/top-up', { amount }, headers);
const withdraw = (a, amount, headers) => api(a, 'post', '/finance/wallet/withdraw', { amount }, headers);
const transfer = (a, toEmail, amount, extra = {}, headers) => api(a, 'post', '/finance/transfers', { toEmail, amount, ...extra }, headers);
const today = () => new Date().toISOString().slice(0, 10);
const daysAgo = (n) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);
const catId = async (name) => (await pool.query('SELECT id FROM expense_categories WHERE user_id IS NULL AND name = ?', [name]))[0][0].id;
const reconcile = async () => (await api(financeOp, 'get', '/admin/finance/reconcile')).body.data;

test.before(async () => {
  customer = await loginAs('customer'); financeOp = await loginAs('finance'); admin = await loginAs('admin');
});

test('wallet: demo-only, with the SIMULATED notice and limits, starting from seeded demo funds', async () => {
  const w = await api(customer, 'get', '/finance/wallet');
  assert.strictEqual(w.status, 200);
  assert.strictEqual(w.body.data.balance, '250.00');
  assert.strictEqual(w.body.data.demoOnly, true);
  assert.match(w.body.data.notice, /SIMULATED/);
  assert.deepStrictEqual(w.body.data.limits, { perTransaction: '1000.00', maxBalance: '100000.00' });
  const request = require('supertest'); const { app } = require('./helpers');
  assert.strictEqual((await request(app).get('/api/v1/finance/wallet')).status, 401);
  const ov = (await api(customer, 'get', '/finance/overview')).body.data;
  assert.strictEqual(ov.wallet.balance, '250.00');
  assert.strictEqual(ov.recent.length, 1);
  assert.strictEqual(ov.recent[0].type, 'CREDIT');
});

test('expenses: seeded summary is exact (decimal maths, shares, months)', async () => {
  const s = (await api(customer, 'get', '/finance/expenses/summary')).body.data;
  assert.strictEqual(s.total, '147.64');
  assert.strictEqual(s.count, 8);
  const food = s.byCategory.find((c) => c.name === 'Food');
  assert.deepStrictEqual([food.total, food.count], ['50.95', 3]);
  assert.strictEqual(s.byCategory[0].name, 'Food');                                   // sorted biggest first
  assert.strictEqual(Math.round(s.byCategory.reduce((n, c) => n + c.sharePercent, 0)), 100);
  assert.strictEqual(s.byMonth.reduce((n, m) => n + Math.round(Number(m.total) * 100), 0), 14764);
  const list = await api(customer, 'get', '/finance/expenses?pageSize=3');
  assert.strictEqual(list.body.meta.total, 8);
  assert.strictEqual(list.body.meta.sum, '147.64');
  assert.strictEqual(list.body.data.length, 3);
  const foodOnly = await api(customer, 'get', `/finance/expenses?categoryId=${await catId('Food')}`);
  assert.strictEqual(foodOnly.body.meta.sum, '50.95');
  assert.strictEqual((await api(customer, 'get', '/finance/expenses?q=cinema')).body.data.length, 1);
  assert.strictEqual((await api(customer, 'get', `/finance/expenses?from=${daysAgo(10)}&to=${today()}`)).body.meta.total, 4);
});

test('expenses: create, validate, edit, delete; money never goes through floats', async () => {
  const u = await makeUser('expenser@example.com');
  const food = await catId('Food');
  const mk = (b) => api(u.agent, 'post', '/finance/expenses', { categoryId: food, expenseDate: today(), ...b });
  const a = await mk({ amount: '0.1', description: 'one' });
  const b = await mk({ amount: 0.2, description: 'two' });
  assert.strictEqual(a.status, 201);
  assert.strictEqual(a.body.data.expense.amount, '0.10');
  assert.strictEqual((await api(u.agent, 'get', '/finance/expenses')).body.meta.sum, '0.30');   // the classic 0.1 + 0.2 trap
  const bad = [{ amount: '0' }, { amount: '-5' }, { amount: '1.999' }, { amount: 'abc' }, { amount: '12345678' }, { amount: '5', expenseDate: daysAgo(-5) },
    { amount: '5', expenseDate: daysAgo(2000) }, { amount: '5', expenseDate: '2027-02-30' }, { amount: '5', categoryId: 999999 }, { amount: '5', note: 'x' }, { amount: '5', user_id: 1 }];
  for (const x of bad) assert.strictEqual((await mk(x)).status, 422, JSON.stringify(x));
  const id = a.body.data.expense.id;
  const edit = await api(u.agent, 'patch', `/finance/expenses/${id}`, { amount: '4.55', description: 'edited' });
  assert.strictEqual(edit.body.data.expense.amount, '4.55');
  assert.strictEqual((await api(u.agent, 'patch', `/finance/expenses/${id}`, {})).status, 422);
  assert.strictEqual((await api(u.agent, 'patch', `/finance/expenses/${id}`, { amount: '0' })).status, 422);
  assert.strictEqual((await api(u.agent, 'delete', `/finance/expenses/${b.body.data.expense.id}`)).status, 200);
  assert.strictEqual((await api(u.agent, 'delete', `/finance/expenses/${b.body.data.expense.id}`)).status, 404);
  assert.strictEqual((await api(u.agent, 'get', '/finance/expenses')).body.meta.sum, '4.55');
});

test('expenses: strictly private; categories are system or your own', async () => {
  const [[e]] = await pool.query("SELECT e.id FROM expenses e JOIN users u ON u.id = e.user_id WHERE u.email = 'customer@tssa.test' LIMIT 1");
  const other = await makeUser('snoop@example.com');
  assert.strictEqual((await api(other.agent, 'patch', `/finance/expenses/${e.id}`, { amount: '1' })).status, 404);
  assert.strictEqual((await api(other.agent, 'delete', `/finance/expenses/${e.id}`)).status, 404);
  assert.strictEqual((await api(other.agent, 'get', '/finance/expenses')).body.meta.total, 0);
  assert.strictEqual((await api(other.agent, 'get', '/finance/expenses/summary')).body.data.total, '0.00');
  const mine = await api(other.agent, 'post', '/finance/categories', { name: 'Hobbies' });
  assert.strictEqual(mine.status, 201);
  assert.strictEqual((await api(other.agent, 'post', '/finance/categories', { name: 'hobbies' })).status, 409);   // duplicate (case-insensitive)
  assert.strictEqual((await api(other.agent, 'post', '/finance/categories', { name: 'Food' })).status, 409);      // clashes with a system category
  assert.ok((await api(other.agent, 'get', '/finance/categories')).body.data.some((c) => c.name === 'Hobbies' && !c.isSystem));
  assert.ok(!(await api(customer, 'get', '/finance/categories')).body.data.some((c) => c.name === 'Hobbies'));
  const ok = await api(other.agent, 'post', '/finance/expenses', { categoryId: mine.body.data.id, amount: '3', expenseDate: today() });
  assert.strictEqual(ok.status, 201);
  const stolen = await api(customer, 'post', '/finance/expenses', { categoryId: mine.body.data.id, amount: '3', expenseDate: today() });
  assert.strictEqual(stolen.status, 422);                                                                          // can't use someone else's category
});

test('top-up and withdraw: ledger entry per movement, limits, validation, idempotent replay', async () => {
  const u = await makeUser('mover@example.com');
  assert.strictEqual(await bal(u.agent), '0.00');
  const t = await topUp(u.agent, '100');
  assert.strictEqual(t.status, 201);
  assert.strictEqual(t.body.data.transaction.type, 'CREDIT');
  assert.strictEqual(t.body.data.transaction.direction, 'IN');
  assert.match(t.body.data.transaction.reference, /^DT-[A-Z2-9]{8}$/);
  assert.match(t.body.data.notice, /SIMULATED/);
  assert.strictEqual(await bal(u.agent), '100.00');
  const [[le]] = await pool.query("SELECT direction, amount FROM ledger_entries WHERE transaction_id = ?", [t.body.data.transaction.id]);
  assert.deepStrictEqual([le.direction, le.amount], ['CREDIT', '100.00']);
  for (const bad of ['0', '-1', '1.005', '1000.01', 'lots', '']) assert.strictEqual((await topUp(u.agent, bad)).status, 422, `topup ${bad}`);
  assert.strictEqual((await api(u.agent, 'post', '/finance/wallet/top-up', { amount: '5', balance: '999999' })).status, 422);
  assert.strictEqual((await topUp(u.agent, '1000')).status, 201);                                                  // exactly the limit is fine

  const key = { 'Idempotency-Key': 'fin-topup-key-001' };
  const a = await topUp(u.agent, '10', key); const b = await topUp(u.agent, '10', key);
  assert.strictEqual(b.headers['idempotent-replayed'], 'true');
  assert.strictEqual(a.body.data.transaction.reference, b.body.data.transaction.reference);
  assert.strictEqual(await bal(u.agent), '1110.00');                                                               // credited once

  assert.strictEqual((await withdraw(u.agent, '110.50')).status, 201);
  assert.strictEqual(await bal(u.agent), '999.50');
  assert.strictEqual((await withdraw(u.agent, '5000')).status, 422);                                               // over the per-transaction limit
  const broke = await withdraw(u.agent, '999.51');                                                                 // one cent too much
  assert.strictEqual(broke.status, 409);
  assert.strictEqual(broke.body.error.code, 'INSUFFICIENT_FUNDS');
  assert.strictEqual(await bal(u.agent), '999.50');                                                                // a refused withdrawal changes nothing
  assert.strictEqual((await withdraw(u.agent, '999.50')).status, 201);                                             // the exact balance is allowed
  assert.strictEqual(await bal(u.agent), '0.00');
});

/** Fund a wallet THROUGH the ledger (a real transaction + entry), so reconciliation stays truthful. */
async function seedFunds(userId, amount) {
  const [[w]] = await pool.query('SELECT id FROM wallets WHERE user_id = ?', [userId]);
  const [t] = await pool.query("INSERT INTO demo_transactions (reference, wallet_id, type, amount, status, description) VALUES (?, ?, 'CREDIT', ?, 'DEMO_COMPLETED', 'test funding')", [`DT-T${String(Math.random()).slice(2, 9)}`, w.id, amount]);
  await pool.query("INSERT INTO ledger_entries (transaction_id, wallet_id, direction, amount) VALUES (?, ?, 'CREDIT', ?)", [t.insertId, w.id, amount]);
  await pool.query('UPDATE wallets SET balance = balance + ? WHERE id = ?', [amount, w.id]);
}

test('wallet: cap on demo balance, and the database refuses a negative balance', async () => {
  const u = await makeUser('whale@example.com');
  await seedFunds(u.id, '99999.50');
  const res = await topUp(u.agent, '1');
  assert.strictEqual(res.status, 409);
  assert.strictEqual(res.body.error.code, 'WALLET_LIMIT');
  assert.strictEqual(await bal(u.agent), '99999.50');                                                              // refused: nothing changed
  assert.strictEqual((await topUp(u.agent, '0.50')).status, 201);
  assert.strictEqual(await bal(u.agent), '100000.00');
  await assert.rejects(pool.query('UPDATE wallets SET balance = -1 WHERE user_id = ?', [u.id]));                   // CHECK constraint backstop
  assert.strictEqual(await bal(u.agent), '100000.00');
});

test('no overdraft under pressure: 10 simultaneous withdrawals of 30.00 from 100.00 -> exactly 3 succeed', async () => {
  const u = await makeUser('racer-wallet@example.com');
  await topUp(u.agent, '100');
  const results = await Promise.all(Array.from({ length: 10 }, () => withdraw(u.agent, '30')));
  assert.strictEqual(results.filter((r) => r.status === 201).length, 3);
  assert.strictEqual(results.filter((r) => r.status === 409).length, 7);
  assert.strictEqual(await bal(u.agent), '10.00');
  const [[{ n }]] = await pool.query("SELECT COUNT(*) AS n FROM demo_transactions t JOIN wallets w ON w.id = t.wallet_id WHERE w.user_id = ? AND t.type = 'DEBIT'", [u.id]);
  assert.strictEqual(Number(n), 3);
});

test('transfer: both legs, correct directions, counterparty names, notification, validation', async () => {
  const alice = await makeUser('alice-pay@example.com'); const bob = await makeUser('bob-pay@example.com');
  await topUp(alice.agent, '200');
  const t = await transfer(alice.agent, 'bob-pay@example.com', '75.25', { note: 'Dinner split' });
  assert.strictEqual(t.status, 201);
  assert.strictEqual(t.body.data.transaction.type, 'TRANSFER_OUT');
  assert.strictEqual(t.body.data.transaction.direction, 'OUT');
  assert.strictEqual(t.body.data.transaction.counterparty, 'User bob-pay');
  assert.strictEqual(await bal(alice.agent), '124.75');
  assert.strictEqual(await bal(bob.agent), '75.25');
  const bobTx = (await api(bob.agent, 'get', '/finance/transactions')).body.data[0];
  assert.deepStrictEqual([bobTx.type, bobTx.direction, bobTx.amount, bobTx.counterparty, bobTx.description], ['TRANSFER_IN', 'IN', '75.25', 'User alice-pay', 'Dinner split']);
  const [[pair]] = await pool.query("SELECT a.related_transaction_id AS ar, b.related_transaction_id AS br, a.id AS aid, b.id AS bid FROM demo_transactions a JOIN demo_transactions b ON b.id = a.related_transaction_id WHERE a.type = 'TRANSFER_OUT' AND a.id = ?", [t.body.data.transaction.id]);
  assert.deepStrictEqual([pair.ar, pair.br], [pair.bid, pair.aid]);                                                // legs point at each other
  const notes = (await api(bob.agent, 'get', '/notifications')).body.data;
  assert.ok(notes.some((n) => n.type === 'TRANSFER_RECEIVED' && /75\.25/.test(n.title)));
  assert.ok(!JSON.stringify(notes).includes('alice-pay@example.com'));                                             // no email leaked to the recipient

  assert.strictEqual((await transfer(alice.agent, 'alice-pay@example.com', '1')).status, 422);                    // self
  assert.strictEqual((await transfer(alice.agent, 'nobody@example.com', '1')).status, 422);                       // unknown
  assert.strictEqual((await transfer(alice.agent, 'bob-pay@example.com', '500')).status, 409);                    // insufficient
  assert.strictEqual((await transfer(alice.agent, 'bob-pay@example.com', '2000')).status, 422);                   // over limit
  for (const bad of ['0', '-3', '1.234', 'x']) assert.strictEqual((await transfer(alice.agent, 'bob-pay@example.com', bad)).status, 422, bad);
  assert.strictEqual((await api(alice.agent, 'post', '/finance/transfers', { toEmail: 'bob-pay@example.com', amount: '1', fromUserId: 1 })).status, 422);
  await pool.query("UPDATE users SET status = 'SUSPENDED' WHERE id = ?", [bob.id]);
  assert.strictEqual((await transfer(alice.agent, 'bob-pay@example.com', '1')).status, 422);                      // suspended recipients can't receive
  assert.strictEqual(await bal(alice.agent), '124.75');                                                            // failed attempts moved nothing
  await pool.query("UPDATE users SET status = 'ACTIVE' WHERE id = ?", [bob.id]);
});

test('transfer: double-submit with one Idempotency-Key moves money once', async () => {
  const a = await makeUser('idem-a@example.com'); await makeUser('idem-b@example.com');
  await topUp(a.agent, '50');
  const key = { 'Idempotency-Key': 'fin-transfer-key-1' };
  const [x, y] = [await transfer(a.agent, 'idem-b@example.com', '20', {}, key), await transfer(a.agent, 'idem-b@example.com', '20', {}, key)];
  assert.strictEqual(y.headers['idempotent-replayed'], 'true');
  assert.strictEqual(x.body.data.transaction.reference, y.body.data.transaction.reference);
  assert.strictEqual(await bal(a.agent), '30.00');
  const pair = await Promise.all([transfer(a.agent, 'idem-b@example.com', '5', {}, { 'Idempotency-Key': 'fin-transfer-key-2' }), transfer(a.agent, 'idem-b@example.com', '5', {}, { 'Idempotency-Key': 'fin-transfer-key-2' })]);
  assert.ok(pair.some((r) => r.status === 201));
  assert.strictEqual(await bal(a.agent), '25.00');                                                                 // concurrent double-click: still once
});

test('no deadlocks, no lost money: 20 transfers racing in BOTH directions between two wallets', async () => {
  const a = await makeUser('ping@example.com'); const b = await makeUser('pong@example.com');
  await topUp(a.agent, '500'); await topUp(b.agent, '500');
  const jobs = [
    ...Array.from({ length: 10 }, () => transfer(a.agent, 'pong@example.com', '10')),
    ...Array.from({ length: 10 }, () => transfer(b.agent, 'ping@example.com', '7')),
  ];
  const results = await Promise.all(jobs);
  assert.deepStrictEqual(results.map((r) => r.status), Array(20).fill(201));
  assert.strictEqual(await bal(a.agent), '470.00');                                                                // 500 - 100 + 70
  assert.strictEqual(await bal(b.agent), '530.00');                                                                // 500 + 100 - 70
  const total = Number(await bal(a.agent)) + Number(await bal(b.agent));
  assert.strictEqual(total, 1000);                                                                                 // money is conserved
});

test('transactions: own history only, filters and pagination', async () => {
  const u = await makeUser('history@example.com'); await makeUser('history-peer@example.com');
  await topUp(u.agent, '300'); await withdraw(u.agent, '50'); await transfer(u.agent, 'history-peer@example.com', '25');
  const all = await api(u.agent, 'get', '/finance/transactions');
  assert.strictEqual(all.body.meta.total, 3);
  assert.deepStrictEqual(all.body.data.map((t) => t.type), ['TRANSFER_OUT', 'DEBIT', 'CREDIT']);                    // newest first
  assert.strictEqual((await api(u.agent, 'get', '/finance/transactions?type=DEBIT')).body.data.length, 1);
  assert.strictEqual((await api(u.agent, 'get', '/finance/transactions?status=REVERSED')).body.data.length, 0);
  assert.strictEqual((await api(u.agent, 'get', '/finance/transactions?pageSize=2&page=2')).body.data.length, 1);
  assert.strictEqual((await api(u.agent, 'get', `/finance/transactions?from=${today()}&to=${today()}`)).body.meta.total, 3);
  assert.strictEqual((await api(u.agent, 'get', '/finance/transactions?type=NOPE')).status, 422);
  const peer = await loginAs('customer');
  assert.ok(!(await api(peer, 'get', '/finance/transactions?pageSize=100')).body.data.some((t) => all.body.data.some((x) => x.reference === t.reference)));
});

test('finance operator: aggregates and MASKED identities; customers are blocked; admin sees full email', async () => {
  for (const url of ['/admin/finance/summary', '/admin/finance/transactions', '/admin/finance/reconcile']) {
    assert.strictEqual((await api(customer, 'get', url)).status, 403, url);
    assert.strictEqual((await api(await loginAs('hotel'), 'get', url)).status, 403, `hotel ${url}`);
  }
  const s = (await api(financeOp, 'get', '/admin/finance/summary')).body.data;
  assert.match(s.notice, /SIMULATED/);
  assert.ok(s.wallets >= 6 && Number(s.totalDemoBalance) > 0);
  assert.ok(s.transactionsByType.some((t) => t.type === 'TRANSFER_OUT'));
  const list = await api(financeOp, 'get', '/admin/finance/transactions?pageSize=100');
  const blob = JSON.stringify(list.body);
  assert.ok(!/[a-z0-9._-]+@(example|tssa)\.(com|test)/.test(blob.replace(/\*\*\*@/g, '')) || /\*\*\*@/.test(blob));
  assert.ok(list.body.data.every((t) => /^.\*\*\*@/.test(t.holderEmail)));                                        // every email masked
  assert.ok(!list.body.data.some((t) => t.holderEmail === 'customer@tssa.test'));
  const adminList = await api(admin, 'get', '/admin/finance/transactions?pageSize=100');
  assert.ok(adminList.body.data.some((t) => t.holderEmail === 'customer@tssa.test'));                             // admin: full
  assert.ok((await api(financeOp, 'get', '/admin/finance/transactions?q=DT-')).body.data.length > 0);
});

test('reversal: top-up, withdrawal and transfer (both legs), all append-only and audited', async () => {
  const a = await makeUser('rev-a@example.com'); const b = await makeUser('rev-b@example.com');
  const rev = (id, reason = 'Customer dispute') => api(financeOp, 'post', `/admin/finance/transactions/${id}/reverse`, { reason });

  const top = (await topUp(a.agent, '100')).body.data.transaction;
  assert.strictEqual((await rev(top.id)).status, 200);                                                             // CREDIT reversed -> debit
  assert.strictEqual(await bal(a.agent), '0.00');
  assert.strictEqual((await rev(top.id)).status, 409);                                                             // can't reverse twice
  assert.strictEqual((await api(a.agent, 'get', '/finance/transactions?status=REVERSED')).body.data.length, 1);
  const history = (await api(a.agent, 'get', '/finance/transactions')).body.data;
  const rv = history.find((t) => t.type === 'REVERSAL');
  assert.deepStrictEqual([rv.direction, rv.amount], ['OUT', '100.00']);
  assert.match(rv.description, /Reversal of DT-.*Customer dispute/);

  await topUp(a.agent, '100');
  const wd = (await withdraw(a.agent, '40')).body.data.transaction;
  assert.strictEqual((await rev(wd.id)).status, 200);                                                              // DEBIT reversed -> credit
  assert.strictEqual(await bal(a.agent), '100.00');

  const tr = (await transfer(a.agent, 'rev-b@example.com', '60')).body.data.transaction;
  const inLeg = (await api(b.agent, 'get', '/finance/transactions')).body.data[0];
  assert.strictEqual((await rev(inLeg.id)).status, 409);                                                           // must reverse from the sending side
  const r = await rev(tr.id);
  assert.strictEqual(r.body.data.legsReversed, 2);
  assert.strictEqual(await bal(a.agent), '100.00');
  assert.strictEqual(await bal(b.agent), '0.00');
  assert.ok((await api(b.agent, 'get', '/finance/transactions?status=REVERSED')).body.data.length === 1);
  const notes = (await api(b.agent, 'get', '/notifications')).body.data;
  assert.ok(notes.some((n) => n.type === 'TRANSACTION_REVERSED'));

  // Recipient already spent the money -> refused, and NOTHING changes (not even the sender's side).
  const tr2 = (await transfer(a.agent, 'rev-b@example.com', '50')).body.data.transaction;
  await withdraw(b.agent, '40');
  const before = [await bal(a.agent), await bal(b.agent)];
  const blocked = await rev(tr2.id);
  assert.strictEqual(blocked.status, 409);
  assert.deepStrictEqual([await bal(a.agent), await bal(b.agent)], before);
  assert.strictEqual((await api(a.agent, 'get', '/finance/transactions?status=REVERSED')).body.data.length, 3);    // still 3: nothing new was reversed

  assert.strictEqual((await api(financeOp, 'post', `/admin/finance/transactions/${tr2.id}/reverse`, {})).status, 422);   // reason required
  assert.strictEqual((await api(a.agent, 'post', `/admin/finance/transactions/${tr2.id}/reverse`, { reason: 'self-service' })).status, 403); // customers can't
  assert.strictEqual((await rev(999999)).status, 404);
  assert.strictEqual((await rev(rv.id)).status, 409);                                                              // a reversal can't itself be reversed
  const [acts] = await pool.query("SELECT metadata_redacted AS m FROM audit_logs WHERE action = 'DEMO_TRANSACTION_REVERSED' ORDER BY id DESC LIMIT 1");
  assert.ok(String(typeof acts[0].m === 'string' ? acts[0].m : JSON.stringify(acts[0].m)).includes('Customer dispute'));
});

test('ledger is append-only: entries cannot be edited or deleted, even by the app database user', async () => {
  await assert.rejects(pool.query("UPDATE ledger_entries SET amount = '999.99' LIMIT 1"), /immutable/);
  await assert.rejects(pool.query('DELETE FROM ledger_entries LIMIT 1'), /immutable/);
  const [[{ n }]] = await pool.query('SELECT COUNT(*) AS n FROM ledger_entries');
  assert.ok(Number(n) > 0);
});

test('integrity: every wallet balance equals its ledger, and money is conserved system-wide', async () => {
  const r = await reconcile();
  assert.strictEqual(r.ok, true, JSON.stringify(r.mismatches));
  assert.ok(r.checkedWallets >= 20);
  const [[{ bal: wallets }]] = await pool.query('SELECT COALESCE(SUM(balance),0) AS bal FROM wallets');
  const [[{ net }]] = await pool.query("SELECT COALESCE(SUM(CASE direction WHEN 'CREDIT' THEN amount ELSE -amount END),0) AS net FROM ledger_entries");
  assert.strictEqual(String(wallets), String(net));
  // reconcile really detects drift (tamper with a balance, then restore it)
  await pool.query("UPDATE wallets SET balance = balance + 1 WHERE user_id = (SELECT id FROM users WHERE email = 'customer@tssa.test')");
  const bad = await reconcile();
  assert.strictEqual(bad.ok, false);
  assert.strictEqual(bad.mismatches.length, 1);
  await pool.query("UPDATE wallets SET balance = balance - 1 WHERE user_id = (SELECT id FROM users WHERE email = 'customer@tssa.test')");
  assert.strictEqual((await reconcile()).ok, true);
});

test('audit: money actions are recorded as simulated, with no emails or secrets', async () => {
  const [acts] = await pool.query("SELECT DISTINCT action FROM audit_logs WHERE action LIKE 'DEMO_%' OR action LIKE 'EXPENSE_%'");
  for (const a of ['DEMO_TOPUP', 'DEMO_WITHDRAWAL', 'DEMO_TRANSFER', 'DEMO_TRANSACTION_REVERSED', 'EXPENSE_CREATED', 'EXPENSE_UPDATED', 'EXPENSE_DELETED']) assert.ok(acts.some((r) => r.action === a), a);
  const [rows] = await pool.query("SELECT metadata_redacted AS m FROM audit_logs WHERE action IN ('DEMO_TOPUP','DEMO_TRANSFER')");
  const blob = JSON.stringify(rows);
  assert.ok(blob.includes('simulated'));
  assert.ok(!/@example\.com|@tssa\.test/.test(blob));
  const [[{ n }]] = await pool.query("SELECT COUNT(*) AS n FROM audit_logs WHERE action LIKE 'DEMO_%' AND actor_user_id IS NULL");
  assert.strictEqual(Number(n), 0);
});

test('dashboard balance matches the wallet', async () => {
  const s = (await api(customer, 'get', '/dashboard/summary')).body.data;
  assert.strictEqual(s.demoBalance, await bal(customer));
});
