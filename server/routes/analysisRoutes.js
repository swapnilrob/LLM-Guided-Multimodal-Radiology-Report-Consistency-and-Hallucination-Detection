const express = require('express');
const router = express.Router();
const {
  createAnalysis,
  getMyAnalyses,
  getAnalysisById,
  exportAnalysis,
  updateDecision,
  updateAnalysisTeam,
  deleteAnalysis,
} = require('../controllers/analysisController');
const { protect } = require('../middleware/authMiddleware');
const { analysisLimiter } = require('../middleware/rateLimiter');
const upload = require('../middleware/uploadValidator');
const { verifyImageContent } = require('../middleware/verifyImageContent');

// F17 — 10 new analyses per hour per user (RATE_LIMIT_ANALYSIS_MAX)
router.post('/', protect, analysisLimiter, upload.single('image'), verifyImageContent, createAnalysis);
router.get('/', protect, getMyAnalyses);
router.get('/:id', protect, getAnalysisById);
router.get('/:id/export', protect, exportAnalysis); // F12
router.patch('/:id/decision', protect, updateDecision); // H1 — Accept / Overrule / Mark as Valid
router.patch('/:id/team', protect, updateAnalysisTeam); // H7 — share with a team workspace
router.delete('/:id', protect, deleteAnalysis);

module.exports = router;
