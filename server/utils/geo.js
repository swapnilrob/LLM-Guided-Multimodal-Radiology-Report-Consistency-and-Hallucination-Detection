const net = require('net');
const geoip = require('geoip-country');

const names = new Intl.DisplayNames(['en'], { type: 'region' });

const isPrivate = (ip) =>
  /^(10\.|127\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip) ||
  ip === '::1' ||
  /^f[cd]/i.test(ip) ||
  /^fe80/i.test(ip);

/**
 * F20 — country of an IP address, looked up in a local file (no request leaves
 * the server). @returns {{ country: string|null, label: string }}
 */
const locateIp = (rawIp) => {
  const ip = String(rawIp || '').replace(/^::ffff:/, '');
  if (!net.isIP(ip)) return { country: null, label: 'Unknown location' };
  if (isPrivate(ip)) return { country: null, label: 'Local network' };
  const country = geoip.lookup(ip)?.country || null;
  return { country, label: country ? names.of(country) : 'Unknown location' };
};

module.exports = { locateIp };
