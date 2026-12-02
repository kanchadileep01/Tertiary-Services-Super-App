# Tertiary Services Super App (TSSA)

One login, one dashboard, four service modules (Hospitality, Finance, Entertainment, Retail) on a shared backend and database.
Student prototype built from `docs/Tertiary_Services_Super_App_PRD.docx`. **All finance and payments are simulated. No real money moves.**

**Stack:** React (Vite) + Node.js/Express + MySQL.

## Status

| PRD phase | State |
| --- | --- |
| Phase 0: Foundation (repo, env config, full MySQL schema, error format, health endpoint, base UI) | Done |
| Phase 1: Identity and shared shell (register/login/logout, roles, profile, password reset, protected routes, dashboard, admin users/roles/audit) | Done |
| Phase 2: Hospitality + Entertainment (browse/search, booking, reservations, cancellation, operator consoles, notifications) | Done |
| Phase 3: Retail (catalogue, cart, stock-safe checkout, orders, store-operator console) | Done |
| Phase 4: Finance (expenses, demo wallet and ledger, simulated transfers, operator oversight) | Done |
| Phase 5: AI Enhancements (Smart Search, Floating Chatbot, Recommendations, Financial Insights) | Done |
| Phase 6: Admin reports, notification polish, accessibility and performance pass, deployment notes | Next |

### What the AI Enhancement adds

- **Global AI Smart Search:** Natural-language search across Hospitality, Entertainment, Retail, and Finance. Understands user intents, budget caps, locations, and categories, returning structured live MySQL records. Includes live autocomplete and search history.
- **AI Chatbot & Concierge:** Floating conversational assistant accessible from any screen with contextual awareness of the active module (`hospitality`, `entertainment`, `retail`, `finance`, or `general`). Powered by Gemini backend integration with resilient built-in fallback NLP.
- **Authorized Tool Execution & Function Calling:** Directly queries rooms, live availability, events, ticket remaining capacities, product comparisons, order tracking, and expense breakdowns with strict RBAC and user-data scoping.
- **Action Confirmation Gates:** State-changing requests (booking rooms or simulated transfers) require explicit user confirmation before any transaction is executed.
- **Recommended for You:** Grounded recommendations based on user order history and activity, strictly avoiding hallucinated products or inventory.
- **AI Insights:** Personal expense breakdowns, category share bars, and cross-sector super-app engagement analytics. All finance interactions maintain the mandatory simulated disclaimer.

Implemented requirements: FR-AUTH-01..04, FR-PROF-01, FR-DASH-01, FR-ADM-01, FR-ADM-03, FR-AUD-01, FR-SEARCH-01, FR-NOT-01 (in-app), NFR-03/04/10 baseline, plus the hospitality and entertainment functional requirements (browse, availability, booking, cancellation, operator management, attendee export).

### What Phase 2 adds

- **Hospitality:** search rooms by dates, guests, price and area (booked rooms are hidden); live availability and price; booking with a price snapshot; my bookings (upcoming/past) with cancellation; operator console for properties, rooms and a booking queue with a state machine (confirmed, checked in, checked out, cancelled, no-show).
- **Entertainment:** browse and filter published upcoming events; ticket types with live remaining counts; reserve and cancel tickets; organiser console for events, ticket types, publish/unpublish, cancellation (customers are notified) and an attendee list with CSV export.
- **Shared:** notification bell and inbox; duplicate-submit protection via an `Idempotency-Key` header; operator scoping (an operator only ever sees their own properties/events; admins see all).

- **Retail:** browse and search the catalogue (category, price, in-stock, sorting); a private cart that always shows live prices and flags items that ran out; checkout with a delivery address and a simulated payment; order history with a progress tracker; cancel until processing starts (stock goes back). Store operators get an order queue with a state machine and delivery addresses, product create/edit/deactivate, and stock adjustments by delta with a required reason and a low-stock filter.
- **Money and stock safety:** totals are computed in integer cents (8% tax, 5.00 flat shipping, free over 50.00; change them in `services/rules.js`). Checkout locks the products in id order, re-checks stock, deducts atomically and is all-or-nothing. If you send the total you saw, the server refuses with `PRICE_CHANGED` when it no longer matches.

