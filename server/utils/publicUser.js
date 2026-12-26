const { isTwoFactorRequired, needsTwoFactorSetup } = require('./twoFactor');
const { monthlyLimitOf, monthlyUsageOf } = require('../services/quotaService');

// The user fields that are safe to send to the browser.
// Both _id and id are included so older client code using either keeps working.
const publicUser = (user) => {
  if (!user) return null;
  return {
    _id: user._id,
    id: user._id,
    fullName: user.fullName,
    email: user.email,
    role: user.role,
    twoFactorEnabled: !!user.twoFactorEnabled,
    twoFactorMethod: user.twoFactorMethod || 'totp',
    twoFactorRequired: isTwoFactorRequired(user),
    twoFactorSetupRequired: needsTwoFactorSetup(user),
    onboardingCompleted: !!user.onboardingCompleted,
    displayPrefs: {
      theme: user.displayPrefs?.theme || 'light',
      fontSize: user.displayPrefs?.fontSize || 'medium',
      highContrast: !!user.displayPrefs?.highContrast,
    },
    accountStatus: user.accountStatus,
    storageQuotaUsed: user.storageQuotaUsed || 0,
    storageQuotaLimit: user.storageQuotaLimit,
    monthlyAnalyses: { used: monthlyUsageOf(user), limit: monthlyLimitOf(user) },
    retentionDays: user.retentionDays ?? null,
    lastLogin: user.lastLogin || null,
    createdAt: user.createdAt,
  };
};

module.exports = { publicUser };
