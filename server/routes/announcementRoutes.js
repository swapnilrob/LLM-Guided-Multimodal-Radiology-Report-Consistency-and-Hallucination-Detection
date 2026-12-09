const express = require('express');
const router = express.Router();
const { protect } = require('../middleware/authMiddleware');
const { getActiveAnnouncements } = require('../controllers/announcementController');

router.get('/active', protect, getActiveAnnouncements);

module.exports = router;
