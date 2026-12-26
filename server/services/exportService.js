// F12 — everything recorded about one analysis, for the JSON and PDF exports.
const Annotation = require('../models/Annotation');
const AuditLog = require('../models/AuditLog');
const Comment = require('../models/Comment');
const Feedback = require('../models/Feedback');
const User = require('../models/User');
const { serializeAnalysis } = require('../utils/serializeAnalysis');

const person = (user) => (user ? { name: user.fullName, email: user.email } : null);

const buildAnalysisExport = async (analysis) => {
  const id = analysis._id;
  const [annotations, comments, feedback, trail] = await Promise.all([
    Annotation.find({ analysis: id }).populate('clinician', 'fullName email').sort({ createdAt: 1 }).lean(),
    Comment.find({ analysis: id }).populate('author', 'fullName email').sort({ createdAt: 1 }).lean(),
    Feedback.find({ analysis: id }).populate('user', 'fullName email').sort({ createdAt: 1 }).lean(),
    AuditLog.find({ 'details.analysisId': { $in: [id, String(id)] } })
      .populate({ path: 'user', select: 'fullName email', model: User })
      .sort({ createdAt: 1 })
      .lean(),
  ]);

  const { user, ...data } = serializeAnalysis(analysis);
  delete data.imageUrl; // the link may be private and may expire
  return {
    exportedAt: new Date().toISOString(),
    analysis: { ...data, owner: person(user) },
    annotations: annotations.map((a) => ({
      claimId: a.claimId, status: a.status, note: a.note, by: person(a.clinician), at: a.updatedAt,
    })),
    comments: comments.map((c) => ({
      id: c._id, replyTo: c.parentComment, claimId: c.claimId, violationId: c.violationId, region: c.region,
      text: c.text, by: person(c.author), at: c.createdAt,
    })),
    verdictFeedback: feedback.map((f) => ({
      claimId: f.claimId, verdict: f.verdict, correction: f.correctionText, by: person(f.user), at: f.updatedAt,
    })),
    auditTrail: trail.map((t) => ({ action: t.actionType, by: person(t.user), at: t.createdAt, details: t.details })),
  };
};

module.exports = { buildAnalysisExport };
