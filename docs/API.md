# API (v1) - implemented in Phases 0-4

Base path `/api/v1`. JSON in/out. Success: `{ "data": ..., "meta"?: ... }`.
Errors: `{ "error": { "code", "message", "details"?, "requestId" } }`.
Every non-GET request must send `X-Requested-With: tssa-web` and the session cookie (`credentials: include`).

| Method and path | Auth | Notes |
| --- | --- | --- |
| GET /health | none | DB connectivity check |
| POST /auth/register | none | `{name,email,password,phone?}` -> 201, signs in, role `customer` only. 409 duplicate email, 422 validation |
| POST /auth/login | none | Generic 401 for any bad credential or suspended account |
| POST /auth/logout | none | Clears cookie |
| GET /auth/me | session | Current user and roles |
| POST /auth/forgot-password | none | Always 200. Dev link is printed in server console |
| POST /auth/reset-password | none | `{token,password}`; token single-use, 30 min |
| GET /users/me | session | Own profile |
| PATCH /users/me | session | `{name?,phone?}` only; other fields -> 422 |
| POST /users/me/password | session | `{currentPassword,newPassword}` |
| GET /dashboard/summary | session | Own counts and simulated wallet balance (decimal string) |
| GET /dashboard/activity?limit= | session | Own bookings, reservations, orders, demo transactions, newest first |
| GET /admin/summary | admin | Live counts |
| GET /admin/roles | admin | Role names |
| GET /admin/users?page&pageSize&q | admin | Paginated, searchable |
| PATCH /admin/users/:id | admin | `{status?,roles?}`; cannot suspend self or drop own admin role; audited |
| GET /admin/audit-logs?page&pageSize | admin | Newest first |

Status codes: 400 bad request, 401 unauthenticated, 403 forbidden/CSRF, 404 not found, 409 conflict, 422 validation, 429 rate limited, 503 DB unavailable.


## Phase 2: Hospitality (customer, any signed-in user)

| Method and path | Notes |
| --- | --- |
| GET /properties?q= | Active properties with room count and from-price |
| GET /properties/:id | Property and its active rooms |
| GET /rooms?checkIn&checkOut&guests&minPrice&maxPrice&type&q&propertyId&page | Hides rooms already booked for the dates; with dates, adds `nights` and `stayTotal` |
| GET /rooms/:id | Room detail and cancellation policy text |
| GET /rooms/:id/availability?checkIn&checkOut | `{available, nights, total}` |
| POST /hotel-bookings | `{roomId, checkIn, checkOut, guestCount, contactName?, contactPhone?}`. 201; 409 if dates overlap; 422 validation. Supports `Idempotency-Key` |
| GET /hotel-bookings?when=upcoming\|past&page | Own bookings only |
| GET /hotel-bookings/:id | Own booking; someone else's id returns 404 |
| PATCH /hotel-bookings/:id/cancel | Own booking, before the 24 h cut-off; 409 otherwise |

## Phase 2: Entertainment (customer)

| Method and path | Notes |
| --- | --- |
| GET /events?q&category&city&from&to&page | PUBLISHED, upcoming only; `remaining`, `fromPrice`, `saleOpen` |
| GET /events/categories | Categories in use |
| GET /events/:id | Detail with ticket types and `remaining` |
| POST /event-reservations | `{ticketTypeId, quantity 1-10}`. 201; 409 sold out / sales closed. Supports `Idempotency-Key` |
| GET /event-reservations | Own reservations |
| PATCH /event-reservations/:id/cancel | Releases capacity atomically; 409 inside the 24 h window |

## Phase 2: Notifications (any signed-in user)

GET /notifications (adds `meta.unread`), PATCH /notifications/:id/read, POST /notifications/read-all.

## Phase 2: Operator / admin management (under /admin)

Hospitality: `hospitality_operator` (own properties) or `admin` (all). Others get 403; another operator's record gets 404.

