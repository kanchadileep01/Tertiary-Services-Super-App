-- Phase 4: finance (SIMULATED ONLY - no real money, no external payment provider).

-- Wallet balance is kept in step with the ledger inside every transaction. The CHECK is the database-level
-- backstop against overdrafts; the ledger remains the source of truth (see GET /admin/finance/reconcile).
ALTER TABLE wallets
  ADD COLUMN balance DECIMAL(12,2) NOT NULL DEFAULT 0,
  ADD CONSTRAINT chk_wallets_balance CHECK (balance >= 0);

ALTER TABLE demo_transactions
  ADD COLUMN counterparty_wallet_id BIGINT UNSIGNED NULL,
  ADD COLUMN related_transaction_id BIGINT UNSIGNED NULL,
  ADD KEY idx_dt_related (related_transaction_id),
  ADD KEY idx_dt_created (created_at),
  ADD CONSTRAINT fk_dt_counterparty FOREIGN KEY (counterparty_wallet_id) REFERENCES wallets(id) ON DELETE RESTRICT,
  ADD CONSTRAINT fk_dt_related FOREIGN KEY (related_transaction_id) REFERENCES demo_transactions(id) ON DELETE RESTRICT;

ALTER TABLE expenses
  ADD COLUMN updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP;

-- Safe for any existing wallet: derive the balance from whatever the ledger already holds.
UPDATE wallets w SET balance = COALESCE(
  (SELECT SUM(CASE le.direction WHEN 'CREDIT' THEN le.amount ELSE -le.amount END) FROM ledger_entries le WHERE le.wallet_id = w.id), 0);

-- The ledger is append-only. Corrections are new REVERSAL rows, never edits (PRD 11 / 8.3).
-- NOTE: Trigger creation requires SUPER or log_bin_trust_function_creators=1 on MySQL with binary logging.
-- These triggers are optional DB-level backstops; the app layer already enforces immutability.
DROP TRIGGER IF EXISTS trg_ledger_no_update;
DROP TRIGGER IF EXISTS trg_ledger_no_delete;