- **Finance (all SIMULATED, with the notice on every finance screen):** personal expense tracking (system and your own categories, edit/delete, filters, exact summaries by category and month); a demo wallet whose balance comes from an append-only ledger; simulated top-up, withdrawal and user-to-user transfer (by email); full transaction history with filters; a finance operator console with totals, masked identities, reversals and a ledger integrity check.
- **Ledger safety:** ledger rows can never be edited or deleted (database triggers enforce it); corrections are new REVERSAL entries. The wallet balance has a database CHECK (never negative) and is reconciled against the ledger by `GET /admin/finance/reconcile`. Transfers lock both wallets in id order, so two people paying each other at once can't deadlock or lose money.

### Business rules you can change in one place

| Rule | Where |
| --- | --- |
| Free cancellation until 24 h before check-in (00:00 UTC) / before event start | `backend/src/services/rules.js` (`CANCEL_CUTOFF_HOURS`) |
| Tax rate, shipping, free-shipping threshold, low-stock level, max 20 per cart line, order cancel window | `backend/src/services/rules.js` |
| Max stay 30 nights; max 10 tickets per reservation | `modules/hospitality/routes.js`, `modules/entertainment/routes.js` |
| Finance limits (1,000.00 per top-up/withdrawal/transfer, 100,000.00 maximum demo balance, expense history window) | `backend/src/services/rules.js` |
| Booking state transitions | `backend/src/services/rules.js` (`BOOKING_TRANSITIONS`) |
| Dates are UTC; check-in is the date at 00:00 UTC | documented in the cancellation policy text shown to users |

## Setup

Prerequisites: Node.js 18+ (LTS), npm, MySQL 8 (MariaDB 10.5+ also works).

```bash
# 1. Database user (once). Run in the mysql shell as root:
#    CREATE USER IF NOT EXISTS 'tssa'@'localhost' IDENTIFIED BY 'choose-a-password';
#    ALTER USER 'tssa'@'localhost' IDENTIFIED BY 'choose-a-password';
#    GRANT ALL PRIVILEGES ON tssa.*      TO 'tssa'@'localhost';
#    GRANT ALL PRIVILEGES ON tssa_test.* TO 'tssa'@'localhost';   -- for the test suite
#    The databases do not need to exist yet; the migrate script creates them
#    (this needs the CREATE privilege on those names, which the grants above provide).
#    If login reports ER_ACCESS_DENIED_ERROR, run the ALTER USER and GRANT statements
#    again with the same password used for DB_PASSWORD below.

# 2. Configure the backend once
copy backend\.env.example backend\.env      (macOS/Linux: cp backend/.env.example backend/.env)
#    then open backend/.env and set DB_PASSWORD to that same MySQL password

# 3. From the TOP folder (the one containing this README): install, create the database, run both apps
npm install                   # installs the root tools plus backend and frontend dependencies
npm run db:reset              # creates the schema and loads demo data
npm run dev                   # API on http://localhost:4000, app on http://localhost:5173
```

If the API is already running when you change `backend/.env`, restart it so it picks up the new credentials.

Upgrading a database from an earlier phase? Run `npm run migrate` then `npm run seed` instead of `db:reset`; it keeps your data.

Prefer two terminals? `cd backend && npm install && npm run dev`, and `cd frontend && npm install && npm run dev`.

Demo logins (seed data, **demo only**):

| Email | Password | Roles |
| --- | --- | --- |
| admin@tssa.test | Admin#12345 | admin, customer |
| customer@tssa.test | Customer#12345 | customer (starts with 250.00 demo funds and 8 sample expenses) |
| hotel@tssa.test | Hotel#123456 | hospitality_operator (manages the two seeded hotels) |
| events@tssa.test | Events#12345 | event_operator (organises the seeded events) |
| retail@tssa.test | Retail#12345 | retail_operator (runs the store: all products and orders) |
| finance@tssa.test | Finance#12345 | finance_operator (sees totals and masked data; can reverse demo transactions) |

Password reset has no email provider in the prototype: the reset link is printed in the **backend console**.

