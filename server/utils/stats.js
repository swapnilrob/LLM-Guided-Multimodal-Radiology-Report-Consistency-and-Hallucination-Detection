/**
 * Wilson score interval for a proportion (successes out of n).
 * The same interval the P2 report uses for its metrics, so the per-claim
 * confidence intervals (F09) and the evaluation tables are consistent.
 *
 * @param {number} successes
 * @param {number} n
 * @param {number} [z=1.96]  1.96 → 95% interval
 * @returns {{ low: number, high: number } | null}  null when n is 0
 */
const wilsonInterval = (successes, n, z = 1.96) => {
  if (!Number.isFinite(n) || n <= 0) return null;
  const k = Math.min(Math.max(successes, 0), n);
  const p = k / n;
  const z2 = z * z;
  const denominator = 1 + z2 / n;
  const centre = (p + z2 / (2 * n)) / denominator;
  const margin = (z * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n))) / denominator;
  const round = (x) => Math.round(Math.min(Math.max(x, 0), 1) * 1000) / 1000;
  return { low: round(centre - margin), high: round(centre + margin) };
};

module.exports = { wilsonInterval };
