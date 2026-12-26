const nodemailer = require('nodemailer');

// Email sending (F16, F20, F23, F28, F33). Everything works without it: when no
// mail account is configured in .env, emails are skipped and nothing fails.
//
//   EMAIL_USER / EMAIL_PASS              a Gmail address and its app password, or
//   SMTP_HOST / SMTP_PORT / EMAIL_USER / EMAIL_PASS   any other mail server

const isEmailConfigured = () =>
  !!(process.env.SMTP_HOST || (process.env.EMAIL_USER && process.env.EMAIL_PASS));

let transport = null;
const getTransport = () => {
  if (transport) return transport;
  const auth =
    process.env.EMAIL_USER && process.env.EMAIL_PASS
      ? { user: process.env.EMAIL_USER, pass: process.env.EMAIL_PASS }
      : undefined;
  if (process.env.SMTP_HOST) {
    const port = Number(process.env.SMTP_PORT) || 587;
    transport = nodemailer.createTransport({ host: process.env.SMTP_HOST, port, secure: port === 465, auth });
  } else {
    transport = nodemailer.createTransport({ service: 'gmail', auth });
  }
  return transport;
};

const escapeHtml = (value) =>
  String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

const clientUrl = (path = '') => `${process.env.CLIENT_URL || 'http://localhost:3000'}${path}`;

/**
 * Sends one email. Never throws.
 * @param {{ to: string, subject: string, message: string, link?: string|null, linkText?: string }} mail
 *        link is a path inside the app, e.g. /batch/123
 * @returns {Promise<boolean>} true when the mail server accepted it
 */
const sendEmail = async ({ to, subject, message, link = null, linkText = 'Open in the app' }) => {
  if (!to || !isEmailConfigured()) return false;
  const url = link ? clientUrl(link) : null;
  try {
    await getTransport().sendMail({
      from: process.env.EMAIL_FROM || process.env.EMAIL_USER,
      to,
      subject: String(subject).replace(/[\r\n]+/g, ' '),
      text: `${message}${url ? `\n\n${linkText}: ${url}` : ''}\n\nRadiology Report Checker`,
      html: `<div style="font-family:Arial,sans-serif;font-size:14px;color:#212121;max-width:560px">
<p style="white-space:pre-wrap">${escapeHtml(message)}</p>
${url ? `<p><a href="${escapeHtml(url)}" style="color:#00695C;font-weight:bold">${escapeHtml(linkText)}</a></p>` : ''}
<p style="font-size:12px;color:#616161">Radiology Report Checker</p></div>`,
    });
    return true;
  } catch (error) {
    console.error('Failed to send email:', error.message);
    return false;
  }
};

module.exports = { sendEmail, isEmailConfigured, clientUrl };
