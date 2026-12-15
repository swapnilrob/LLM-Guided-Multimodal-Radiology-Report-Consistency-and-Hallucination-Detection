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
    accountStatus: user.accountStatus,
    storageQuotaUsed: user.storageQuotaUsed || 0,
    storageQuotaLimit: user.storageQuotaLimit,
    retentionDays: user.retentionDays ?? null,
    lastLogin: user.lastLogin || null,
    createdAt: user.createdAt,
  };
};

module.exports = { publicUser };
