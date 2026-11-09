// Tool definitions and execution handlers for AI function calling and contextual queries.
const { pool } = require('../../config/db');
const { CANCEL_CUTOFF_HOURS } = require('../../services/rules');

// Tool definitions for Gemini / LLM function calling
const toolDefinitions = [
  {
    name: 'searchRooms',
    description: 'Search for available hotel rooms based on destination/city, budget, guest count, and dates.',
    parameters: {
      type: 'object',
      properties: {
        location: { type: 'string', description: 'City or area name (e.g., Mumbai, Delhi, Shimla, Goa)' },
        maxPrice: { type: 'number', description: 'Maximum nightly price in INR' },
        guests: { type: 'number', description: 'Number of guests' },
        checkIn: { type: 'string', description: 'Check-in date in YYYY-MM-DD format' },
        checkOut: { type: 'string', description: 'Check-out date in YYYY-MM-DD format' },
      },
    },
  },
  {
    name: 'checkRoomAvailability',
    description: 'Check if a specific room is available for given check-in and check-out dates.',
    parameters: {
      type: 'object',
      properties: {
        roomId: { type: 'number', description: 'The ID of the room' },
        checkIn: { type: 'string', description: 'Check-in date (YYYY-MM-DD)' },
        checkOut: { type: 'string', description: 'Check-out date (YYYY-MM-DD)' },
      },
      required: ['roomId', 'checkIn', 'checkOut'],
    },
  },
  {
    name: 'getCancellationPolicy',
    description: 'Get cancellation rules and check if a specific booking is eligible for free cancellation.',
    parameters: {
      type: 'object',
      properties: {
        bookingId: { type: 'number', description: 'Optional booking ID to evaluate eligibility' },
      },
    },
  },
  {
    name: 'getMyBookings',
    description: 'Fetch the signed-in user\'s upcoming or past hotel bookings.',
    parameters: {
      type: 'object',
      properties: {
        status: { type: 'string', description: 'Optional status filter: CONFIRMED, CHECKED_IN, CANCELLED, etc.' },
      },
    },
  },
  {
    name: 'searchEvents',
    description: 'Search for upcoming events, concerts, cultural shows, and sports matches.',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Keyword or title search' },
        city: { type: 'string', description: 'City name (e.g. New Delhi, Goa, Bangalore, Mumbai)' },
        category: { type: 'string', description: 'Event category (Concert, Music Festival, Sports, Cultural, Art)' },
        maxPrice: { type: 'number', description: 'Maximum ticket price in INR' },
      },
    },
  },
  {
    name: 'getEventDetails',
    description: 'Get detailed information about an event including all available ticket types and remaining capacities.',
    parameters: {
      type: 'object',
      properties: {
        eventId: { type: 'number', description: 'Event ID' },
      },
      required: ['eventId'],
    },
  },
  {
    name: 'getMyTickets',
    description: 'Fetch the signed-in user\'s event reservations and tickets.',
    parameters: {
      type: 'object',
      properties: {},
    },
  },
  {
    name: 'searchProducts',
    description: 'Search the retail product catalog by keywords, category, price, and stock status.',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Search keywords (e.g. headphones, kurta, tea, flask)' },
        category: { type: 'string', description: 'Category name (Electronics, Ethnic Wear, Food & Beverages, etc.)' },
        maxPrice: { type: 'number', description: 'Maximum price in INR' },
        inStockOnly: { type: 'boolean', description: 'True to show only items currently in stock' },
      },
    },
  },
  {
    name: 'compareProducts',
    description: 'Compare two or more retail products by price, category, description, and availability.',
    parameters: {
      type: 'object',
      properties: {
        productIds: {
          type: 'array',
          items: { type: 'number' },
          description: 'List of product IDs to compare',
        },
      },
      required: ['productIds'],
    },
  },
  {
    name: 'getMyOrders',
    description: 'Fetch the signed-in user\'s retail order history and statuses.',
    parameters: {
      type: 'object',
      properties: {},
    },
  },
  {
    name: 'getOrderStatus',
    description: 'Track the status and line items of a specific retail order by reference.',
    parameters: {
      type: 'object',
      properties: {
        reference: { type: 'string', description: 'Order reference number' },
      },
      required: ['reference'],
    },
  },
  {
    name: 'getExpenseSummary',
    description: 'Summarize personal expenses by category and total for the current or specified month.',
    parameters: {
      type: 'object',
      properties: {
        month: { type: 'number', description: 'Month number (1-12), defaults to current month' },
        year: { type: 'number', description: 'Four digit year, defaults to current year' },
      },
    },
  },
  {
    name: 'getRecentExpenses',
    description: 'Get the user\'s most recent logged expenses.',
    parameters: {
      type: 'object',
      properties: {
        limit: { type: 'number', description: 'Number of recent items to retrieve (default 5)' },
      },
    },
  },
  {
    name: 'getWalletBalance',
    description: 'Fetch the user\'s current simulated demo wallet balance and recent transactions.',
    parameters: {
      type: 'object',
      properties: {},
    },
  },
  {
    name: 'prepareRoomBooking',
    description: 'Prepare a hotel booking and generate an action summary for user confirmation.',
    parameters: {
      type: 'object',
      properties: {
        roomId: { type: 'number', description: 'Room ID' },
        checkIn: { type: 'string', description: 'Check-in date (YYYY-MM-DD)' },
        checkOut: { type: 'string', description: 'Check-out date (YYYY-MM-DD)' },
        guests: { type: 'number', description: 'Number of guests' },
      },
      required: ['roomId', 'checkIn', 'checkOut'],
    },
  },
  {
    name: 'prepareSimulatedTransfer',
    description: 'Prepare a simulated money transfer to another user and generate an action confirmation prompt.',
    parameters: {
      type: 'object',
      properties: {
        recipientEmail: { type: 'string', description: 'Recipient user email' },
        amount: { type: 'number', description: 'Amount to transfer in INR' },
      },
      required: ['recipientEmail', 'amount'],
    },
  },
];

