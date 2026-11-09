// AI Global Smart Search across Hospitality, Entertainment, Retail, and Finance.
const { pool } = require('../../config/db');
const aiService = require('./ai.service');

async function executeSmartSearch(user, { query, module = 'all', limit = 10 }) {
  const parsed = aiService.parseSearchQuery(query);
  const targetModule = module !== 'all' ? module : parsed.targetModule;

  // Log to search history
  try {
    await pool.query(
      `INSERT INTO ai_search_history (user_id, query, intent, filters)
       VALUES (?, ?, ?, ?)`,
      [user.id, query, parsed.intent, JSON.stringify(parsed)]
    );
  } catch (err) {
    console.warn('[SmartSearch] Could not record search history:', err.message);
  }

  const results = {
    query,
    intent: parsed.intent,
    filters: parsed,
    hospitality: [],
    entertainment: [],
    retail: [],
    finance: [],
    totalCount: 0,
  };

  const kwPattern = parsed.keywords.length ? `%${parsed.keywords.join('%')}%` : `%${query}%`;

  // 1. Hospitality Search
  if (targetModule === 'all' || targetModule === 'hospitality') {
    let sql = `
      SELECT r.id AS room_id, r.room_type, r.capacity, r.nightly_price,
             p.id AS property_id, p.name AS property_name, p.location, p.amenities
      FROM rooms r
      JOIN properties p ON p.id = r.property_id
      WHERE r.status = 'ACTIVE' AND p.status = 'ACTIVE'
    `;
    const params = [];

    if (parsed.location) {
      sql += ` AND (p.location LIKE ? OR p.name LIKE ?)`;
      params.push(`%${parsed.location}%`, `%${parsed.location}%`);
    } else if (parsed.keywords.length) {
      sql += ` AND (p.name LIKE ? OR p.location LIKE ? OR r.room_type LIKE ?)`;
      params.push(kwPattern, kwPattern, kwPattern);
    }

    if (parsed.budgetMax) {
      sql += ` AND r.nightly_price <= ?`;
      params.push(parsed.budgetMax);
    }
    if (parsed.budgetMin) {
      sql += ` AND r.nightly_price >= ?`;
      params.push(parsed.budgetMin);
    }

    sql += ` ORDER BY r.nightly_price ASC LIMIT ?`;
    params.push(Number(limit));

    const [rooms] = await pool.query(sql, params);
    results.hospitality = rooms.map((r) => ({
      id: r.room_id,
      propertyId: r.property_id,
      propertyName: r.property_name,
      roomType: r.room_type,
      capacity: r.capacity,
      price: r.nightly_price,
      location: r.location,
      amenities: r.amenities ? r.amenities.split(',').slice(0, 4) : [],
    }));
  }

  // 2. Entertainment Search
  if (targetModule === 'all' || targetModule === 'entertainment') {
    let sql = `
      SELECT e.id, e.title, e.description, e.category, e.venue, e.city, e.starts_at,
             MIN(tt.price) AS min_price,
             SUM(tt.capacity - tt.sold_or_reserved_count) AS tickets_left
      FROM events e
      JOIN ticket_types tt ON tt.event_id = e.id
      WHERE e.status = 'PUBLISHED' AND e.starts_at >= UTC_TIMESTAMP()
    `;
    const params = [];

    if (parsed.location) {
      sql += ` AND (e.city LIKE ? OR e.venue LIKE ?)`;
      params.push(`%${parsed.location}%`, `%${parsed.location}%`);
    }

    if (parsed.keywords.length) {
      sql += ` AND (e.title LIKE ? OR e.description LIKE ? OR e.category LIKE ?)`;
      params.push(kwPattern, kwPattern, kwPattern);
    }

    sql += ` GROUP BY e.id`;

    if (parsed.budgetMax) {
      sql += ` HAVING min_price <= ?`;
      params.push(parsed.budgetMax);
    }

    sql += ` ORDER BY e.starts_at ASC LIMIT ?`;
    params.push(Number(limit));

    const [events] = await pool.query(sql, params);
    results.entertainment = events.map((e) => ({
      id: e.id,
      title: e.title,
      description: e.description,
      category: e.category,
      venue: e.venue,
      city: e.city,
      startsAt: e.starts_at,
      minPrice: e.min_price,
      inStock: Number(e.tickets_left) > 0,
    }));
  }

  // 3. Retail Search
  if (targetModule === 'all' || targetModule === 'retail') {
    let sql = `
      SELECT p.id, p.sku, p.name, p.description, p.price, p.stock_quantity,
             c.name AS category_name
      FROM products p
      JOIN categories c ON c.id = p.category_id
      WHERE p.status = 'ACTIVE'
    `;
    const params = [];

    if (parsed.keywords.length) {
      sql += ` AND (p.name LIKE ? OR p.description LIKE ? OR c.name LIKE ?)`;
      params.push(kwPattern, kwPattern, kwPattern);
    }

    if (parsed.budgetMax) {
      sql += ` AND p.price <= ?`;
      params.push(parsed.budgetMax);
    }
    if (parsed.budgetMin) {
      sql += ` AND p.price >= ?`;
      params.push(parsed.budgetMin);
    }

    sql += ` ORDER BY p.id ASC LIMIT ?`;
    params.push(Number(limit));

    const [products] = await pool.query(sql, params);
    results.retail = products.map((p) => ({
      id: p.id,
      sku: p.sku,
      name: p.name,
      description: p.description,
      price: p.price,
      inStock: p.stock_quantity > 0,
      category: p.category_name,
    }));
  }

  // 4. Finance Search (Personal expenses for the current user)
  if (targetModule === 'all' || targetModule === 'finance') {
    let sql = `
      SELECT e.id, e.amount, e.currency, e.expense_date, e.description,
             c.name AS category_name
      FROM expenses e
      JOIN expense_categories c ON c.id = e.category_id
      WHERE e.user_id = ?
    `;
    const params = [user.id];

    if (parsed.keywords.length) {
      sql += ` AND (e.description LIKE ? OR c.name LIKE ?)`;
      params.push(kwPattern, kwPattern);
    }

    if (parsed.budgetMax) {
      sql += ` AND e.amount <= ?`;
      params.push(parsed.budgetMax);
    }

    sql += ` ORDER BY e.expense_date DESC LIMIT ?`;
    params.push(Number(limit));

    const [expenses] = await pool.query(sql, params);
    results.finance = expenses.map((ex) => ({
      id: ex.id,
      amount: ex.amount,
      currency: ex.currency,
      date: ex.expense_date,
      description: ex.description,
      category: ex.category_name,
      notice: 'SIMULATED - demo tracking',
    }));
  }

  results.totalCount =
    results.hospitality.length +
    results.entertainment.length +
    results.retail.length +
    results.finance.length;

  return results;
}

