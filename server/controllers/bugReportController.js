// F38 — in-app feedback and bug reports, and the admin inbox for them.
const mongoose = require('mongoose');
const BugReport = require('../models/BugReport');
const { logAction } = require('../utils/auditLogger');
const { notify, notifyAdmins } = require('../utils/notify');

const TYPES = ['bug', 'feedback', 'feature'];
const SEVERITIES = ['low', 'medium', 'high', 'critical'];
const STATUSES = ['open', 'in_progress', 'resolved'];
const STATUS_TEXT = { open: 'open', in_progress: 'in progress', resolved: 'resolved' };

const text = (value) => (typeof value === 'string' ? value.trim() : '');
const notFound = (res) => res.status(404).json({ success: false, message: 'Report not found' });
const badRequest = (res, message) => res.status(400).json({ success: false, message });

const withPeople = (query) =>
  query.populate('user', 'fullName email').populate('replies.author', 'fullName');

// POST /api/bug-reports   Body: { type?, title, description, page?, severity? }
const createReport = async (req, res, next) => {
  try {
    const { type = 'bug', severity = 'medium', page } = req.body || {};
    const title = text(req.body?.title);
    const description = text(req.body?.description);
    if (!title || !description) return badRequest(res, 'Title and description are required');
    if (title.length > 150) return badRequest(res, 'The title is limited to 150 characters');
    if (description.length > 5000) return badRequest(res, 'The description is limited to 5000 characters');
    if (!TYPES.includes(type)) return badRequest(res, 'Unknown type');
    if (!SEVERITIES.includes(severity)) return badRequest(res, 'Unknown severity');

    const report = await BugReport.create({
      user: req.user._id,
      type,
      title,
      description,
      severity,
      page: text(page).slice(0, 300) || null,
    });
    await notifyAdmins('bug_report', `${req.user.fullName} sent a report: "${title}"`, '/admin?tab=reports');
    return res.status(201).json({ success: true, report });
  } catch (error) {
    return next(error);
  }
};

// GET /api/bug-reports — the signed-in user's own reports
const getMyReports = async (req, res, next) => {
  try {
    const reports = await withPeople(BugReport.find({ user: req.user._id })).sort({ updatedAt: -1 }).limit(100);
    res.status(200).json({ success: true, reports });
  } catch (error) {
    next(error);
  }
};

const addReply = async (req, res, next, { asAdmin }) => {
  try {
    const reply = text(req.body?.text);
    if (!reply) return badRequest(res, 'The reply is empty');
    if (reply.length > 5000) return badRequest(res, 'Replies are limited to 5000 characters');
    if (!mongoose.isValidObjectId(req.params.id)) return notFound(res);

    const report = await withPeople(
      BugReport.findOneAndUpdate(
        { _id: req.params.id, ...(asAdmin ? {} : { user: req.user._id }) },
        { $push: { replies: { author: req.user._id, fromAdmin: asAdmin, text: reply } } },
        { returnDocument: 'after', runValidators: true }
      )
    );
    if (!report) return notFound(res);

    if (asAdmin) {
      await notify(report.user?._id, 'report_reply', `Reply to "${report.title}": ${reply.slice(0, 200)}`, '/support');
    } else {
      await notifyAdmins('bug_report', `${req.user.fullName} replied to "${report.title}"`, '/admin?tab=reports');
    }
    return res.status(200).json({ success: true, report });
  } catch (error) {
    return next(error);
  }
};
// POST /api/bug-reports/:id/replies
const replyAsUser = (req, res, next) => addReply(req, res, next, { asAdmin: false });
// POST /api/admin/bug-reports/:id/replies
const replyAsAdmin = (req, res, next) => addReply(req, res, next, { asAdmin: true });

// GET /api/admin/bug-reports?status=&severity=&type=
const listReports = async (req, res, next) => {
  try {
    const filter = {};
    if (STATUSES.includes(req.query.status)) filter.status = req.query.status;
    if (SEVERITIES.includes(req.query.severity)) filter.severity = req.query.severity;
    if (TYPES.includes(req.query.type)) filter.type = req.query.type;
    const [reports, counts] = await Promise.all([
      withPeople(BugReport.find(filter)).sort({ createdAt: -1 }).limit(300),
      BugReport.aggregate([{ $group: { _id: '$status', count: { $sum: 1 } } }]),
    ]);
    res.status(200).json({
      success: true,
      reports,
      counts: Object.fromEntries(STATUSES.map((s) => [s, counts.find((c) => c._id === s)?.count || 0])),
    });
  } catch (error) {
    next(error);
  }
};

// PATCH /api/admin/bug-reports/:id   Body: { status?, severity? }
const updateReport = async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return notFound(res);
    const { status, severity } = req.body || {};
    const changes = {};
    if (status !== undefined) {
      if (!STATUSES.includes(status)) return badRequest(res, 'Unknown status');
      changes.status = status;
    }
    if (severity !== undefined) {
      if (!SEVERITIES.includes(severity)) return badRequest(res, 'Unknown severity');
      changes.severity = severity;
    }
    if (Object.keys(changes).length === 0) return badRequest(res, 'Nothing to change');

    const before = await BugReport.findById(req.params.id).select('status');
    if (!before) return notFound(res);
    const report = await withPeople(
      BugReport.findByIdAndUpdate(req.params.id, { $set: changes }, { returnDocument: 'after' })
    );
    if (status && status !== before.status) {
      await notify(report.user?._id, 'report_reply', `Your report "${report.title}" is now ${STATUS_TEXT[status]}.`, '/support');
    }
    await logAction({
      actionType: 'bug_report_updated',
      user: req.user._id,
      ipAddress: req.ip,
      details: { reportId: report._id, ...changes },
    });
    return res.status(200).json({ success: true, report });
  } catch (error) {
    return next(error);
  }
};

module.exports = { createReport, getMyReports, replyAsUser, replyAsAdmin, listReports, updateReport };
