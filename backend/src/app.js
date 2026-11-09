const crypto = require('crypto');
const express = require('express');
const helmet = require('helmet');
const cors = require('cors');
const cookieParser = require('cookie-parser');
const env = require('./config/env');
const { pool } = require('./config/db');
const { csrfGuard } = require('./middleware/security');
const { notFoundHandler, errorHandler } = require('./middleware/errors');

const app = express();
app.disable('x-powered-by');

app.use((req, res, next) => {
  req.id = crypto.randomUUID();
  res.setHeader('X-Request-Id', req.id);
  next();
});
app.use(helmet());
app.use(cors({ origin: env.corsOrigins, credentials: true })); // narrow allow-list, never '*'
app.use(express.json({ limit: '50kb' }));
app.use(cookieParser());
app.use(csrfGuard);

const api = express.Router();
api.get('/health', async (_req, res, next) => {
  try {
    await pool.query('SELECT 1');
    res.json({ data: { status: 'ok', database: 'up' } });
  } catch (err) { next(err); }
});
api.use('/auth', require('./modules/auth/routes'));
api.use('/users', require('./modules/users/routes'));
api.use('/dashboard', require('./modules/dashboard/routes'));
api.use('/notifications', require('./modules/notifications/routes'));
api.use('/ai', require('./modules/ai/routes'));
// Customer-facing sector routers are mounted at the root; each guards only its own path prefixes.
api.use(require('./modules/hospitality/routes'));
api.use(require('./modules/entertainment/routes'));
api.use(require('./modules/retail/routes'));
api.use(require('./modules/finance/routes'));
// Everything under /admin guards itself per route (admin vs sector operator).
api.use('/admin', require('./modules/admin/routes'));
api.use('/admin', require('./modules/hospitality/manage'));
api.use('/admin', require('./modules/entertainment/manage'));
api.use('/admin', require('./modules/retail/manage'));
api.use('/admin', require('./modules/finance/manage'));
// Phase 5 adds admin reports here

app.use('/api/v1', api);
app.use(notFoundHandler);
app.use(errorHandler);

module.exports = app;
