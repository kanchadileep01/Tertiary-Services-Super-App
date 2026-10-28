/* Idempotent demo seed. Safe to run more than once. DEMO PASSWORDS ONLY - never use in production. */
const bcrypt = require('bcryptjs');
const { pool, withTransaction } = require('../src/config/db');
const env = require('../src/config/env');

const ROLES = ['customer', 'admin', 'hospitality_operator', 'event_operator', 'retail_operator', 'finance_operator'];

const USERS = [
  { name: 'Ada Admin', email: 'admin@tssa.test', password: 'Admin#12345', roles: ['admin', 'customer'] },
  { name: 'Casey Customer', email: 'customer@tssa.test', password: 'Customer#12345', roles: ['customer'] },
  { name: 'Hana Hotelier', email: 'hotel@tssa.test', password: 'Hotel#123456', roles: ['hospitality_operator'] },
  { name: 'Ezra Events', email: 'events@tssa.test', password: 'Events#12345', roles: ['event_operator'] },
  { name: 'Rhys Retail', email: 'retail@tssa.test', password: 'Retail#12345', roles: ['retail_operator'] },
  { name: 'Fiona Finance', email: 'finance@tssa.test', password: 'Finance#12345', roles: ['finance_operator'] },
];

const EXPENSE_CATEGORIES = ['Food', 'Transport', 'Accommodation', 'Entertainment', 'Shopping', 'Bills', 'Other'];

