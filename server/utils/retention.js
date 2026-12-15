// F19 — helpers for the auto-deletion schedule.

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * The retention period that applies to a user: the shorter of their own
 * setting and the admin's system-wide policy. null = keep forever.
 */
const effectiveRetentionDays = (userDays, systemDays) => {
  const values = [userDays, systemDays].filter((d) => Number.isFinite(d) && d > 0);
  if (values.length === 0) return null;
  return Math.min(...values);
};

/** Date when something created at `createdAt` expires, or null. */
const expiryDate = (createdAt, days) => {
  if (!Number.isFinite(days) || days <= 0) return null;
  const start = createdAt ? new Date(createdAt).getTime() : Date.now();
  return new Date(start + days * DAY_MS);
};

module.exports = { DAY_MS, effectiveRetentionDays, expiryDate };