// Tool Handlers executing MySQL queries
const toolHandlers = {
  async searchRooms({ location, maxPrice, guests, checkIn, checkOut }) {
    let sql = `
      SELECT r.id, r.room_type, r.capacity, r.nightly_price,
             p.id AS property_id, p.name AS property_name, p.location, p.amenities
      FROM rooms r
      JOIN properties p ON p.id = r.property_id
      WHERE r.status = 'ACTIVE' AND p.status = 'ACTIVE'
    `;
    const params = [];

    if (location) {
      sql += ` AND (p.location LIKE ? OR p.name LIKE ?)`;
      params.push(`%${location}%`, `%${location}%`);
    }
    if (maxPrice) {
      sql += ` AND r.nightly_price <= ?`;
      params.push(maxPrice);
    }
    if (guests) {
      sql += ` AND r.capacity >= ?`;
      params.push(guests);
    }
    if (checkIn && checkOut) {
      sql += `
        AND r.id NOT IN (
          SELECT room_id FROM hotel_bookings
          WHERE status IN ('CONFIRMED', 'CHECKED_IN')
            AND check_in < ? AND check_out > ?
        )
      `;
      params.push(checkOut, checkIn);
    }

    sql += ` ORDER BY r.nightly_price ASC LIMIT 10`;
    const [rows] = await pool.query(sql, params);
    return {
      count: rows.length,
      rooms: rows.map((r) => ({
        id: r.id,
        roomType: r.room_type,
        capacity: r.capacity,
        nightlyPrice: r.nightly_price,
        property: {
          id: r.property_id,
          name: r.property_name,
          location: r.location,
          amenities: r.amenities ? r.amenities.split(',') : [],
        },
      })),
    };
  },

  async checkRoomAvailability({ roomId, checkIn, checkOut }) {
    const [rooms] = await pool.query(
      `SELECT r.id, r.room_type, r.nightly_price, p.name AS property_name
       FROM rooms r JOIN properties p ON p.id = r.property_id
       WHERE r.id = ? AND r.status = 'ACTIVE'`,
      [roomId]
    );
    if (!rooms.length) return { available: false, reason: 'Room not found or inactive' };

    const [conflicts] = await pool.query(
      `SELECT id FROM hotel_bookings
       WHERE room_id = ? AND status IN ('CONFIRMED', 'CHECKED_IN')
         AND check_in < ? AND check_out > ?`,
      [roomId, checkOut, checkIn]
    );

    const inDate = new Date(checkIn);
    const outDate = new Date(checkOut);
    const nights = Math.max(1, Math.round((outDate - inDate) / 86400000));
    const total = (Number(rooms[0].nightly_price) * nights).toFixed(2);

    return {
      available: conflicts.length === 0,
      room: rooms[0],
      checkIn,
      checkOut,
      nights,
      estimatedTotal: total,
    };
  },

  async getCancellationPolicy({ bookingId }, user) {
    let bookingInfo = null;
    if (bookingId && user?.id) {
      const [bookings] = await pool.query(
        `SELECT b.id, b.reference, b.check_in, b.status, p.name AS property_name
         FROM hotel_bookings b
         JOIN rooms r ON r.id = b.room_id
         JOIN properties p ON p.id = r.property_id
         WHERE b.id = ? AND b.user_id = ?`,
        [bookingId, user.id]
      );
      if (bookings.length) {
        const b = bookings[0];
        const checkInUtc = new Date(`${b.check_in}T00:00:00Z`);
        const cutoff = new Date(checkInUtc.getTime() - CANCEL_CUTOFF_HOURS * 3600000);
        const canCancel = Date.now() < cutoff.getTime() && b.status === 'CONFIRMED';
        bookingInfo = {
          reference: b.reference,
          property: b.property_name,
          checkIn: b.check_in,
          canCancel,
          freeCancellationUntil: cutoff.toISOString(),
        };
      }
    }

    return {
      policy: `Free cancellation is permitted up to ${CANCEL_CUTOFF_HOURS} hours before check-in date (calculated from 00:00 UTC on the arrival date). Cancelled rooms are immediately released for other guests.`,
      booking: bookingInfo,
    };
  },

  async getMyBookings({ status }, user) {
    let sql = `
      SELECT b.id, b.reference, b.check_in, b.check_out, b.guest_count, b.status,
             b.price_snapshot, b.created_at, r.room_type, p.name AS property_name, p.location
      FROM hotel_bookings b
      JOIN rooms r ON r.id = b.room_id
      JOIN properties p ON p.id = r.property_id
      WHERE b.user_id = ?
    `;
    const params = [user.id];
    if (status) {
      sql += ` AND b.status = ?`;
      params.push(status);
    }
    sql += ` ORDER BY b.check_in DESC LIMIT 10`;
    const [rows] = await pool.query(sql, params);
    return { bookings: rows };
  },

  async searchEvents({ query, city, category, maxPrice }) {
    let sql = `
      SELECT e.id, e.title, e.description, e.category, e.venue, e.city, e.starts_at, e.ends_at,
             MIN(tt.price) AS min_price, MAX(tt.price) AS max_price,
             SUM(tt.capacity - tt.sold_or_reserved_count) AS tickets_left
      FROM events e
      JOIN ticket_types tt ON tt.event_id = e.id
      WHERE e.status = 'PUBLISHED' AND e.starts_at >= UTC_TIMESTAMP()
    `;
    const params = [];

    if (query) {
      sql += ` AND (e.title LIKE ? OR e.description LIKE ?)`;
      params.push(`%${query}%`, `%${query}%`);
    }
    if (city) {
      sql += ` AND (e.city LIKE ? OR e.venue LIKE ?)`;
      params.push(`%${city}%`, `%${city}%`);
    }
    if (category) {
      sql += ` AND e.category LIKE ?`;
      params.push(`%${category}%`);
    }

    sql += ` GROUP BY e.id`;

    if (maxPrice) {
      sql += ` HAVING min_price <= ?`;
      params.push(maxPrice);
    }

    sql += ` ORDER BY e.starts_at ASC LIMIT 10`;
    const [rows] = await pool.query(sql, params);
    return {
      count: rows.length,
      events: rows.map((r) => ({
        id: r.id,
        title: r.title,
        description: r.description,
        category: r.category,
        venue: r.venue,
        city: r.city,
        startsAt: r.starts_at,
        minPrice: r.min_price,
        maxPrice: r.max_price,
        ticketsAvailable: Number(r.tickets_left) > 0,
      })),
    };
  },

  async getEventDetails({ eventId }) {
    const [events] = await pool.query(
      `SELECT id, title, description, category, venue, city, starts_at, ends_at, sale_cutoff
       FROM events WHERE id = ? AND status = 'PUBLISHED'`,
      [eventId]
    );
    if (!events.length) return { error: 'Event not found or not published' };

    const [tickets] = await pool.query(
      `SELECT id, name, price, capacity, sold_or_reserved_count,
              (capacity - sold_or_reserved_count) AS remaining
       FROM ticket_types WHERE event_id = ? ORDER BY price ASC`,
      [eventId]
    );

    return {
      event: events[0],
      ticketTypes: tickets.map((t) => ({
        id: t.id,
        name: t.name,
        price: t.price,
        remaining: t.remaining,
        soldOut: t.remaining <= 0,
      })),
    };
  },

  async getMyTickets(_args, user) {
    const [rows] = await pool.query(
      `SELECT r.id, r.reference, r.quantity, r.status, r.total_snapshot, r.created_at,
              e.title AS event_title, e.starts_at, e.venue, e.city, tt.name AS ticket_type_name
       FROM event_reservations r
       JOIN events e ON e.id = r.event_id
       JOIN ticket_types tt ON tt.id = r.ticket_type_id
       WHERE r.user_id = ?
       ORDER BY e.starts_at DESC LIMIT 10`,
      [user.id]
    );
    return { tickets: rows };
  },

  async searchProducts({ query, category, maxPrice, inStockOnly }) {
    let sql = `
      SELECT p.id, p.sku, p.name, p.description, p.price, p.stock_quantity,
             c.name AS category_name
      FROM products p
      JOIN categories c ON c.id = p.category_id
      WHERE p.status = 'ACTIVE'
    `;
    const params = [];

    if (query) {
      sql += ` AND (p.name LIKE ? OR p.description LIKE ? OR p.sku LIKE ?)`;
      params.push(`%${query}%`, `%${query}%`, `%${query}%`);
    }
    if (category) {
      sql += ` AND c.name LIKE ?`;
      params.push(`%${category}%`);
    }
    if (maxPrice) {
      sql += ` AND p.price <= ?`;
      params.push(maxPrice);
    }
    if (inStockOnly) {
      sql += ` AND p.stock_quantity > 0`;
    }

    sql += ` ORDER BY p.id ASC LIMIT 12`;
    const [rows] = await pool.query(sql, params);
    return {
      count: rows.length,
      products: rows.map((p) => ({
        id: p.id,
        sku: p.sku,
        name: p.name,
        description: p.description,
        price: p.price,
        inStock: p.stock_quantity > 0,
        stockLeft: p.stock_quantity <= 5 ? p.stock_quantity : null,
        category: p.category_name,
      })),
    };
  },

  async compareProducts({ productIds }) {
    if (!productIds || !productIds.length) return { error: 'No product IDs provided' };
    const placeholders = productIds.map(() => '?').join(',');
    const [rows] = await pool.query(
      `SELECT p.id, p.sku, p.name, p.description, p.price, p.stock_quantity, c.name AS category_name
       FROM products p
       JOIN categories c ON c.id = p.category_id
       WHERE p.id IN (${placeholders}) AND p.status = 'ACTIVE'`,
      productIds
    );
    return {
      comparison: rows.map((p) => ({
        id: p.id,
        name: p.name,
        sku: p.sku,
        category: p.category_name,
        price: p.price,
        inStock: p.stock_quantity > 0,
        description: p.description,
      })),
    };
  },

  async getMyOrders(_args, user) {
    const [orders] = await pool.query(
      `SELECT o.id, o.reference, o.status, o.total, o.created_at,
              COUNT(oi.id) AS item_count
       FROM orders o
       LEFT JOIN order_items oi ON oi.order_id = o.id
       WHERE o.user_id = ?
       GROUP BY o.id
       ORDER BY o.created_at DESC LIMIT 10`,
      [user.id]
    );
    return { orders };
  },

  async getOrderStatus({ reference }, user) {
    const [orders] = await pool.query(
      `SELECT id, reference, status, subtotal, tax, shipping, total, created_at
       FROM orders WHERE reference = ? AND user_id = ?`,
      [reference, user.id]
    );
    if (!orders.length) return { error: 'Order not found' };

    const [items] = await pool.query(
      `SELECT product_name_snapshot AS name, sku_snapshot AS sku,
              unit_price_snapshot AS unit_price, quantity, line_total
       FROM order_items WHERE order_id = ?`,
      [orders[0].id]
    );

    return {
      order: orders[0],
      items,
    };
  },

  async getExpenseSummary({ month, year }, user) {
    const currentYear = year || new Date().getFullYear();
    const currentMonth = month || new Date().getMonth() + 1;

    const [categoryRows] = await pool.query(
      `SELECT c.name, COALESCE(SUM(e.amount), 0) AS total, COUNT(e.id) AS count
       FROM expense_categories c
       LEFT JOIN expenses e ON e.category_id = c.id
         AND e.user_id = ?
         AND YEAR(e.expense_date) = ?
         AND MONTH(e.expense_date) = ?
       WHERE c.user_id IS NULL OR c.user_id = ?
       GROUP BY c.id, c.name
       HAVING total > 0
       ORDER BY total DESC`,
      [user.id, currentYear, currentMonth, user.id]
    );

    const [[overall]] = await pool.query(
      `SELECT COALESCE(SUM(amount), 0) AS monthly_total, COUNT(id) AS total_count
       FROM expenses
       WHERE user_id = ?
         AND YEAR(expense_date) = ?
         AND MONTH(expense_date) = ?`,
      [user.id, currentYear, currentMonth]
    );

    return {
      notice: 'SIMULATED - For educational and demo purposes only.',
      month: currentMonth,
      year: currentYear,
      totalSpent: overall.monthly_total,
      expenseCount: overall.total_count,
      categories: categoryRows,
    };
  },

  async getRecentExpenses({ limit = 5 }, user) {
    const [rows] = await pool.query(
      `SELECT e.id, e.amount, e.currency, e.expense_date, e.description, c.name AS category_name
       FROM expenses e
       JOIN expense_categories c ON c.id = e.category_id
       WHERE e.user_id = ?
       ORDER BY e.expense_date DESC, e.id DESC
       LIMIT ?`,
      [user.id, Number(limit) || 5]
    );
    return {
      notice: 'SIMULATED - For personal tracking only.',
      expenses: rows,
    };
  },

  async getWalletBalance(_args, user) {
    const [wallets] = await pool.query(
      `SELECT id, balance, currency, demo_only FROM wallets WHERE user_id = ?`,
      [user.id]
    );
    if (!wallets.length) return { balance: '0.00', currency: 'INR', demoOnly: true };

    const [recentTxns] = await pool.query(
      `SELECT reference, type, amount, status, description, created_at
       FROM demo_transactions
       WHERE wallet_id = ?
       ORDER BY created_at DESC LIMIT 5`,
      [wallets[0].id]
    );

    return {
      notice: 'SIMULATED DEMO FUNDS - NO REAL MONEY MOVES',
      balance: wallets[0].balance,
      currency: wallets[0].currency,
      recentTransactions: recentTxns,
    };
  },

  async prepareRoomBooking({ roomId, checkIn, checkOut, guests = 1 }, user) {
    const availability = await toolHandlers.checkRoomAvailability({ roomId, checkIn, checkOut });
    if (!availability.available) {
      return { error: 'Room is not available for the requested dates.' };
    }

    const actionToken = `act_hb_${Date.now()}_${roomId}`;
    return {
      actionRequired: true,
      actionType: 'HOTEL_BOOKING',
      actionToken,
      summary: {
        property: availability.room.property_name,
        roomType: availability.room.room_type,
        checkIn,
        checkOut,
        nights: availability.nights,
        guests,
        total: `₹${availability.estimatedTotal}`,
      },
      confirmationPrompt: `Please confirm: Would you like to book ${availability.room.room_type} at ${availability.room.property_name} from ${checkIn} to ${checkOut} for ₹${availability.estimatedTotal}?`,
    };
  },

  async prepareSimulatedTransfer({ recipientEmail, amount }, user) {
    if (recipientEmail === user.email) {
      return { error: 'Cannot transfer funds to yourself.' };
    }
    const [recipients] = await pool.query('SELECT id, name FROM users WHERE email = ?', [recipientEmail]);
    if (!recipients.length) {
      return { error: `No user found with email ${recipientEmail}.` };
    }

    const [wallets] = await pool.query('SELECT balance FROM wallets WHERE user_id = ?', [user.id]);
    const balance = Number(wallets[0]?.balance || 0);
    if (balance < amount) {
      return { error: `Insufficient simulated funds. Current balance: ₹${balance.toFixed(2)}.` };
    }

    const actionToken = `act_xfer_${Date.now()}_${recipients[0].id}`;
    return {
      actionRequired: true,
      actionType: 'SIMULATED_TRANSFER',
      actionToken,
      summary: {
        recipientName: recipients[0].name,
        recipientEmail,
        amount: `₹${amount.toFixed(2)}`,
        notice: 'SIMULATED TRANSFER - No real money moves',
      },
      confirmationPrompt: `Please confirm: Transfer ₹${amount.toFixed(2)} (simulated) to ${recipients[0].name} (${recipientEmail})?`,
    };
  },
};

async function executeTool(toolName, args = {}, user) {
  const handler = toolHandlers[toolName];
  if (!handler) {
    throw new Error(`Tool ${toolName} not found in registry.`);
  }
  return await handler(args, user);
}

module.exports = {
  toolDefinitions,
  toolHandlers,
  executeTool,
};

