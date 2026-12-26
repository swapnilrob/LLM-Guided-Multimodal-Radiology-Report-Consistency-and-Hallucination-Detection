const jwt = require('jsonwebtoken');

// Access and refresh tokens both carry the session id (sid), so revoking a
// session in the database immediately stops both tokens from working (C6).
const ACCESS_TOKEN_TTL = '15m';
const REFRESH_TOKEN_TTL = '7d';
const REFRESH_COOKIE_MAX_AGE = 7 * 24 * 60 * 60 * 1000; // 7 days in ms

const generateAccessToken = (userId, sessionId) =>
  jwt.sign({ id: String(userId), sid: String(sessionId) }, process.env.JWT_SECRET, {
    expiresIn: ACCESS_TOKEN_TTL,
  });

// rid names this one refresh token; only the newest one of a session is valid (F13)
const generateRefreshToken = (userId, sessionId, refreshId) =>
  jwt.sign({ id: String(userId), sid: String(sessionId), rid: refreshId }, process.env.JWT_REFRESH_SECRET, {
    expiresIn: REFRESH_TOKEN_TTL,
  });

// --- Temporary token for the second step of a 2FA sign-in (C1) ---
// Signed with a different secret and marked with purpose '2fa', so it can
// never be accepted as an access token.
const TWO_FACTOR_TOKEN_PURPOSE = '2fa';
const getTwoFactorTokenSecret = () =>
  process.env.JWT_2FA_SECRET || `${process.env.JWT_SECRET}:2fa-pending`;

const generateTwoFactorTempToken = (userId) =>
  jwt.sign({ id: String(userId), purpose: TWO_FACTOR_TOKEN_PURPOSE }, getTwoFactorTokenSecret(), {
    expiresIn: '5m',
  });

// Returns the decoded payload, or null if the token is invalid/expired.
const verifyTwoFactorTempToken = (token) => {
  try {
    const decoded = jwt.verify(token, getTwoFactorTokenSecret());
    return decoded.purpose === TWO_FACTOR_TOKEN_PURPOSE ? decoded : null;
  } catch {
    return null;
  }
};

// --- Refresh-token cookie ---
const refreshCookieOptions = () => ({
  httpOnly: true,
  secure: process.env.NODE_ENV === 'production',
  sameSite: 'strict',
  path: '/api/auth',
});

const sendRefreshTokenCookie = (res, token) => {
  res.cookie('refreshToken', token, {
    ...refreshCookieOptions(),
    maxAge: REFRESH_COOKIE_MAX_AGE,
  });
};

const clearRefreshTokenCookie = (res) => {
  res.clearCookie('refreshToken', refreshCookieOptions());
  // Also clear a cookie set by an older version of the app on path '/'
  res.clearCookie('refreshToken', { ...refreshCookieOptions(), path: '/' });
};

module.exports = {
  generateAccessToken,
  generateRefreshToken,
  generateTwoFactorTempToken,
  verifyTwoFactorTempToken,
  sendRefreshTokenCookie,
  clearRefreshTokenCookie,
};