## Tests

```bash
cd backend
npm test      # (from the top folder works too) unit + API integration tests against the tssa_test database, wiped and rebuilt each run
```

The suite has 96 tests. The integration tests cover: registration rules, no self-assigned roles, generic login errors, CSRF header, cookie flags, RBAC 401/403, per-user data scoping, immediate effect of suspension, password reset (single use, expiry), self-lockout guards, audit logging and redaction, plus Phase 2: overlap rules, price snapshots, 6 simultaneous bookings of one room (exactly one wins), 12 simultaneous buyers for 5 tickets (exactly 5 win, never oversold), duplicate-submit replay, cancellation windows, state machine, operator isolation, event cancellation with notifications, CSV formula-injection safety, plus Phase 3: 10 shoppers racing for the last 5 units (exactly 5 orders, stock ends at 0), shoppers with the same items in opposite cart order (no deadlocks), all-or-nothing checkout, price/name snapshots on orders, cancel restocks exactly once, stock adjustments never below zero, and addresses kept out of the audit log. Phase 4 adds: no overdraft (10 simultaneous withdrawals of 30.00 from 100.00 let exactly 3 through), 20 transfers racing in both directions (no deadlock, money conserved to the cent), idempotent top-ups/transfers, append-only ledger, reversals of top-ups, withdrawals and both legs of a transfer (refused with nothing changed if the money was already spent), masked operator views, wallet-vs-ledger reconciliation that detects tampering, and per-user privacy of expenses.

## Backup and restore (NFR-11)

```bash
mysqldump -u tssa -p tssa > tssa-backup.sql
mysql -u tssa -p tssa < tssa-backup.sql
```

## Layout

```
backend/
  migrations/   SQL schema (applied in order by scripts/migrate.js)
  seed/         idempotent demo data
  src/config, middleware, utils, services
  src/modules/{auth,users,dashboard,admin,hospitality,entertainment,retail,finance,notifications}
      (hospitality/, entertainment/, retail/ and finance/ each have routes.js for customers and manage.js for operators)
  tests/
frontend/src/   components, context, pages, services (API client)
docs/           PRD and API notes
```

## Security notes (baseline, not certification)

- bcrypt password hashes (cost 12); sessions in an HTTP-only, SameSite=Lax cookie (Secure in production).
- Identity is taken only from the session; roles are re-read from the database on every request.
- All writes require an `X-Requested-With: tssa-web` header (CSRF defence) and a narrow CORS allow-list.
- Zod validation with strict schemas (unknown fields rejected), parameterised SQL, Helmet, auth rate limiting.
- Audit log redacts passwords, tokens and card-like fields.
- Never commit `.env`. Seed passwords are for local demos only; the seed refuses to run when `NODE_ENV=production`.

## Conventions for the next phases

- Money is `DECIMAL(12,2)` and travels as a **string** end to end. Never use floats.
- Wrap booking, reservation, order and ledger writes in `withTransaction()` and re-check availability/stock inside it (`SELECT ... FOR UPDATE` or an atomic `UPDATE ... WHERE stock >= ?`).
- Use `generateReference()` for booking/order/transaction references and rely on the UNIQUE constraint.
- Mount new module routers in `backend/src/app.js`; guard with `requireAuth` / `requireRole`; scope every customer query by `req.user.id`. Routers mounted at the API root must guard only their own path prefixes (see `hospitality/routes.js`).
- For anything that can be double-submitted, wrap the handler in `runIdempotent()` and send a fresh `newKey()` from the UI per attempt.
- Concurrency pattern: lock the contended row (`SELECT ... FOR UPDATE`), re-check, then write, all in `withTransaction()`. Retail checkout (`placeOrder` in `retail/routes.js`) is the reference: lock rows in a fixed order to avoid deadlocks, guard the UPDATE (`... WHERE stock_quantity >= ?`), and let the database's UNSIGNED/CHECK constraints be the last backstop. Money movements go through `services/wallet.js` (`lockWallets` + `postEntry`): one place that writes the transaction, the immutable ledger entry and the guarded balance update.
- Record important state changes with `audit()`.
