const mongoose = require('mongoose');
const Analysis = require('../models/Analysis');
const Share = require('../models/Share');
const Team = require('../models/Team');

/**
 * C5 — one place that decides who may see or write to an analysis.
 *
 * Access is granted to:
 *   - the owner                      → read + write
 *   - a member of the analysis' team → read + write
 *   - an active share for this user  → read; write only if accessLevel is 'comment'
 *     (a share made for one person, or a public link whose token is given)
 *
 * "write" means posting comments, verdict feedback and annotations.
 *
 * @param {object} user        req.user (may be undefined for anonymous requests)
 * @param {string|object} analysisOrId  an Analysis document or its id
 * @param {object} [options]
 * @param {boolean} [options.write=false]  require write access
 * @param {string}  [options.shareToken]   token of a share link the user opened
 * @param {string|object} [options.select] fields to load when an id is passed
 * @returns {Promise<{ analysis, role, canWrite, accessLevel } | null>}
 *          null when the analysis does not exist or the user may not access it
 *          as requested.
 */
const canAccessAnalysis = async (user, analysisOrId, options = {}) => {
  const { write = false, shareToken = null, select = null } = options;
  if (!user || !analysisOrId) return null;

  let analysis = analysisOrId;
  if (!(analysisOrId instanceof mongoose.Document)) {
    if (!mongoose.isValidObjectId(analysisOrId)) return null;
    const query = Analysis.findById(analysisOrId);
    if (select) query.select(select);
    analysis = await query;
  }
  if (!analysis) return null;

  const userId = String(user._id);
  const ownerId = String(analysis.user?._id || analysis.user);

  // 1. Owner
  if (ownerId === userId) {
    return { analysis, role: 'owner', canWrite: true, accessLevel: 'owner' };
  }

  // 2. Team member
  if (analysis.team) {
    const teamId = analysis.team._id || analysis.team;
    const isMember = await Team.exists({ _id: teamId, 'members.user': user._id });
    if (isMember) {
      return { analysis, role: 'team', canWrite: true, accessLevel: 'team' };
    }
  }

  // 3. Active share — either addressed to this user, or the public link they opened
  const now = new Date();
  const shareFilters = [{ sharedWith: user._id }];
  if (shareToken && typeof shareToken === 'string') {
    shareFilters.push({
      token: shareToken,
      $or: [{ sharedWith: null }, { sharedWith: user._id }],
    });
  }
  const shares = await Share.find({
    analysis: analysis._id,
    revoked: false,
    expiresAt: { $gt: now },
    $or: shareFilters,
  }).select('accessLevel');

  if (shares.length > 0) {
    const canComment = shares.some((s) => s.accessLevel === 'comment');
    if (write && !canComment) return null;
    return {
      analysis,
      role: 'shared',
      canWrite: canComment,
      accessLevel: canComment ? 'comment' : 'view',
    };
  }

  return null;
};

/**
 * Express helper: runs canAccessAnalysis and sends the right error response.
 * Returns the access object, or null after it has already responded.
 * 404 is used when the user cannot see the analysis at all (so its existence
 * is not revealed); 403 when they can see it but not write to it.
 */
const requireAnalysisAccess = async (req, res, analysisId, options = {}) => {
  const access = await canAccessAnalysis(req.user, analysisId, options);
  if (access) return access;

  if (options.write) {
    const readAccess = await canAccessAnalysis(req.user, analysisId, { ...options, write: false });
    if (readAccess) {
      res.status(403).json({
        success: false,
        message: 'You have view-only access to this analysis',
      });
      return null;
    }
  }

  res.status(404).json({ success: false, message: 'Analysis not found' });
  return null;
};

module.exports = { canAccessAnalysis, requireAnalysisAccess };
