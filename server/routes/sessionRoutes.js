const express = require('express');
const router = express.Router();
const { getMySessions, revokeSession, revokeAllSessions } = require('../controllers/sessionController');
const { protect } = require('../middleware/authMiddleware');

router.get('/', protect, getMySessions);
router.post('/revoke-all', protect, revokeAllSessions);
router.delete('/:sessionId', protect, revokeSession);

module.exports = router;
