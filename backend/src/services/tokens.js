const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const env = require('../config/env');

const COOKIE_NAME = 'tssa_token';

function signSession(userId) {
  return jwt.sign({ sub: String(userId) }, env.jwtSecret, { expiresIn: env.jwtExpiresIn, algorithm: 'HS256' });
}

function verifySession(token) {
  return jwt.verify(token, env.jwtSecret, { algorithms: ['HS256'] });
}

function cookieOptions() {
  return { httpOnly: true, sameSite: 'lax', secure: env.isProd, path: '/', maxAge: 8 * 60 * 60 * 1000 };
}

function setSessionCookie(res, userId) {
  res.cookie(COOKIE_NAME, signSession(userId), cookieOptions());
}

function clearSessionCookie(res) {
  res.clearCookie(COOKIE_NAME, { ...cookieOptions(), maxAge: undefined });
}

const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

module.exports = { COOKIE_NAME, verifySession, setSessionCookie, clearSessionCookie, sha256 };
