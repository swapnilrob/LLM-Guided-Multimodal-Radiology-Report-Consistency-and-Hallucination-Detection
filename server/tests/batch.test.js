jest.mock('../services/pipelineService', () => ({ runPipeline: jest.fn() }));
jest.mock('../utils/notify', () => ({ notify: jest.fn().mockResolvedValue(null), notifyMany: jest.fn() }));

const Analysis = require('../models/Analysis');
const Batch = require('../models/Batch');
const { runPipeline } = require('../services/pipelineService');
const { notify } = require('../utils/notify');
const { runBatch } = require('../services/batchService');
const { rankAnalyses, summarize, parseReports } = require('../controllers/batchController');
const { objectId } = require('./helpers');

describe('batch helpers (F11)', () => {
  test('ranking: lowest reliability first, then running, then failed', () => {
    const items = [
      { _id: 1, status: 'complete', reliabilityScore: 90, batchPosition: 1 },
      { _id: 2, status: 'failed', reliabilityScore: null, batchPosition: 2 },
      { _id: 3, status: 'complete', reliabilityScore: 40, batchPosition: 3 },
      { _id: 4, status: 'checking_consistency', reliabilityScore: null, batchPosition: 4 },
    ];
    expect(rankAnalyses(items).map((i) => i._id)).toEqual([3, 1, 4, 2]);
  });

  test('summarize counts statuses', () => {
    expect(summarize([{ status: 'complete' }, { status: 'failed' }, { status: 'processing' }])).toEqual({
      total: 3, complete: 1, failed: 1, pending: 1,
    });
  });

  test('parseReports accepts a JSON array only', () => {
    expect(parseReports('["a","b"]')).toEqual(['a', 'b']);
    expect(parseReports(['a'])).toEqual(['a']);
    expect(parseReports('{"a":1}')).toBeNull();
    expect(parseReports('not json')).toBeNull();
  });
});

describe('runBatch processes the queue in order', () => {
  test('runs each pending analysis once, then notifies', async () => {
    const ids = [objectId(), objectId(), objectId()];
    const batch = new Batch({ user: objectId(), name: 'Ward A', analyses: ids, totalItems: 3 });
    batch.save = jest.fn().mockResolvedValue(batch);
    jest.spyOn(Batch, 'findById').mockResolvedValue(batch);
    // the second analysis was deleted before its turn
    jest.spyOn(Analysis, 'exists').mockImplementation(async ({ _id }) => (_id === ids[1] ? null : { _id }));
    runPipeline.mockResolvedValueOnce({}).mockRejectedValueOnce(new Error('boom'));

    await expect(runBatch(batch._id)).resolves.toEqual({ complete: 1, failed: 1 });

    expect(runPipeline.mock.calls.map((c) => c[0])).toEqual([ids[0], ids[2]]);
    expect(runPipeline.mock.calls[0][1]).toEqual({ notifyUser: false });
    expect(batch.status).toBe('complete');
    expect(notify).toHaveBeenCalledWith(batch.user, 'batch_complete', expect.stringMatching(/1 of 3 .* 1 failed/), `/batch/${batch._id}`);
  });
});
