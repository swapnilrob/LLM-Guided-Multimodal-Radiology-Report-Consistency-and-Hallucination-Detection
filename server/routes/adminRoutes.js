const express = require('express');
const router = express.Router();
const { protect, restrictTo } = require('../middleware/authMiddleware');
const {
  getMetrics,
  getAllUsers,
  updateUserRole,
  suspendUser,
  deleteUser,
  bulkUserAction,
  getUserActivity,
  resetUserPassword,
  getAuditLogs,
  getAnnouncements,
  createAnnouncement,
  deleteAnnouncement,
  getModelConfig,
  updateModelConfig,
  updateUserQuota,
  updateRoleQuota,
  getTeamQuotas,
  updateTeamQuota,
  getFeedback,
  getFeedbackStats,
  getResearchExport,
} = require('../controllers/adminController');
const { listReports, updateReport, replyAsAdmin } = require('../controllers/bugReportController');
const { getRetentionPolicy, updateRetentionPolicy } = require('../controllers/retentionController');

// All admin routes require login AND admin role
router.use(protect);
router.use(restrictTo('admin'));

// ── F32 — System Metrics ────────────────────────────────────
router.get('/metrics', getMetrics);

// ── F33 — User Management ───────────────────────────────────
router.get('/users',                getAllUsers);
router.patch('/users/:id/role',     updateUserRole);
router.patch('/users/:id/suspend',  suspendUser);
router.delete('/users/:id',         deleteUser);
router.post('/users/bulk',              bulkUserAction);
router.get('/users/:id/activity',       getUserActivity);
router.post('/users/:id/reset-password', resetUserPassword);

// ── F35 — Audit Logs ────────────────────────────────────────
router.get('/audit-logs', getAuditLogs);

// ── F37 — Announcements ─────────────────────────────────────
router.get('/announcements',        getAnnouncements);
router.post('/announcements',       createAnnouncement);
router.delete('/announcements/:id', deleteAnnouncement);

// ── F34 — Model Config ──────────────────────────────────────
router.get('/model-config', getModelConfig);
router.put('/model-config',  updateModelConfig);

// ── F36 — Quota ─────────────────────────────────────────────
router.patch('/users/:id/quota', updateUserQuota);
router.patch('/quotas/role', updateRoleQuota);
router.get('/teams', getTeamQuotas);
router.patch('/teams/:id/quota', updateTeamQuota);

// ── F19 — System-wide retention policy ─────────────────────
router.get('/retention-policy', getRetentionPolicy);
router.put('/retention-policy', updateRetentionPolicy);

// ── F38 — Feedback ──────────────────────────────────────────
router.get('/feedback', getFeedback);
router.get('/feedback-stats', getFeedbackStats);

// F38 — bug reports
router.get('/bug-reports', listReports);
router.patch('/bug-reports/:id', updateReport);
router.post('/bug-reports/:id/replies', replyAsAdmin);

// ── F39 — Research Export ───────────────────────────────────
router.get('/research-export', getResearchExport);

module.exports = router;