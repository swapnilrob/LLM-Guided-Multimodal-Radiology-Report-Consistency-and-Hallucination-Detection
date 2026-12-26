const { wilsonInterval } = require('../utils/stats');
const { normalizeVerdict, normalizeRiskScore } = require('../utils/verdicts');

describe('wilsonInterval', () => {
  test('matches the P2 report intervals', () => {
    expect(wilsonInterval(61, 74)).toEqual({ low: 0.722, high: 0.894 });
    expect(wilsonInterval(61, 100)).toEqual({ low: 0.512, high: 0.7 });
  });

  test('handles 0 and n successes and empty samples', () => {
    expect(wilsonInterval(0, 5).low).toBe(0);
    expect(wilsonInterval(5, 5).high).toBe(1);
    expect(wilsonInterval(0, 0)).toBeNull();
  });
});

describe('normalizeVerdict (L7)', () => {
  test.each([
    ['supported', 'supported'],
    ['Supported', 'supported'],
    ['VERIFIED', 'supported'],
    ['hallucinated', 'hallucinated'],
    ['Contradicted', 'hallucinated'],
    ['not_supported', 'hallucinated'],
    ['Uncertain', 'uncertain'],
    ['??', 'uncertain'],
    [null, 'uncertain'],
  ])('%s → %s', (input, expected) => {
    expect(normalizeVerdict(input)).toBe(expected);
  });

  test('risk scores are clamped integers or null', () => {
    expect(normalizeRiskScore('85.6')).toBe(86);
    expect(normalizeRiskScore(140)).toBe(100);
    expect(normalizeRiskScore(-3)).toBe(0);
    expect(normalizeRiskScore('abc')).toBeNull();
    expect(normalizeRiskScore(null)).toBeNull();
  });
});
