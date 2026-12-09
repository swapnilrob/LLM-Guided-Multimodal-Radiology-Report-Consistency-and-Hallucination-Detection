const express = require('express');
const router = express.Router();
const {
  createAnalysis,
  getMyAnalyses,
  getAnalysisById,
  updateDecision,
  updateAnalysisTeam,
  deleteAnalysis,
} = require('../controllers/analysisController');
const { protect } = require('../middleware/authMiddleware');
const upload = require('../middleware/uploadValidator');

router.post('/', protect, upload.single('image'), createAnalysis);
router.get('/', protect, getMyAnalyses);
router.get('/:id', protect, getAnalysisById);
router.patch('/:id/decision', protect, updateDecision); // H1 — Accept / Overrule / Mark as Valid
router.patch('/:id/team', protect, updateAnalysisTeam); // H7 — share with a team workspace
router.delete('/:id', protect, deleteAnalysis);

module.exports = router;
