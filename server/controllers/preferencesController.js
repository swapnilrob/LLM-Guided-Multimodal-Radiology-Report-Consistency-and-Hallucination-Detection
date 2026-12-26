const User = require('../models/User');
const { publicUser } = require('../utils/publicUser');
const { isEmailConfigured } = require('../utils/mailer');
const notificationPrefs = require('../utils/notificationPrefs');

// GET /api/auth/preferences — F28 notification settings
const getPreferences = (req, res) => {
  const saved = notificationPrefs.getPreferences(req.user);
  res.status(200).json({
    success: true,
    emailAvailable: isEmailConfigured(),
    events: Object.entries(notificationPrefs.NOTIFICATION_EVENTS)
      .filter(([type]) => req.user.role === 'admin' || !['bug_report', 'security_alert'].includes(type))
      .map(([type, { label }]) => ({ type, label, ...saved[type] })),
  });
};

// PATCH /api/auth/preferences
// Body (all optional): {
//   notifications: { [event]: { inApp?, email? } },
//   display: { theme?, fontSize?, highContrast? },
//   onboardingCompleted: boolean
// }
const updatePreferences = async (req, res, next) => {
  try {
    const { notifications, display, onboardingCompleted } = req.body || {};
    const changes = {};

    if (notifications && typeof notifications === 'object') {
      const merged = { ...(req.user.notificationPrefs || {}) };
      for (const type of Object.keys(notificationPrefs.NOTIFICATION_EVENTS)) {
        const value = notifications[type];
        if (!value || typeof value !== 'object') continue;
        merged[type] = { ...merged[type] };
        if (typeof value.inApp === 'boolean') merged[type].inApp = value.inApp;
        if (typeof value.email === 'boolean') merged[type].email = value.email;
      }
      changes.notificationPrefs = merged;
    }
    if (display && typeof display === 'object') {
      if (['light', 'dark'].includes(display.theme)) changes['displayPrefs.theme'] = display.theme;
      if (['small', 'medium', 'large'].includes(display.fontSize)) changes['displayPrefs.fontSize'] = display.fontSize;
      if (typeof display.highContrast === 'boolean') changes['displayPrefs.highContrast'] = display.highContrast;
    }
    if (typeof onboardingCompleted === 'boolean') changes.onboardingCompleted = onboardingCompleted;

    if (Object.keys(changes).length === 0) {
      return res.status(400).json({ success: false, message: 'Nothing to change' });
    }
    const user = await User.findByIdAndUpdate(
      req.user._id,
      { $set: changes },
      { returnDocument: 'after', runValidators: true }
    );
    return res.status(200).json({ success: true, user: publicUser(user) });
  } catch (error) {
    return next(error);
  }
};

module.exports = { getPreferences, updatePreferences };
