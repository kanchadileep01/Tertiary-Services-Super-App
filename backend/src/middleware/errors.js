const { ZodError } = require('zod');
const { AppError } = require('../utils/errors');

function notFoundHandler(req, _res, next) {
  next(new AppError(404, 'NOT_FOUND', `Route not found: ${req.method} ${req.path}`));
}

// Consistent error shape: { error: { code, message, details?, requestId } }
// eslint-disable-next-line no-unused-vars
function errorHandler(err, req, res, _next) {
  let status = 500;
  let code = 'INTERNAL_ERROR';
  let message = 'Something went wrong on our side. Please try again.';
  let details;

  if (err instanceof ZodError) {
    status = 422;
    code = 'VALIDATION_ERROR';
    message = 'Some fields need attention.';
    details = {};
    for (const issue of err.issues) {
      const key = issue.path.join('.') || '_';
      (details[key] = details[key] || []).push(issue.message);
    }
  } else if (err instanceof AppError) {
    ({ status, code, message, details } = err);
  } else if (err.type === 'entity.parse.failed') {
    status = 400;
    code = 'BAD_JSON';
    message = 'Request body is not valid JSON.';
  } else if (err.type === 'entity.too.large') {
    status = 413;
    code = 'PAYLOAD_TOO_LARGE';
    message = 'Request body is too large.';
  } else if (['ECONNREFUSED', 'PROTOCOL_CONNECTION_LOST', 'ETIMEDOUT'].includes(err.code)) {
    status = 503;
    code = 'SERVICE_UNAVAILABLE';
    message = 'The service is temporarily unavailable. Nothing was saved. Please try again shortly.';
  }

  if (status >= 500) {
    // Log code/message only; never SQL text, parameters, or request bodies (NFR-10).
    console.error(`[error] ${req.id} ${req.method} ${req.path} ${err.code || ''} ${err.message}`);
  }

  res.status(status).json({ error: { code, message, ...(details ? { details } : {}), requestId: req.id } });
}

module.exports = { notFoundHandler, errorHandler };
