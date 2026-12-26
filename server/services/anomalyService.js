// F35 — looks for unusual activity whenever something is written to the audit
// log, and alerts the admins. One alert per subject and rule per hour.
const AuditLog = require('../models/AuditLog');
const User = require('../models/User');
const { notifyAdmins } = require('../utils/notify');

const MINUTE = 60 * 1000;

const RULES = [
  {
    key: 'failed_logins',
    actions: ['login_failed', 'login_2fa_failed'],
    by: 'ipAddress',
    limit: 5,
    windowMs: 15 * MINUTE,
    text: (n, who) => `${n} failed sign-ins in 15 minutes from IP ${who}.`,
  },
  {
    key: 'mass_deletion',
    actions: ['analysis_deleted'],
    by: 'user',
    limit: 20,
    windowMs: 60 * MINUTE,
    text: (n, who) => `${n} analyses deleted within an hour by user ${who}.`,
  },
  {
    key: 'token_reuse',
    actions: ['refresh_token_reuse'],
    by: 'user',
    limit: 1,
    windowMs: 60 * MINUTE,
    text: (n, who) => `An old sign-in token of user ${who} was used again. That session was ended.`,
  },
];

const checkForAnomalies = async ({ actionType, user, ipAddress }) => {
  const rule = RULES.find((r) => r.actions.includes(actionType));
  if (!rule) return false;
  const who = rule.by === 'user' ? user : ipAddress;
  if (!who) return false;

  const count = await AuditLog.countDocuments({
    actionType: { $in: rule.actions },
    [rule.by]: who,
    createdAt: { $gte: new Date(Date.now() - rule.windowMs) },
  });
  if (count < rule.limit) return false;

  const subject = `${rule.key}:${who}`;
  const recent = await AuditLog.exists({
    actionType: 'security_alert',
    'details.subject': subject,
    createdAt: { $gte: new Date(Date.now() - 60 * MINUTE) },
  });
  if (recent) return false;

  const account = rule.by === 'user' ? await User.findById(who).select('email').lean() : null;
  const message = rule.text(count, account?.email || who);
  await AuditLog.create({
    actionType: 'security_alert',
    user: rule.by === 'user' ? user : null,
    ipAddress,
    details: { subject, rule: rule.key, count, message },
  });
  await notifyAdmins('security_alert', message, '/admin?tab=audit');
  return true;
};

module.exports = { checkForAnomalies };
