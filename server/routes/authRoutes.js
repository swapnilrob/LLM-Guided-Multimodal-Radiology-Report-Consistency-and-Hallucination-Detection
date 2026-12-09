const express = require('express');
const router = express.Router();
const {
  register,
  login,
  verifyTwoFactorLogin,
  changePassword,
  refreshToken,
  logout,
  getMe,
} = require('../controllers/authController');
const { setup2FA, verify2FASetup, disable2FA } = require('../controllers/twoFactorController');
const { protect } = require('../middleware/authMiddleware');
const { authLimiter } = require('../middleware/rateLimiter');

router.post('/register', authLimiter, register);
router.post('/login', authLimiter, login);
router.post('/verify-2fa', authLimiter, verifyTwoFactorLogin); // second step of a 2FA sign-in
router.post('/refresh', refreshToken);
router.post('/logout', logout);
router.get('/me', protect, getMe);
router.put('/change-password', protect, authLimiter, changePassword);

// 2FA management (the user must already be signed in)
router.post('/2fa/setup', protect, setup2FA);
router.post('/2fa/verify', protect, authLimiter, verify2FASetup);
router.post('/2fa/disable', protect, authLimiter, disable2FA);

module.exports = router;
