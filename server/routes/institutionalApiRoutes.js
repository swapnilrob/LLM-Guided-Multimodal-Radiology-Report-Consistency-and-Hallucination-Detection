const express = require('express');
const router = express.Router();
const { authenticateApiKey, requireScope } = require('../middleware/apiKeyAuth');
const { apiKeyLimiter, analysisLimiter } = require('../middleware/rateLimiter');
const upload = require('../middleware/uploadValidator');
const { verifyImageContent } = require('../middleware/verifyImageContent');
const { createAnalysis } = require('../controllers/analysisController');
const {
  listAnalyses,
  getAnalysisDetail,
  listTeams,
} = require('../controllers/institutionalApiController');

router.get(
  '/analyses',
  authenticateApiKey,
  apiKeyLimiter,
  requireScope('read:analyses'),
  listAnalyses
);

router.get(
  '/analyses/:id',
  authenticateApiKey,
  apiKeyLimiter,
  requireScope('read:analyses'),
  getAnalysisDetail
);

router.get(
  '/teams',
  authenticateApiKey,
  apiKeyLimiter,
  requireScope('read:teams'),
  listTeams
);

// F45 — submit an image and a report. Poll GET /analyses/:id for the result.
router.post(
  '/analyses',
  authenticateApiKey,
  apiKeyLimiter,
  requireScope('write:analyses'),
  analysisLimiter,
  upload.single('image'),
  verifyImageContent,
  createAnalysis
);

module.exports = router;
