const express = require('express');
const router = express.Router();
const { protect } = require('../middleware/authMiddleware');
const { reportLimiter } = require('../middleware/rateLimiter');
const { createReport, getMyReports, replyAsUser } = require('../controllers/bugReportController');

router.use(protect);
router.post('/', reportLimiter, createReport);
router.get('/', getMyReports);
router.post('/:id/replies', reportLimiter, replyAsUser);

module.exports = router;
