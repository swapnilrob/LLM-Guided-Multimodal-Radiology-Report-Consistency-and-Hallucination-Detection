// Client for the FastAPI AI service.
//
// Retries (Code Fix Guide 1.2, L8, L9):
//   - HTTP 429 from the AI service (the provider's rate limit) is retried up to
//     AI_MAX_RETRIES times with exponential backoff + jitter. A Retry-After
//     header is honoured.
//   - 502 / 503 / 504 and network errors are retried a few times too.
//   - Any other 4xx is a bad request and is never retried.
// All numbers come from env variables, so an evaluation run can raise them in
// .env without a code change.

const readNumber = (name, fallback) => {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value >= 0 ? value : fallback;
};

const getSettings = () => ({
  url: process.env.AI_SERVICE_URL || 'http://localhost:8000',
  maxRetries: readNumber('AI_MAX_RETRIES', 5),
  baseDelayMs: readNumber('AI_RETRY_DELAY_MS', 2000),
  maxDelayMs: readNumber('AI_RETRY_MAX_DELAY_MS', 60000),
  serverErrorRetries: readNumber('AI_SERVER_ERROR_RETRIES', 2),
  timeoutMs: readNumber('AI_REQUEST_TIMEOUT_MS', 300000),
});

const RETRYABLE_SERVER_STATUSES = new Set([502, 503, 504]);

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

class RateLimitExhaustedError extends Error {
  constructor(endpoint, retries) {
    super(`Rate limit: all ${retries} retries exhausted for ${endpoint}`);
    this.name = 'RateLimitExhaustedError';
    this.endpoint = endpoint;
  }
}

class AIServiceError extends Error {
  constructor(endpoint, status, detail) {
    super(`AI service error (${status}) at ${endpoint}: ${detail || 'Unknown error'}`);
    this.name = 'AIServiceError';
    this.endpoint = endpoint;
    this.status = status;
  }
}

// Delay before retry number `attempt` (1-based): base × 2^(attempt-1), capped,
// plus random jitter of up to 1 s (never more than the delay itself), so
// parallel requests do not all retry at the same moment.
// A Retry-After value (seconds) wins if it is longer.
const backoffDelay = (attempt, retryAfterHeader, settings = getSettings()) => {
  const exponential = Math.min(settings.baseDelayMs * 2 ** (attempt - 1), settings.maxDelayMs);
  const jitter = Math.floor(Math.random() * Math.min(1000, exponential));
  const retryAfterSeconds = Number(retryAfterHeader);
  const retryAfterMs = Number.isFinite(retryAfterSeconds) && retryAfterSeconds > 0
    ? Math.min(retryAfterSeconds * 1000, settings.maxDelayMs)
    : 0;
  return Math.max(exponential + jitter, retryAfterMs);
};

const readDetail = async (response) => {
  const body = await response.json().catch(() => ({}));
  const detail = body && body.detail;
  if (typeof detail === 'string') return detail;
  if (detail) return JSON.stringify(detail);
  return '';
};

