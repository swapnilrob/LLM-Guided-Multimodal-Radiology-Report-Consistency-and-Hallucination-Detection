const mongoose = require('mongoose');
const Comment = require('../models/Comment');
const Share = require('../models/Share');
const Team = require('../models/Team');
const User = require('../models/User');
const { requireAnalysisAccess } = require('../utils/accessControl');
const { notify, notifyMany } = require('../utils/notify');
const { getIO, analysisRoom } = require('../utils/realtime');

// F43 — people who can open this analysis, so they can be @mentioned
const participantIds = async (analysis) => {
  const ids = new Set([String(analysis.user)]);
  if (analysis.team) {
    const team = await Team.findById(analysis.team._id || analysis.team).select('members').lean();
    team?.members.forEach((m) => ids.add(String(m.user)));
  }
  const shares = await Share.find({
    analysis: analysis._id,
    revoked: false,
    sharedWith: { $ne: null },
    expiresAt: { $gt: new Date() },
  })
    .select('sharedWith')
    .lean();
  shares.forEach((s) => ids.add(String(s.sharedWith)));
  return ids;
};

// F43 — an area of the X-ray in percent, or null if it is not usable
const parseRegion = (region) => {
  if (!region || typeof region !== 'object') return null;
  const [x, y, width, height] = ['x', 'y', 'width', 'height'].map((key) => Number(region[key]));
  const valid =
    [x, y, width, height].every(Number.isFinite) &&
    x >= 0 && y >= 0 && width > 0 && height > 0 && x + width <= 100.01 && y + height <= 100.01;
  return valid ? { x, y, width, height } : null;
};

// A user who opened a public "view & comment" link sends its token so the
// server can check that link (C5 / H9).
const getShareToken = (req) => req.headers['x-share-token'] || (req.body || {}).shareToken || null;

const MAX_COMMENT_LENGTH = 5000;

// POST /api/comments
const createComment = async (req, res, next) => {
  try {
    const { analysisId, claimId, violationId, region, text, parentComment, mentions } = req.body || {};

    if (!analysisId || !text || String(text).trim().length === 0) {
      return res.status(400).json({ success: false, message: 'analysisId and text are required' });
    }
    if (String(text).length > MAX_COMMENT_LENGTH) {
      return res.status(400).json({ success: false, message: `Comments are limited to ${MAX_COMMENT_LENGTH} characters` });
    }

    // C5 — owner, team member, or a share with 'comment' access
    const access = await requireAnalysisAccess(req, res, analysisId, {
      write: true,
      shareToken: getShareToken(req),
    });
    if (!access) return;
    const { analysis } = access;

    if (claimId && !analysis.claims.id(claimId)) {
      return res.status(400).json({ success: false, message: 'Claim not found in this analysis' });
    }

    if (violationId && !analysis.consistencyViolations.id(violationId)) {
      return res.status(400).json({ success: false, message: 'Consistency violation not found in this analysis' });
    }
    if (region && !parseRegion(region)) {
      return res.status(400).json({ success: false, message: 'Invalid image area' });
    }

    if (parentComment) {
      const parent = mongoose.isValidObjectId(parentComment)
        ? await Comment.findOne({ _id: parentComment, analysis: analysis._id }).select('_id')
        : null;
      if (!parent) {
        return res.status(400).json({ success: false, message: 'Parent comment not found' });
      }
    }

    // Only people who can open the analysis can be mentioned
    const allowed = Array.isArray(mentions) && mentions.length > 0 ? await participantIds(analysis) : new Set();
    const mentioned = [...new Set((mentions || []).map(String))].filter((id) => allowed.has(id)).slice(0, 20);

    const comment = await Comment.create({
      analysis: analysis._id,
      claimId: claimId || null,
      violationId: violationId || null,
      region: parseRegion(region),
      author: req.user._id,
      text: String(text).trim(),
      parentComment: parentComment || null,
      mentions: mentioned,
    });

    // Populate author for the response
    const populated = await Comment.findById(comment._id)
      .populate('author', 'fullName email')
      .populate('mentions', 'fullName')
      .populate('parentComment');

    // Push to everyone viewing this analysis (only authorised sockets can join the room)
    const io = getIO();
    if (io) {
      io.to(analysisRoom(analysis._id)).emit('new_comment', populated.toJSON());
    }

    // F43 — tell the people who were mentioned
    const others = mentioned.filter((id) => id !== String(req.user._id));
    await notifyMany(
      others,
      'mention',
      `${req.user.fullName} mentioned you: "${String(text).trim().slice(0, 80)}"`,
      `/results/${analysis._id}`
    );

    // H5 — tell the owner about comments from other people
    if (String(analysis.user) !== String(req.user._id) && !others.includes(String(analysis.user))) {
      await notify(
        analysis.user,
        'new_comment',
        `${req.user.fullName} commented on your analysis: "${String(text).trim().slice(0, 80)}"`,
        `/results/${analysis._id}`
      );
    }

    res.status(201).json({ success: true, comment: populated });
  } catch (error) {
    next(error);
  }
};

// GET /api/comments/:analysisId/participants — who can be @mentioned
const getParticipants = async (req, res, next) => {
  try {
    const access = await requireAnalysisAccess(req, res, req.params.analysisId, {
      shareToken: getShareToken(req),
      select: 'user team',
    });
    if (!access) return;
    const ids = await participantIds(access.analysis);
    const people = await User.find({ _id: { $in: [...ids] }, accountStatus: 'active' })
      .select('fullName')
      .sort({ fullName: 1 })
      .lean();
    res.status(200).json({ success: true, participants: people });
  } catch (error) {
    next(error);
  }
};

// GET /api/comments/:analysisId
const getComments = async (req, res, next) => {
  try {
    const access = await requireAnalysisAccess(req, res, req.params.analysisId, {
      shareToken: getShareToken(req),
      select: 'user team',
    });
    if (!access) return;

    const comments = await Comment.find({ analysis: access.analysis._id })
      .populate('author', 'fullName email')
      .populate('mentions', 'fullName email')
      .sort({ createdAt: 1 });

    res.status(200).json({ success: true, comments });
  } catch (error) {
    next(error);
  }
};

// DELETE /api/comments/:commentId — the author or the analysis owner
const deleteComment = async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.commentId)) {
      return res.status(404).json({ success: false, message: 'Comment not found' });
    }
    const comment = await Comment.findById(req.params.commentId).populate('analysis', 'user');
    if (!comment) {
      return res.status(404).json({ success: false, message: 'Comment not found' });
    }

    const isAuthor = String(comment.author) === String(req.user._id);
    const isAnalysisOwner = comment.analysis && String(comment.analysis.user) === String(req.user._id);
    if (!isAuthor && !isAnalysisOwner) {
      return res.status(403).json({ success: false, message: 'You can only delete your own comments' });
    }

    const analysisId = comment.analysis?._id || comment.analysis;
    await Comment.findByIdAndDelete(comment._id);

    // Also delete replies to this comment
    const replies = await Comment.find({ parentComment: comment._id }).select('_id');
    await Comment.deleteMany({ parentComment: comment._id });

    const io = getIO();
    if (io && analysisId) {
      io.to(analysisRoom(analysisId)).emit('delete_comment', { commentId: String(comment._id) });
      replies.forEach((r) =>
        io.to(analysisRoom(analysisId)).emit('delete_comment', { commentId: String(r._id) })
      );
    }

    res.status(200).json({ success: true, message: 'Comment deleted' });
  } catch (error) {
    next(error);
  }
};

module.exports = { createComment, getParticipants, getComments, deleteComment };
