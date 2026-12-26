const rateLimit = require('express-rate-limit');

// F17 / M5 / Code Fix Guide 1.1 — every limit can be changed in .env, so an
// evaluation run can raise them without a code edit (see .env.evaluation.example).
const readLimit = (name, fallback) => {
  const value = Number(process.env[name]);
  return Number.isInteger(value) && value > 0 ? value : fallback;
};

// Signed-in requests are counted per user, anonymous ones per IP
const userOrIpKey = (req) => (req.user ? `user:${req.user._id}` : rateLimit.ipKeyGenerator(req.ip || ''));

// Authentication routes (login, register, 2FA): 5 per minute per IP
const authLimiter = rateLimit({
  windowMs: readLimit('RATE_LIMIT_AUTH_WINDOW_MS', 60 * 1000),
  max: readLimit('RATE_LIMIT_AUTH_MAX', 5),
  message: {
    success: false,
    message: 'Too many attempts. Please wait a minute and try again.',
  },
  standardHeaders: true,
  legacyHeaders: false,
});

// New analyses (single uploads): 10 per hour per user
const analysisLimiter = rateLimit({
  windowMs: readLimit('RATE_LIMIT_ANALYSIS_WINDOW_MS', 60 * 60 * 1000),
  max: readLimit('RATE_LIMIT_ANALYSIS_MAX', 10),
  keyGenerator: userOrIpKey,
  message: {
    success: false,
    message: 'Upload limit reached (10 analyses per hour). Please try again later.',
  },
  standardHeaders: true,
  legacyHeaders: false,
});

// Batch uploads (F11): 3 batch jobs per hour per user
const batchLimiter = rateLimit({
  windowMs: readLimit('RATE_LIMIT_BATCH_WINDOW_MS', 60 * 60 * 1000),
  max: readLimit('RATE_LIMIT_BATCH_MAX', 3),
  keyGenerator: userOrIpKey,
  message: {
    success: false,
    message: 'Batch limit reached. Please try again later.',
  },
  standardHeaders: true,
  legacyHeaders: false,
});

// F45 — institutional API: 60 requests per minute per API key
const apiKeyLimiter = rateLimit({
  windowMs: readLimit('RATE_LIMIT_API_KEY_WINDOW_MS', 60 * 1000),
  max: readLimit('RATE_LIMIT_API_KEY_MAX', 60),
  keyGenerator: (req) => `key:${req.apiKeyId}`,
  message: { success: false, message: 'Rate limit of this API key reached. Please slow down.' },
  standardHeaders: true,
  legacyHeaders: false,
});

// F38 — bug reports and replies: 20 per hour per user
const reportLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: readLimit('RATE_LIMIT_REPORT_MAX', 20),
  keyGenerator: userOrIpKey,
  message: { success: false, message: 'You have sent many reports. Please try again later.' },
  standardHeaders: true,
  legacyHeaders: false,
});

// General limiter for the rest of the API
const generalLimiter = rateLimit({
  windowMs: readLimit('RATE_LIMIT_GENERAL_WINDOW_MS', 15 * 60 * 1000),
  max: readLimit('RATE_LIMIT_GENERAL_MAX', 300),
  message: {
    success: false,
    message: 'Too many requests from this IP. Please try again later.',
  },
  standardHeaders: true,
  legacyHeaders: false,
});

module.exports = {
  authLimiter,
  analysisLimiter,
  batchLimiter,
  apiKeyLimiter,
  reportLimiter,
  generalLimiter,
};
