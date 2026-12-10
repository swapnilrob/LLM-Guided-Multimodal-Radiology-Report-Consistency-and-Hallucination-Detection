// L7 — the AI service already normalises verdicts; this is a second safety net
// so an unexpected word ("Supported", "verified") can never fail the Mongoose
// enum and with it the whole analysis.

const VERDICTS = ['supported', 'uncertain', 'hallucinated'];

const ALIASES = {
  supported: 'supported',
  support: 'supported',
  verified: 'supported',
  confirmed: 'supported',
  consistent: 'supported',
  uncertain: 'uncertain',
  unsure: 'uncertain',
  unknown: 'uncertain',
  indeterminate: 'uncertain',
  inconclusive: 'uncertain',
  hallucinated: 'hallucinated',
  hallucination: 'hallucinated',
  contradicted: 'hallucinated',
  contradiction: 'hallucinated',
  unsupported: 'hallucinated',
  'not supported': 'hallucinated',
};

const normalizeVerdict = (value) => {
  if (value === null || value === undefined) return 'uncertain';
  const text = String(value)
    .toLowerCase()
    .replace(/[_-]/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[\s."']+|[\s."'!]+$/g, '');
  if (ALIASES[text]) return ALIASES[text];
  if (/hallucinat|contradict|not supported/.test(text)) return 'hallucinated';
  if (/uncertain|indeterminate/.test(text)) return 'uncertain';
  if (/support|verified/.test(text)) return 'supported';
  return 'uncertain';
};

// Risk score as an integer 0–100, or null
const normalizeRiskScore = (value) => {
  if (value === null || value === undefined || value === '') return null;
  const num = Number(value);
  if (!Number.isFinite(num)) return null;
  return Math.min(100, Math.max(0, Math.round(num)));
};

module.exports = { VERDICTS, normalizeVerdict, normalizeRiskScore };