/**
 * Autocomplete suggestions based on product names, event titles, hotel names, and categories
 */
async function getSearchSuggestions(user, query) {
  if (!query || query.trim().length < 1) {
    return { suggestions: [] };
  }

  const prefix = `%${query.trim()}%`;
  const suggestions = [];

  // 1. Retail Products & Categories
  const [prods] = await pool.query(
    `SELECT name, 'retail' AS module FROM products WHERE status = 'ACTIVE' AND name LIKE ? LIMIT 3`,
    [prefix]
  );
  for (const p of prods) suggestions.push({ text: p.name, module: 'retail', type: 'Product' });

  // 2. Events
  const [events] = await pool.query(
    `SELECT title, 'entertainment' AS module FROM events WHERE status = 'PUBLISHED' AND title LIKE ? LIMIT 3`,
    [prefix]
  );
  for (const e of events) suggestions.push({ text: e.title, module: 'entertainment', type: 'Event' });

  // 3. Properties
  const [props] = await pool.query(
    `SELECT name, location, 'hospitality' AS module FROM properties WHERE status = 'ACTIVE' AND (name LIKE ? OR location LIKE ?) LIMIT 3`,
    [prefix, prefix]
  );
  for (const pr of props) suggestions.push({ text: pr.name, module: 'hospitality', type: 'Hotel' });

  return { suggestions: suggestions.slice(0, 6) };
}

/**
 * Fetch search history for user
 */
async function getSearchHistory(user, limit = 8) {
  const [rows] = await pool.query(
    `SELECT id, query, intent, filters, created_at
     FROM ai_search_history
     WHERE user_id = ?
     ORDER BY created_at DESC
     LIMIT ?`,
    [user.id, Number(limit)]
  );
  return { history: rows };
}

async function clearSearchHistory(user) {
  const [res] = await pool.query(
    `DELETE FROM ai_search_history WHERE user_id = ?`,
    [user.id]
  );
  return { success: true, count: res.affectedRows };
}

module.exports = {
  executeSmartSearch,
  getSearchSuggestions,
  getSearchHistory,
  clearSearchHistory,
};

