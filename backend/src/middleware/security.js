const rateLimit = require('express-rate-limit');
const env = require('../config/env');
const { AppError } = require('../utils/errors');

/**
 * Lightweight CSRF defence for cookie auth: every state-changing request must carry a
 * custom header. Browsers cannot add custom headers cross-site without a CORS preflight,
 * and our CORS policy only allows configured origins. SameSite=Lax cookies add a second layer.
 */
function csrfGuard(req, _res, next) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  if (req.get('x-requested-with') !== 'tssa-web') {
    return next(new AppError(403, 'CSRF_REJECTED', 'Missing required request header.'));
  }
  next();
}

const authLimiter = rateLimit({
  windowMs: env.authRateLimitWindowMin * 60 * 1000,
  max: env.authRateLimitMax,
  standardHeaders: true,
  legacyHeaders: false,
  handler: (_req, _res, next) =>
    next(new AppError(429, 'RATE_LIMITED', 'Too many attempts. Please wait a few minutes and try again.')),
});

module.exports = { csrfGuard, authLimiter };
