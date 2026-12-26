// Test environment: fixed secrets, no real database, no network.
process.env.NODE_ENV = 'test';
['EMAIL_USER', 'EMAIL_PASS', 'SMTP_HOST', 'REQUIRE_2FA', 'AUDIT_MONGODB_URI', 'DEFAULT_MONTHLY_ANALYSES'].forEach((name) => {
  process.env[name] = ''; // a value in .env must not change the tests
});
process.env.RATE_LIMIT_AUTH_MAX = '1000';
process.env.JWT_SECRET = 'test-jwt-secret';
process.env.JWT_REFRESH_SECRET = 'test-refresh-secret';
process.env.ENCRYPTION_KEY = 'a'.repeat(64);
process.env.AI_SERVICE_URL = 'http://ai.test';
process.env.AI_RETRY_DELAY_MS = '1';
process.env.AI_RETRY_MAX_DELAY_MS = '5';
process.env.PIPELINE_STEP_RESTART_DELAY_MS = '1';
process.env.CLOUDINARY_CLOUD_NAME = 'test';
process.env.CLOUDINARY_API_KEY = 'test';
process.env.CLOUDINARY_API_SECRET = 'test';

// Any database call that a test forgot to mock fails at once instead of
// waiting 10 s for a connection that never comes.
require('mongoose').set('bufferCommands', false);
