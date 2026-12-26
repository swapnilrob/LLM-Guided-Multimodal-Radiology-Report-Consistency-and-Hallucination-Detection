const Announcement = require('../models/Announcement');

// GET /api/announcements/active — announcements the current user should see now
// (display date reached, not expired, and aimed at everyone or at the user's role)
const getActiveAnnouncements = async (req, res, next) => {
  try {
    const now = new Date();
    const announcements = await Announcement.find({
      scheduledDisplayDate: { $lte: now },
      expiryDate: { $gt: now },
      $or: [
        { targetRoles: { $size: 0 } },
        { targetRoles: req.user.role },
      ],
    })
      .select('title body scheduledDisplayDate expiryDate createdAt')
      .sort({ scheduledDisplayDate: -1 })
      .limit(5);

    res.status(200).json({ success: true, announcements });
  } catch (error) {
    next(error);
  }
};

module.exports = { getActiveAnnouncements };
