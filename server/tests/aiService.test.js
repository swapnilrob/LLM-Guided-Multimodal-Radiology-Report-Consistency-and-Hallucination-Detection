const {
  callAIService,
  backoffDelay,
  RateLimitExhaustedError,
  AIServiceError,
} = require('../services/aiService');

const jsonResponse = (status, body, headers = {}) => ({
  ok: status >= 200 && status < 300,
  status,
  headers: { get: (name) => headers[name.toLowerCase()] ?? null },
  json: async () => body,
});

describe('callAIService retries (L8, L9)', () => {
  const originalFetch = global.fetch;
  afterEach(() => {
    global.fetch = originalFetch;
    delete process.env.AI_MAX_RETRIES;
  });

  test('retries on HTTP 429 and then succeeds', async () => {
    global.fetch = jest
      .fn()
      .mockResolvedValueOnce(jsonResponse(429, { detail: 'rate limit' }, { 'retry-after': '0' }))
      .mockResolvedValueOnce(jsonResponse(200, { ok: true }));
    await expect(callAIService('/claims/extract', {})).resolves.toEqual({ ok: true });
    expect(global.fetch).toHaveBeenCalledTimes(2);
    expect(global.fetch.mock.calls[0][0]).toBe('http://ai.test/claims/extract');
  });

  test('gives up with RateLimitExhaustedError after AI_MAX_RETRIES', async () => {
    process.env.AI_MAX_RETRIES = '2';
    global.fetch = jest.fn().mockResolvedValue(jsonResponse(429, { detail: 'rate limit' }));
    await expect(callAIService('/x', {})).rejects.toBeInstanceOf(RateLimitExhaustedError);
    expect(global.fetch).toHaveBeenCalledTimes(3); // first try + 2 retries
  });

  test('never retries other 4xx errors', async () => {
    global.fetch = jest.fn().mockResolvedValue(jsonResponse(422, { detail: [{ msg: 'bad' }] }));
    const error = await callAIService('/x', {}).catch((e) => e);
    expect(error).toBeInstanceOf(AIServiceError);
    expect(error.status).toBe(422);
    expect(global.fetch).toHaveBeenCalledTimes(1);
  });

  test('retries 502 a limited number of times', async () => {
    global.fetch = jest
      .fn()
      .mockResolvedValueOnce(jsonResponse(502, { detail: 'bad json' }))
      .mockResolvedValueOnce(jsonResponse(200, { done: 1 }));
    await expect(callAIService('/x', {})).resolves.toEqual({ done: 1 });
  });

  test('reports an unreachable service clearly', async () => {
    global.fetch = jest.fn().mockRejectedValue(new Error('ECONNREFUSED'));
    await expect(callAIService('/x', {})).rejects.toThrow(/not reachable/);
    expect(global.fetch).toHaveBeenCalledTimes(3); // 1 + AI_SERVER_ERROR_RETRIES (2)
  });

  test('backoff grows exponentially and honours Retry-After', () => {
    const settings = { baseDelayMs: 1000, maxDelayMs: 60000 };
    const first = backoffDelay(1, null, settings);
    const third = backoffDelay(3, null, settings);
    expect(first).toBeGreaterThanOrEqual(1000);
    expect(first).toBeLessThan(2000);
    expect(third).toBeGreaterThanOrEqual(4000);
    expect(backoffDelay(1, '30', settings)).toBeGreaterThanOrEqual(30000);
    expect(backoffDelay(10, null, settings)).toBeLessThanOrEqual(61000);
  });
});
