// AI Grounded Recommendation Engine based on user activity and affinities
const { pool } = require('../../config/db');

async function getRecommendations(user, { module = 'all', limit = 6 }) {
  // 1. Analyze user activity across sectors to extract preferences
  const [orderCategories] = await pool.query(
    `SELECT p.category_id, COUNT(*) AS count
     FROM orders o
     JOIN order_items oi ON oi.order_id = o.id
     JOIN products p ON p.id = oi.product_id
     WHERE o.user_id = ?
     GROUP BY p.category_id ORDER BY count DESC LIMIT 3`,
    [user.id]
  );

  const [ticketCategories] = await pool.query(
    `SELECT e.category, e.city, COUNT(*) AS count
     FROM event_reservations er
     JOIN events e ON e.id = er.event_id
     WHERE er.user_id = ?
     GROUP BY e.category, e.city ORDER BY count DESC LIMIT 2`,
    [user.id]
  );

  const [bookingLocations] = await pool.query(
    `SELECT p.location, COUNT(*) AS count
     FROM hotel_bookings hb
     JOIN rooms r ON r.id = hb.room_id
     JOIN properties p ON p.id = r.property_id
     WHERE hb.user_id = ?
     GROUP BY p.location ORDER BY count DESC LIMIT 2`,
    [user.id]
  );

  const [recentSearches] = await pool.query(
    `SELECT query, filters FROM ai_search_history WHERE user_id = ? ORDER BY created_at DESC LIMIT 5`,
    [user.id]
  );

  const recommendations = {
    products: [],
    events: [],
    hotels: [],
    reasons: [],
  };

  const itemLimit = Math.min(Number(limit) || 6, 10);

  // 2. Recommend Products (Retail)
  if (module === 'all' || module === 'retail') {
    let preferredCatIds = orderCategories.map((c) => c.category_id);
    let prodSql = `
      SELECT p.id, p.sku, p.name, p.description, p.price, p.stock_quantity,
             c.name AS category_name
      FROM products p
      JOIN categories c ON c.id = p.category_id
      WHERE p.status = 'ACTIVE' AND p.stock_quantity > 0
    `;
    const prodParams = [];

    if (preferredCatIds.length > 0) {
      prodSql += ` ORDER BY (p.category_id IN (${preferredCatIds.join(',')})) DESC, p.id ASC LIMIT ?`;
      prodParams.push(itemLimit);
      recommendations.reasons.push('Curated products matching your shopping history.');
    } else {
      prodSql += ` ORDER BY p.stock_quantity DESC, p.id ASC LIMIT ?`;
      prodParams.push(itemLimit);
      recommendations.reasons.push('Popular essentials trending across the store.');
    }

    const [prods] = await pool.query(prodSql, prodParams);
    recommendations.products = prods.map((p) => ({
      id: p.id,
      sku: p.sku,
      name: p.name,
      description: p.description,
      price: p.price,
      category: p.category_name,
      inStock: true,
    }));
  }

  // 3. Recommend Events (Entertainment)
  if (module === 'all' || module === 'entertainment') {
    const preferredCity = ticketCategories[0]?.city;
    let evSql = `
      SELECT e.id, e.title, e.description, e.category, e.venue, e.city, e.starts_at,
             MIN(tt.price) AS min_price
      FROM events e
      JOIN ticket_types tt ON tt.event_id = e.id
      WHERE e.status = 'PUBLISHED' AND e.starts_at >= UTC_TIMESTAMP()
    `;
    const evParams = [];

    if (preferredCity) {
      evSql += ` AND e.city = ?`;
      evParams.push(preferredCity);
      recommendations.reasons.push(`Upcoming events in your preferred city (${preferredCity}).`);
    }

    evSql += ` GROUP BY e.id ORDER BY e.starts_at ASC LIMIT ?`;
    evParams.push(itemLimit);

    const [events] = await pool.query(evSql, evParams);
    recommendations.events = events.map((e) => ({
      id: e.id,
      title: e.title,
      description: e.description,
      category: e.category,
      venue: e.venue,
      city: e.city,
      startsAt: e.starts_at,
      minPrice: e.min_price,
    }));
  }

  // 4. Recommend Hotels & Rooms (Hospitality)
  if (module === 'all' || module === 'hospitality') {
    let propSql = `
      SELECT p.id, p.name, p.description, p.location, p.amenities,
             MIN(r.nightly_price) AS min_nightly_price,
             COUNT(r.id) AS room_count
      FROM properties p
      JOIN rooms r ON r.property_id = p.id AND r.status = 'ACTIVE'
      WHERE p.status = 'ACTIVE'
      GROUP BY p.id
      ORDER BY p.id ASC LIMIT ?
    `;
    const [props] = await pool.query(propSql, [itemLimit]);

    recommendations.hotels = props.map((pr) => ({
      id: pr.id,
      name: pr.name,
      description: pr.description,
      location: pr.location,
      minPrice: pr.min_nightly_price,
      amenities: pr.amenities ? pr.amenities.split(',').slice(0, 4) : [],
    }));
    recommendations.reasons.push('Top-rated luxury and boutique properties.');
  }

  return recommendations;
}

module.exports = {
  getRecommendations,
};

