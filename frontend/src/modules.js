// Single source of truth for the four service modules.
export const MODULES = [
  { key: 'hospitality', label: 'Hospitality', path: '/hospitality', blurb: 'Hotel and room bookings', phase: 'Phase 2', live: true,
    planned: ['Browse properties and rooms', 'Check availability by date', 'Book and cancel stays', 'My bookings'] },
  { key: 'finance', label: 'Finance', path: '/finance', blurb: 'Expenses and simulated payments', phase: 'Phase 4', live: true,
    planned: ['Track expenses by category', 'Demo wallet and ledger', 'Simulated transactions', 'Spending summaries'] },
  { key: 'entertainment', label: 'Entertainment', path: '/entertainment', blurb: 'Events and ticket booking', phase: 'Phase 2', live: true,
    planned: ['Browse upcoming events', 'See remaining capacity', 'Reserve tickets', 'My tickets'] },
  { key: 'retail', label: 'Retail', path: '/retail', blurb: 'Products, cart, and orders', phase: 'Phase 3', live: true,
    planned: ['Browse and search products', 'Cart with stock checks', 'Place demo orders', 'Order history and status'] },
];

export const MODULE_BY_KEY = Object.fromEntries(MODULES.map((m) => [m.key.toUpperCase(), m]));