| Method and path | Notes |
| --- | --- |
| GET, POST /admin/properties; PATCH /admin/properties/:id | Admin may pass `operatorId` to assign/reassign |
| GET, POST /admin/properties/:id/rooms; PATCH /admin/rooms/:id | Prices are decimal strings; past bookings keep their snapshot |
| GET /admin/hotel-bookings?status&q&from&to&propertyId&page | Operators do not see customer emails |
| PATCH /admin/hotel-bookings/:id/status | `{status}`; enforced state machine; 409 on an illegal transition |

Entertainment: `event_operator` (own events) or `admin` (all).

| Method and path | Notes |
| --- | --- |
| GET, POST /admin/events; PATCH /admin/events/:id | New events start as DRAFT; times validated |
| POST /admin/events/:id/publish, /unpublish | Publishing needs at least one ticket type |
| POST /admin/events/:id/cancel | Marks reservations EVENT_CANCELLED and notifies each customer, in one transaction |
| GET, POST /admin/events/:id/ticket-types; PATCH /admin/ticket-types/:id | Capacity can't drop below what is reserved |
| GET /admin/events/:id/reservations | Attendee list (names, no emails) |
| GET /admin/events/:id/reservations.csv | CSV export, formula-injection safe, audited |

### Idempotency

Send `Idempotency-Key: <8-64 chars>` on POST /hotel-bookings and POST /event-reservations. A repeat with the same key replays the original response (header `Idempotent-Replayed: true`) instead of creating a second record. A failed attempt releases the key so the user can retry.


## Phase 3: Retail (customer, any signed-in user)

| Method and path | Notes |
| --- | --- |
| GET /categories | With count of active products |
| GET /products?q&category&minPrice&maxPrice&inStock=true&sort=name\|price_asc\|price_desc\|newest&page | ACTIVE only. `stockLeft` is shown only when stock is low (5 or fewer) |
| GET /products/:id | Detail; inactive products return 404 |
| GET /cart | Items priced at current prices, per-item `issue` (`UNAVAILABLE`/`INSUFFICIENT_STOCK`), `totals`, `canCheckout`, `pricing` rules |
| POST /cart/items | `{productId, quantity 1-20}`; merges with an existing line; 409 if stock or the 20-per-line limit would be exceeded |
| PATCH /cart/items/:productId | `{quantity}` sets the quantity |
| DELETE /cart/items/:productId, DELETE /cart | Remove one line / empty the cart |
| POST /orders | `{address:{fullName,line1,line2?,city,region?,postalCode,country,phone?}, expectedTotal?}`. 201. 409 `CART_CHANGED` (lists the problem items, nothing is ordered), 409 `PRICE_CHANGED`, 409 empty cart. Supports `Idempotency-Key` |
| GET /orders, GET /orders/:id | Own orders only; another customer's id returns 404 |
| PATCH /orders/:id/cancel | Only while PLACED or CONFIRMED; returns stock; payment becomes `DEMO_REFUNDED` |

Order status flow: PLACED, CONFIRMED, PROCESSING, SHIPPED, DELIVERED. CANCELLED is possible only from PLACED or CONFIRMED.

## Phase 3: Store management (`retail_operator` or `admin`, under /admin)