// apiKey: OpenRouter key set in the admin panel (F34), or null for the one in
// ai-service/.env. It travels in a header, so it never shows up in a request body.
const callAIService = async (endpoint, body, { apiKey = null } = {}) => {
  const settings = getSettings();
  let rateLimitRetries = 0;
  let serverRetries = 0;

  // eslint-disable-next-line no-constant-condition
  while (true) {
    let response;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), settings.timeoutMs);
    try {
      response = await fetch(`${settings.url}${endpoint}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(apiKey ? { 'X-Provider-Key': apiKey } : {}) },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
    } catch (networkError) {
      clearTimeout(timer);
      if (serverRetries < settings.serverErrorRetries) {
        serverRetries += 1;
        const delay = backoffDelay(serverRetries, null, settings);
        console.log(`[AI] ${endpoint} unreachable (${networkError.message}) — retry ${serverRetries}/${settings.serverErrorRetries} in ${Math.round(delay / 1000)}s`);
        await sleep(delay);
        continue;
      }
      const reason = networkError.name === 'AbortError'
        ? `timed out after ${Math.round(settings.timeoutMs / 1000)}s`
        : networkError.message;
      throw new AIServiceError(endpoint, 'network', `AI service not reachable at ${settings.url} (${reason})`);
    }
    clearTimeout(timer);

    if (response.ok) {
      return response.json();
    }

    if (response.status === 429) {
      const retryAfter = response.headers.get('retry-after');
      await readDetail(response);
      if (rateLimitRetries >= settings.maxRetries) {
        throw new RateLimitExhaustedError(endpoint, settings.maxRetries);
      }
      rateLimitRetries += 1;
      const delay = backoffDelay(rateLimitRetries, retryAfter, settings);
      console.log(`[AI] ${endpoint} rate-limited (429) — retry ${rateLimitRetries}/${settings.maxRetries} in ${Math.round(delay / 1000)}s`);
      await sleep(delay);
      continue;
    }

    const detail = await readDetail(response);

    if (RETRYABLE_SERVER_STATUSES.has(response.status) && serverRetries < settings.serverErrorRetries) {
      serverRetries += 1;
      const delay = backoffDelay(serverRetries, null, settings);
      console.log(`[AI] ${endpoint} returned ${response.status} — retry ${serverRetries}/${settings.serverErrorRetries} in ${Math.round(delay / 1000)}s`);
      await sleep(delay);
      continue;
    }

    throw new AIServiceError(endpoint, response.status, detail);
  }
};

// `options` = { model, temperature } from the admin Model Config (H4).
// null/undefined values are left out, so the AI service uses its own defaults.
const withOptions = (body, options = {}) => {
  const out = { ...body };
  if (options && options.model) out.model = options.model;
  if (options && typeof options.temperature === 'number') out.temperature = options.temperature;
  return out;
};

const extractClaims = async (reportText, options) =>
  callAIService('/claims/extract', withOptions({ report_text: reportText }, options), options);

const detectHallucinations = async (imageUrl, claims, options) =>
  callAIService('/hallucination/detect', withOptions({ image_url: imageUrl, claims }, options), options);

// F04 — is each finding where the report says it is?
const checkLocations = async (imageUrl, claims, options) =>
  callAIService('/hallucination/locations', withOptions({ image_url: imageUrl, claims }, options), options);

// F09 — self-consistency sampling. Temperature is fixed by the caller (0.7),
// the admin temperature override is not applied here on purpose.
const resampleVerdicts = async (imageUrl, claims, { samples, temperature = 0.7, model, apiKey } = {}) => {
  const body = { image_url: imageUrl, claims, samples, temperature };
  if (model) body.model = model;
  return callAIService('/hallucination/resample', body, { apiKey });
};

const checkConsistency = async (reportText, options) =>
  callAIService('/consistency/check', withOptions({ report_text: reportText }, options), options);

// Code Fix Guide 6.1 / 6.2 — compare claims two at a time, with optional voting
const checkPairwiseConsistency = async (claims, settings = {}, options) =>
  callAIService(
    '/consistency/pairwise',
    withOptions(
      {
        claims: (claims || []).map((c) => ({
          text: c.text || '',
          anatomical_region: c.anatomical_region || c.anatomicalRegion || null,
        })),
        passes: settings.passes || 1,
        min_votes: settings.minVotes || 1,
        same_region_only: !!settings.sameRegionOnly,
        max_pairs: settings.maxPairs || 45,
      },
      options
    ),
    options
  );

const correctReport = async (reportText, flaggedClaims, violations, options) => {
  const safeViolations = (violations || []).map((v) => ({
    findings_sentence: v.findings_sentence || v.findingsSentence || '',
    impression_sentence: v.impression_sentence || v.impressionSentence || '',
    explanation: v.explanation || '',
  }));

  const safeClaims = (flaggedClaims || []).map((c) => ({
    text: c.text || '',
    verdict: c.verdict || '',
    explanation: c.explanation || '',
  }));

  return callAIService(
    '/correction/correct',
    withOptions(
      {
        original_report: reportText,
        flagged_claims: safeClaims,
        consistency_violations: safeViolations,
      },
      options
    ),
    options
  );
};

// Model name the AI service uses by default (recorded with each analysis so
// evaluation results say which model produced them). Never throws.
const getDefaultModel = async () => {
  try {
    const { url } = getSettings();
    const response = await fetch(`${url}/health`);
    if (!response.ok) return null;
    const data = await response.json();
    return data.model || null;
  } catch {
    return null;
  }
};

module.exports = {
  callAIService,
  backoffDelay,
  extractClaims,
  detectHallucinations,
  checkLocations,
  resampleVerdicts,
  checkConsistency,
  checkPairwiseConsistency,
  correctReport,
  getDefaultModel,
  RateLimitExhaustedError,
  AIServiceError,
};