async function main() {
  if (env.isProd) throw new Error('Refusing to seed demo data in production.');

  for (const r of ROLES) await pool.query('INSERT IGNORE INTO roles (name) VALUES (?)', [r]);
  for (const c of EXPENSE_CATEGORIES) {
    const [ex] = await pool.query('SELECT id FROM expense_categories WHERE user_id IS NULL AND name = ?', [c]);
    if (!ex.length) await pool.query('INSERT INTO expense_categories (user_id, name) VALUES (NULL, ?)', [c]);
  }

  const ids = {};
  for (const u of USERS) {
    const [ex] = await pool.query('SELECT id FROM users WHERE email = ?', [u.email]);
    if (ex.length) { ids[u.email] = ex[0].id; continue; }
    const hash = await bcrypt.hash(u.password, 12);
    ids[u.email] = await withTransaction(async (conn) => {
      const [res] = await conn.query('INSERT INTO users (name, email, password_hash) VALUES (?, ?, ?)', [u.name, u.email, hash]);
      for (const r of u.roles) {
        await conn.query('INSERT INTO user_roles (user_id, role_id) SELECT ?, id FROM roles WHERE name = ?', [res.insertId, r]);
      }
      await conn.query('INSERT INTO wallets (user_id, currency) VALUES (?, ?)', [res.insertId, 'INR']);
      return res.insertId;
    });
  }

  // Finance demo data (idempotent): starting demo funds and a few expenses for the demo customer.
  {
    const uid = ids['customer@tssa.test'];
    const [[w]] = await pool.query('SELECT id FROM wallets WHERE user_id = ?', [uid]);
    const [[{ n }]] = await pool.query('SELECT COUNT(*) AS n FROM demo_transactions WHERE wallet_id = ?', [w.id]);
    if (!Number(n)) {
      await withTransaction(async (conn) => {
        const ref = require('../src/utils/reference').generateReference('demoTransaction');
        const [t] = await conn.query("INSERT INTO demo_transactions (reference, wallet_id, type, amount, status, description) VALUES (?, ?, 'CREDIT', '25000.00', 'DEMO_COMPLETED', 'Welcome demo credit (simulated)')", [ref, w.id]);
        await conn.query("INSERT INTO ledger_entries (transaction_id, wallet_id, direction, amount) VALUES (?, ?, 'CREDIT', '25000.00')", [t.insertId, w.id]);
        await conn.query("UPDATE wallets SET balance = balance + 25000.00 WHERE id = ?", [w.id]);
      });
    }
    const [[{ e }]] = await pool.query('SELECT COUNT(*) AS e FROM expenses WHERE user_id = ?', [uid]);
    if (!Number(e)) {
      const [cs] = await pool.query('SELECT id, name FROM expense_categories WHERE user_id IS NULL');
      const c = Object.fromEntries(cs.map((x) => [x.name, x.id]));
      const rows = [
        ['Food', '350.00', 1, 'Biryani at Paradise, Hyderabad'],
        ['Transport', '150.00', 2, 'Auto rickshaw fare'],
        ['Food', '1200.00', 6, 'Weekly groceries from BigBasket'],
        ['Entertainment', '500.00', 9, 'PVR Cinema ticket'],
        ['Bills', '999.00', 12, 'Jio prepaid recharge'],
        ['Shopping', '1500.00', 17, 'Books from Flipkart'],
        ['Transport', '750.00', 24, 'Rajdhani Express ticket'],
        ['Food', '280.00', 33, 'Street food at Chandni Chowk'],
      ];
      for (const [cat, amt, daysAgo, d] of rows) {
        await pool.query('INSERT INTO expenses (user_id, category_id, amount, currency, expense_date, description) VALUES (?, ?, ?, ?, DATE_SUB(UTC_DATE(), INTERVAL ? DAY), ?)', [uid, c[cat], amt, 'INR', daysAgo, d]);
      }
    }
  }

  // ==================== HOTELS & ROOMS (Indian cities, prices in ₹) ====================
  const [[{ n: propCount }]] = await pool.query('SELECT COUNT(*) AS n FROM properties');
  if (!propCount) {
    const op = ids['hotel@tssa.test'];

    const hotels = [
      // [name, description, location, amenities, rooms[]]
      ['Taj Palace Mumbai', 'Iconic 5-star luxury hotel overlooking the Gateway of India and the Arabian Sea. World-class dining, spa, and heritage suites.',
       'Apollo Bunder, Colaba, Mumbai', 'WiFi,Pool,Spa,Gym,Restaurant,Bar,Valet Parking,Concierge,Room Service,Business Centre',
       [
         ['Standard Room', 2, '8500.00'],
         ['Deluxe Sea View', 2, '14500.00'],
         ['Premium Suite', 3, '28000.00'],
         ['Heritage Grand Suite', 4, '55000.00'],
       ]],

      ['The Oberoi New Delhi', 'Ultra-luxury hotel in the heart of Lutyens Delhi with panoramic views of the Delhi Golf Club greens.',
       'Dr Zakir Hussain Marg, New Delhi', 'WiFi,Pool,Spa,Gym,Restaurant,Bar,Butler Service,Limousine,Business Centre',
       [
         ['Deluxe Room', 2, '12000.00'],
         ['Premier Room', 2, '18500.00'],
         ['Kohinoor Suite', 3, '45000.00'],
         ['Presidential Suite', 4, '95000.00'],
       ]],

      ['Rambagh Palace Jaipur', 'Former residence of the Maharaja of Jaipur, now a luxury heritage hotel set in 47 acres of Mughal gardens.',
       'Bhawani Singh Road, Jaipur', 'WiFi,Pool,Spa,Gym,Restaurant,Bar,Polo Ground,Croquet Lawn,Heritage Walk,Peacock Garden',
       [
         ['Palace Room', 2, '15000.00'],
         ['Luxury Suite', 3, '32000.00'],
         ['Historical Suite', 3, '52000.00'],
         ['Grand Royal Suite', 4, '120000.00'],
       ]],

      ['Goa Marriott Resort & Spa', 'Beachfront resort on Miramar beach with tropical gardens, infinity pool, and direct beach access.',
       'Miramar Beach, Panaji, Goa', 'WiFi,Pool,Beach Access,Spa,Gym,Restaurant,Bar,Water Sports,Kids Club,Live Music',
       [
         ['Deluxe Garden View', 2, '6500.00'],
         ['Premium Sea View', 2, '9500.00'],
         ['Family Suite', 4, '14000.00'],
         ['Beach Villa', 4, '22000.00'],
       ]],

      ['ITC Gardenia Bangalore', 'Award-winning luxury hotel in the heart of Bengaluru, known for sustainable luxury and exceptional cuisine.',
       'Residency Road, Bangalore', 'WiFi,Pool,Spa,Gym,Restaurant,Bar,Business Centre,Concierge,Club Lounge',
       [
         ['ITC One Room', 2, '7500.00'],
         ['Executive Club Room', 2, '11000.00'],
         ['ITC One Suite', 3, '20000.00'],
         ['Presidential Suite', 4, '65000.00'],
       ]],

      ['Taj Lake Palace Udaipur', 'Floating marble palace in the middle of Lake Pichola, one of the most romantic hotels in the world.',
       'Lake Pichola, Udaipur', 'WiFi,Pool,Spa,Boat Ride,Restaurant,Bar,Heritage Walk,Mewar Cultural Evening,Rooftop Dining',
       [
         ['Luxury Room Lake View', 2, '25000.00'],
         ['Royal Suite', 3, '48000.00'],
         ['Grand Royal Suite', 4, '85000.00'],
       ]],

      ['BrijRama Palace Varanasi', 'A 200-year-old palace on the banks of the Ganges, offering an immersive spiritual and cultural experience.',
       'Darbhanga Ghat, Varanasi', 'WiFi,River View,Heritage Walk,Ganga Aarti View,Restaurant,Yoga,Meditation Room,Ayurvedic Spa',
       [
         ['Heritage Room', 2, '5500.00'],
         ['Ganga View Room', 2, '8000.00'],
         ['Maharaja Suite', 3, '16000.00'],
       ]],

      ['Brunton Boatyard Kochi', 'Colonial-era boutique hotel on the waterfront of Fort Kochi with views of the Chinese fishing nets.',
       'Fort Kochi, Kochi, Kerala', 'WiFi,Pool,Spa,Restaurant,Bar,Harbour View,Heritage Walk,Ayurvedic Treatments,Library',
       [
         ['Superior Room', 2, '6000.00'],
         ['Deluxe Harbour View', 2, '9000.00'],
         ['Dutch Suite', 3, '15000.00'],
       ]],

      ['Wildflower Hall Shimla', 'Former residence of Lord Kitchener, perched at 8,250 feet amidst cedar forests in the Himalayas.',
       'Chharabra, Shimla, Himachal Pradesh', 'WiFi,Pool,Spa,Gym,Restaurant,Bar,Trekking,Mountain Biking,Ice Skating,Bonfire',
       [
         ['Deluxe Valley View', 2, '12000.00'],
         ['Premier Room', 2, '16000.00'],
         ['Lord Kitchener Suite', 3, '35000.00'],
         ['Presidential Cottage', 4, '75000.00'],
       ]],

      ['Taj Falaknuma Palace Hyderabad', 'Nizam-era palace perched 2,000 feet above Hyderabad, offering unmatched royal grandeur and city views.',
       'Engine Bowli, Falaknuma, Hyderabad', 'WiFi,Pool,Spa,Gym,Restaurant,Bar,Heritage Walk,Horse-drawn Carriage,Library,Croquet Lawn',
       [
         ['Palace Room', 2, '18000.00'],
         ['Historical Suite', 3, '38000.00'],
         ['Nizam Suite', 4, '80000.00'],
         ['Grand Presidential Suite', 4, '200000.00'],
       ]],
    ];

    for (const [name, desc, location, amenities, rooms] of hotels) {
      const [p] = await pool.query(
        'INSERT INTO properties (operator_id, name, description, location, amenities) VALUES (?,?,?,?,?)',
        [op, name, desc, location, amenities]);
      for (const [roomType, capacity, price] of rooms) {
        await pool.query(
          'INSERT INTO rooms (property_id, room_type, capacity, nightly_price) VALUES (?,?,?,?)',
          [p.insertId, roomType, capacity, price]);
      }
    }
  }

  // ==================== EVENTS (Indian cities, prices in ₹) ====================
  const [[{ n: evCount }]] = await pool.query('SELECT COUNT(*) AS n FROM events');
  if (!evCount) {
    const org = ids['events@tssa.test'];

    const events = [
      // [title, description, category, venue, city, daysFromNow, status, tickets[]]
      ['Arijit Singh Live in Concert',
       'Experience the magic of Bollywood\'s most beloved voice performing his greatest hits in an unforgettable evening under the stars.',
       'Concert', 'JLN Stadium', 'New Delhi', 30, 'PUBLISHED',
       [['Silver', '2500.00', 5000], ['Gold', '5000.00', 2000], ['Platinum', '8500.00', 500], ['VVIP Lounge', '15000.00', 100]]],

      ['Sunburn Festival Goa 2027',
       'Asia\'s biggest electronic dance music festival returns to the beaches of Goa with international DJs, immersive stages, and 3 days of non-stop music.',
       'Music Festival', 'Vagator Beach', 'Goa', 60, 'PUBLISHED',
       [['Day Pass', '3500.00', 10000], ['3-Day Pass', '8000.00', 5000], ['VIP 3-Day Pass', '18000.00', 1000]]],

      ['Jaipur Literature Festival',
       'The world\'s largest free literary festival featuring authors, thinkers, and artists from across the globe in the stunning Diggi Palace.',
       'Literature', 'Diggi Palace', 'Jaipur', 90, 'PUBLISHED',
       [['Free Entry Pass', '0.00', 20000], ['Front Row Reserved', '1500.00', 500], ['Author Meet & Greet', '5000.00', 100]]],

      ['IPL Match: RCB vs MI',
       'Watch the electrifying clash between Royal Challengers Bangalore and Mumbai Indians live at the M. Chinnaswamy Stadium.',
       'Sports', 'M. Chinnaswamy Stadium', 'Bangalore', 20, 'PUBLISHED',
       [['General Stand', '800.00', 15000], ['Pavilion', '2500.00', 5000], ['Corporate Box', '12000.00', 500], ['Premium Hospitality Box', '25000.00', 100]]],

      ['Navratri Dandiya Night',
       'Nine nights of vibrant Garba and Dandiya celebrations with live orchestras, traditional food stalls, and glittering decorations.',
       'Cultural', 'GMDC Ground', 'Ahmedabad', 45, 'PUBLISHED',
       [['Single Night Pass', '500.00', 8000], ['Season Pass (9 Nights)', '3500.00', 3000], ['Couple Pass (Per Night)', '800.00', 4000]]],

      ['Bengaluru International Film Festival',
       'A curated selection of award-winning international and Indian indie films screened across multiple venues in the Garden City.',
       'Film', 'Orion Mall Cinemas', 'Bangalore', 75, 'PUBLISHED',
       [['Single Screening', '300.00', 2000], ['Day Pass (All Screenings)', '1200.00', 500], ['Festival Pass (Full Week)', '4000.00', 200]]],

      ['Mumbai Food Festival',
       'A celebration of Mumbai\'s incredible street food and fine dining, featuring 100+ stalls, live cooking demos, and celebrity chef appearances.',
       'Food', 'BKC Ground', 'Mumbai', 35, 'PUBLISHED',
       [['General Entry', '250.00', 10000], ['Tasting Pass (20 Tokens)', '1500.00', 3000], ['Premium All-You-Can-Eat', '3000.00', 1000]]],

      ['Kochi Biennale Art Exhibition',
       'India\'s premier contemporary art exhibition showcasing installations, performances, and artworks by 90+ artists from 30 countries.',
       'Art', 'Aspinwall House, Fort Kochi', 'Kochi', 100, 'PUBLISHED',
       [['Day Pass', '200.00', 5000], ['Season Pass (3 Months)', '500.00', 2000], ['Guided Tour Pass', '1500.00', 500]]],

      ['Techsparks Startup Summit',
       'India\'s largest startup-tech summit bringing together 10,000+ founders, investors, and technologists for two days of learning and networking.',
       'Technology', 'KTPO Convention Center', 'Bangalore', 50, 'PUBLISHED',
       [['Standard', '4000.00', 5000], ['Premium (Front Rows + Lounge)', '10000.00', 1000], ['VIP (All-Access + Dinner)', '25000.00', 200]]],

      ['Varanasi Classical Music Festival',
       'Three evenings of soulful Indian classical music on the ghats of Varanasi, featuring renowned sitarists, tabla maestros, and vocalists.',
       'Music', 'Tulsi Ghat', 'Varanasi', 40, 'PUBLISHED',
       [['Open Seating', '400.00', 3000], ['Reserved Chair', '1200.00', 800], ['Artist Meet Pass', '3500.00', 100]]],

      ['Pushkar Camel Fair (Draft)',
       'The famous annual camel fair in the Thar desert featuring camel races, folk performances, hot air balloon rides, and a massive trading market.',
       'Cultural', 'Pushkar Fairground', 'Pushkar', 120, 'DRAFT',
       [['Day Entry', '150.00', 20000], ['Camping Package (3 Nights)', '6000.00', 500]]],

      ['Kerala Backwater Cruise Night',
       'An exclusive evening cruise through the Alleppey backwaters with traditional Kerala cuisine, Kathakali performance, and live Chenda melam.',
       'Cultural', 'Alleppey Backwaters', 'Alleppey', 55, 'PUBLISHED',
       [['Deck Seating', '2000.00', 200], ['Premium Houseboat Cabin', '5500.00', 50], ['Royal Cruise Suite', '12000.00', 10]]],
    ];

    for (const [title, desc, cat, venue, city, days, status, tickets] of events) {
      const [ex] = await pool.query('SELECT id FROM events WHERE title = ?', [title]);
      if (ex.length) continue;
      const [e] = await pool.query(
        `INSERT INTO events (organizer_id, title, description, category, venue, city, starts_at, ends_at, sale_cutoff, status)
         VALUES (?, ?, ?, ?, ?, ?, DATE_ADD(UTC_TIMESTAMP(), INTERVAL ? DAY), DATE_ADD(UTC_TIMESTAMP(), INTERVAL ? DAY) + INTERVAL 4 HOUR,
                 DATE_ADD(UTC_TIMESTAMP(), INTERVAL ? DAY), ?)`, [org, title, desc, cat, venue, city, days, days, days - 1, status]);
      for (const [n, price, cap] of tickets) {
        await pool.query('INSERT INTO ticket_types (event_id, name, price, capacity) VALUES (?,?,?,?)', [e.insertId, n, price, cap]);
      }
    }
  }

  // ==================== RETAIL ITEMS (Indian products, prices in ₹) ====================
  await pool.query("INSERT IGNORE INTO categories (name) VALUES ('Ethnic Wear'), ('Electronics'), ('Home & Kitchen'), ('Books & Stationery'), ('Food & Beverages'), ('Beauty & Personal Care'), ('Sports & Fitness'), ('Travel Accessories')");
  const [cats] = await pool.query('SELECT id, name FROM categories');
  const cat = Object.fromEntries(cats.map((c) => [c.name, c.id]));

  const products = [
    // Ethnic Wear
    ['Ethnic Wear', 'ETH-001', 'Men\'s Cotton Kurta Pajama Set', 'Hand-block printed Jaipur cotton kurta with matching pajama. Available in indigo, maroon, and olive.', '1299.00', 120, 'ACTIVE'],
    ['Ethnic Wear', 'ETH-002', 'Women\'s Banarasi Silk Saree', 'Pure Banarasi silk saree with intricate gold zari weaving. Comes with matching blouse piece.', '4999.00', 40, 'ACTIVE'],
    ['Ethnic Wear', 'ETH-003', 'Nehru Jacket (Modi Jacket)', 'Premium linen Nehru jacket in charcoal grey, perfect for formal and festive occasions.', '1899.00', 60, 'ACTIVE'],
    ['Ethnic Wear', 'ETH-004', 'Embroidered Dupatta', 'Phulkari embroidered dupatta from Punjab, vibrant multicolour threadwork on georgette.', '799.00', 200, 'ACTIVE'],
    ['Ethnic Wear', 'ETH-005', 'Kids Lehenga Choli Set', 'Festive kids lehenga choli with mirror work and sequins. Ages 4-12 years.', '1599.00', 80, 'ACTIVE'],

    // Electronics
    ['Electronics', 'ELC-001', 'boAt Rockerz 450 Wireless Headphones', 'Over-ear Bluetooth headphones with 15-hour battery, padded ear cushions, and deep bass.', '1499.00', 90, 'ACTIVE'],
    ['Electronics', 'ELC-002', 'Realme USB-C 33W Fast Charger', 'DART charge compatible fast charger with braided cable. Works with all USB-C devices.', '799.00', 150, 'ACTIVE'],
    ['Electronics', 'ELC-003', 'Portronics Desk Lamp with Wireless Charger', 'LED desk lamp with adjustable brightness, colour temperature control, and built-in 15W wireless charging pad.', '2499.00', 35, 'ACTIVE'],
    ['Electronics', 'ELC-004', 'Noise ColorFit Ultra 3 Smartwatch', '1.96" AMOLED display, SpO2 tracker, 7-day battery, 100+ watch faces, Bluetooth calling.', '3999.00', 50, 'ACTIVE'],
    ['Electronics', 'ELC-005', 'Fire-Boltt Ninja Call Pro Smartwatch', 'Budget smartwatch with calling, 2" display, IP67 rating. Currently sold out.', '1999.00', 0, 'ACTIVE'],
    ['Electronics', 'ELC-006', 'Ambrane 20000mAh Power Bank', 'Dual USB output, LED indicator, fast charging support. Compact travel-friendly design.', '1299.00', 70, 'ACTIVE'],

    // Home & Kitchen
    ['Home & Kitchen', 'HOM-001', 'Milton Thermosteel Flask 1L', 'Double-walled vacuum-insulated steel flask. Keeps beverages hot for 24 hours. BPA-free.', '899.00', 100, 'ACTIVE'],
    ['Home & Kitchen', 'HOM-002', 'Prestige Omega Deluxe Tawa', 'Non-stick granite-finish tawa for rotis and dosas. 280mm. Induction compatible.', '699.00', 60, 'ACTIVE'],
    ['Home & Kitchen', 'HOM-003', 'Cello Opalware Dinner Set (19 pcs)', 'Lightweight, chip-resistant opalware dinner set. Microwave and dishwasher safe. Lily print.', '1499.00', 30, 'ACTIVE'],
    ['Home & Kitchen', 'HOM-004', 'Pigeon Handy Chopper XL', 'Manual vegetable chopper with 5 blades and whisker blade. 900ml capacity.', '399.00', 200, 'ACTIVE'],
    ['Home & Kitchen', 'HOM-005', 'Kuber Industries Cotton Fridge Cover', 'Embroidered cotton fridge top cover with 6 pockets. Fits standard double-door refrigerators.', '349.00', 150, 'ACTIVE'],

    // Books & Stationery
    ['Books & Stationery', 'BKS-001', 'Wings of Fire by APJ Abdul Kalam', 'Autobiography of India\'s beloved former President and missile man. Inspiring and timeless.', '299.00', 200, 'ACTIVE'],
    ['Books & Stationery', 'BKS-002', 'Classmate Premium Notebook (Pack of 6)', '180 pages ruled, single-line. Premium quality paper, no ink bleed.', '450.00', 300, 'ACTIVE'],
    ['Books & Stationery', 'BKS-003', 'Cello Butterflow Ball Pen (Pack of 10)', 'Ultra-smooth writing, 0.7mm tip. Assorted colours — blue, black, red, green.', '180.00', 500, 'ACTIVE'],
    ['Books & Stationery', 'BKS-004', 'Apsara Geometry Box', 'Complete geometry set: compass, divider, protractor, set squares, scale, pencil, and eraser.', '199.00', 120, 'ACTIVE'],
    ['Books & Stationery', 'BKS-005', 'The White Tiger by Aravind Adiga', 'Booker Prize-winning novel about modern India. A darkly humorous tale.', '350.00', 80, 'ACTIVE'],

    // Food & Beverages
    ['Food & Beverages', 'FNB-001', 'Tata Tea Gold Premium 500g', 'Premium long-leaf Assam tea blend with 15% special long leaves for a richer, stronger cup.', '285.00', 200, 'ACTIVE'],
    ['Food & Beverages', 'FNB-002', 'MDH Garam Masala 100g', 'The iconic spice blend from Mahashian Di Hatti. A kitchen essential for Indian cooking.', '99.00', 300, 'ACTIVE'],
    ['Food & Beverages', 'FNB-003', 'Haldiram\'s Aloo Bhujia 400g', 'Crispy spiced potato noodle snack. A beloved namkeen from India\'s favourite snack brand.', '150.00', 250, 'ACTIVE'],
    ['Food & Beverages', 'FNB-004', 'Paper Boat Aam Panna (Pack of 6)', 'Traditional raw mango drink. No preservatives, no artificial flavours. 200ml each.', '180.00', 180, 'ACTIVE'],
    ['Food & Beverages', 'FNB-005', 'Organic Darjeeling Green Tea 100 Bags', 'First-flush Darjeeling green tea leaves in pyramid tea bags. USDA Organic certified.', '499.00', 90, 'ACTIVE'],
    ['Food & Beverages', 'FNB-006', 'Chai Masala Blend 200g', 'Artisanal blend of cardamom, ginger, cinnamon, cloves, and black pepper for the perfect masala chai.', '199.00', 150, 'ACTIVE'],

    // Beauty & Personal Care
    ['Beauty & Personal Care', 'BPC-001', 'Biotique Bio Sandalwood Face Cream 50g', 'SPF 50 sunscreen with sandalwood extract. Ultra-sheer, non-greasy formula for Indian skin.', '349.00', 120, 'ACTIVE'],
    ['Beauty & Personal Care', 'BPC-002', 'Himalaya Neem Face Wash 200ml', 'Purifying neem face wash for pimple-free clear skin. India\'s most trusted herbal brand.', '199.00', 200, 'ACTIVE'],
    ['Beauty & Personal Care', 'BPC-003', 'Forest Essentials Soundarya Serum', 'Luxurious Ayurvedic beauty serum with pure 24K gold and precious oils. 25ml.', '4250.00', 20, 'ACTIVE'],
    ['Beauty & Personal Care', 'BPC-004', 'Kama Ayurveda Rose Water 200ml', 'Pure steam-distilled Kannauj rose water. Toner, setting spray, or add to bath.', '595.00', 80, 'ACTIVE'],

    // Sports & Fitness
    ['Sports & Fitness', 'SPF-001', 'SG Cricket Bat (Kashmir Willow)', 'Full-size SG Kashmir willow cricket bat. Short handle, ideal for leather ball cricket.', '1899.00', 30, 'ACTIVE'],
    ['Sports & Fitness', 'SPF-002', 'Nivia Storm Football Size 5', 'Rubberised molded football for all surfaces. Official size and weight.', '499.00', 50, 'ACTIVE'],
    ['Sports & Fitness', 'SPF-003', 'Boldfit Yoga Mat 6mm', 'Anti-skid EVA yoga mat with carrying strap. Sweat-resistant surface.', '599.00', 80, 'ACTIVE'],
    ['Sports & Fitness', 'SPF-004', 'Strauss Adjustable Dumbbells 20kg Set', 'PVC-coated cement-filled dumbbell set with threaded rods. Home gym essential.', '1799.00', 25, 'ACTIVE'],
    ['Sports & Fitness', 'SPF-005', 'Yonex Badminton Racket GR-303', 'Steel shaft, isometric head shape. Ideal for beginners and recreational players.', '699.00', 4, 'ACTIVE'],

    // Travel Accessories
    ['Travel Accessories', 'TRV-001', 'Safari Polycarbonate Cabin Luggage 55cm', 'Lightweight hardside cabin trolley with 360° spinner wheels. TSA-approved lock.', '2799.00', 40, 'ACTIVE'],
    ['Travel Accessories', 'TRV-002', 'Wildcraft Neck Pillow with Hood', 'Memory foam travel neck pillow with built-in hood. Machine washable cover.', '899.00', 60, 'ACTIVE'],
    ['Travel Accessories', 'TRV-003', 'American Tourister Backpack 32L', 'Water-resistant laptop backpack with padded straps and multiple compartments.', '1499.00', 50, 'ACTIVE'],
    ['Travel Accessories', 'TRV-004', 'Skybags Duffle Bag 52cm', 'Spacious duffle with shoe compartment, gym and weekend travel bag. Foldable.', '999.00', 70, 'ACTIVE'],
    ['Travel Accessories', 'TRV-099', 'Retired Passport Holder (Discontinued)', 'Faux leather passport holder. No longer sold.', '299.00', 10, 'INACTIVE'],
  ];

  for (const [c, sku, name, desc, price, stock, status] of products) {
    await pool.query('INSERT IGNORE INTO products (category_id, sku, name, description, price, stock_quantity, status) VALUES (?,?,?,?,?,?,?)', [cat[c], sku, name, desc, price, stock, status]);
  }

  console.log('Seed complete. Demo logins (DEMO ONLY):');
  for (const u of USERS) console.log(`  ${u.email.padEnd(20)} ${u.password.padEnd(16)} [${u.roles.join(', ')}]`);
  await pool.end();
}

main().catch((err) => { console.error('Seed failed:', err.message); process.exit(1); });
