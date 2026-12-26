const express = require('express');
const router = express.Router();
const { createBatch, getMyBatches, getBatchById } = require('../controllers/batchController');
const { protect } = require('../middleware/authMiddleware');
const { batchLimiter } = require('../middleware/rateLimiter');
const upload = require('../middleware/uploadValidator');
const { verifyImageContent } = require('../middleware/verifyImageContent');

// F11 — batch analysis (up to BATCH_MAX_ITEMS image–report pairs, default 10)
const maxFiles = Math.max(2, Number(process.env.BATCH_MAX_ITEMS) || 10);

router.post('/', protect, batchLimiter, upload.array('images', maxFiles), verifyImageContent, createBatch);
router.get('/', protect, getMyBatches);
router.get('/:id', protect, getBatchById);

module.exports = router;
