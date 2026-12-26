const express = require('express');
const router = express.Router();
const { getMyRetention, updateMyRetention } = require('../controllers/retentionController');
const { protect } = require('../middleware/authMiddleware');

// F19 — the signed-in user's auto-deletion schedule
router.get('/', protect, getMyRetention);
router.put('/', protect, updateMyRetention);

module.exports = router;