| Method and path | Notes |
| --- | --- |
| GET /admin/products?q&status&lowStock=true&category&page | Includes inactive products and stock counts |
| POST /admin/products | `{sku, name, categoryId, price, stockQuantity?, description?}`; SKU is unique and can't be edited later |
| PATCH /admin/products/:id | `{name?, description?, categoryId?, price?, status?}`; existing orders keep their snapshots |
| POST /admin/products/:id/stock | `{delta, reason}`: a change, never "set to". 409 if it would go below zero. Audited with before/after |
| POST /admin/categories | `{name}` |
| GET /admin/orders?status&q&page | Queue with `allowedStatuses` per order |
| GET /admin/orders/:id | Items and delivery address (only here and to the order's owner) |
| PATCH /admin/orders/:id/status | `{status}`; enforced state machine; CANCELLED restocks and notifies the customer |


## Phase 4: Finance (customer, any signed-in user). Everything here is SIMULATED.

Every money response carries `notice: "SIMULATED — NO REAL MONEY..."`. Amounts are decimal strings.

| Method and path | Notes |
| --- | --- |
| GET /finance/overview | Wallet, this month's spending, top categories, 5 recent transactions |
| GET /finance/categories, POST /finance/categories | System categories plus your own; names are unique (case-insensitive) |
| GET /finance/expenses?from&to&categoryId&q&page | Own expenses; `meta.sum` is the exact total of the filtered set |
| POST /finance/expenses | `{categoryId, amount > 0, expenseDate, description?}`. Date can't be in the future or more than about 5 years back. Your own or a system category only |
| PATCH /finance/expenses/:id, DELETE /finance/expenses/:id | Own only; someone else's id returns 404 |
| GET /finance/expenses/summary?from&to | `total`, `byCategory` (with share %), `byMonth`. Default window: last 6 months |
| GET /finance/wallet | Balance, currency, `demoOnly: true`, limits |
| POST /finance/wallet/top-up, POST /finance/wallet/withdraw | `{amount}` up to 1,000.00. Withdraw returns 409 `INSUFFICIENT_FUNDS` rather than overdrawing. Top-up returns 409 `WALLET_LIMIT` above 100,000.00. Support `Idempotency-Key` |
| POST /finance/transfers | `{toEmail, amount, note?}`. 422 for self, unknown or suspended recipients; 409 if funds are short. Creates a linked TRANSFER_OUT / TRANSFER_IN pair and notifies the recipient. Rate-limited. Supports `Idempotency-Key` |
| GET /finance/transactions?type&status&from&to&page | Own wallet history, newest first. `direction` is IN or OUT from your point of view |

## Phase 4: Finance oversight (`finance_operator` or `admin`, under /admin)

| Method and path | Notes |
| --- | --- |
| GET /admin/finance/summary | Wallet count, total demo balance, expense totals, transactions by type and status |
| GET /admin/finance/transactions?type&status&q&page | All wallets. Names and emails are masked (`Casey C.`, `c***@tssa.test`); only an admin sees full emails. `reversible` flag per row |
| POST /admin/finance/transactions/:id/reverse | `{reason}` required. Posts opposite ledger entries (never edits). Top-up, withdrawal, or a transfer (both legs together). 409 if already reversed or if the money has since been spent (nothing changes) |
| GET /admin/finance/reconcile | Checks every wallet balance against the sum of its ledger entries |

Transaction types: CREDIT (top-up), DEBIT (withdrawal), TRANSFER_OUT, TRANSFER_IN, REVERSAL. Statuses: DEMO_COMPLETED, REVERSED (plus PENDING and FAILED, reserved).


## Phase 5: AI Enhancements (customer, any signed-in user)

Base path `/api/v1/ai`. Powered by Gemini API with fallback NLP engine. Parameterized database queries, ground-truth only, sensitive personal information redacted.

| Method and path | Notes |
| --- | --- |
| POST /ai/search | Natural-language smart search across Hospitality, Entertainment, Retail, and Finance. Understands intents, locations, dates, and budget filters. Returns actual MySQL records. |
| GET /ai/search/suggest?q= | Live autocomplete suggestions matching active products, events, and hotels. |
| GET /ai/search/history?limit= | User's recent search queries, intents, and extracted filters. |
| DELETE /ai/search/history | Delete all search history for the authenticated user. |
| GET /ai/chat/sessions | User's active and past AI chat sessions. |
| POST /ai/chat/sessions | `{title?, moduleContext?}` Create a new chat session. |
| GET /ai/chat/sessions/:id | Load session metadata and full message history with tool execution pills. |
| DELETE /ai/chat/sessions/:id | Delete a chat session. |
| POST /ai/chat/message | `{sessionId?, message, moduleContext, confirmed?, actionToken?}`. Handles conversational turns, tool execution loop, and confirmation tokens for transactional requests. |
| GET /ai/recommendations?module&limit | "Recommended for You" engine grounded in user order, booking, and ticket activity. Never invents products or availability. |
| GET /ai/insights | AI spending summaries, top category breakdown, month-over-month trends, and super-app cross-sector engagement. Includes mandatory simulated finance notice. |
