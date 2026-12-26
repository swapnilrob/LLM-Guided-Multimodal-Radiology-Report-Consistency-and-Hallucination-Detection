jest.mock('../services/cloudinaryService', () => ({
  uploadImage: jest.fn(),
  deleteImage: jest.fn().mockResolvedValue(true),
}));
jest.mock('../utils/notify', () => ({ notify: jest.fn().mockResolvedValue(null), notifyMany: jest.fn() }));

const Analysis = require('../models/Analysis');
const User = require('../models/User');
const Comment = require('../models/Comment');
const Feedback = require('../models/Feedback');
const Annotation = require('../models/Annotation');
const Share = require('../models/Share');
const Notification = require('../models/Notification');
const Batch = require('../models/Batch');
const { deleteImage } = require('../services/cloudinaryService');
const { notify } = require('../utils/notify');
const { effectiveRetentionDays, expiryDate, DAY_MS } = require('../utils/retention');
const { parseDays } = require('../controllers/retentionController');
const {
  deleteAnalysisCompletely,
  purgeExpiredAnalyses,
  recomputeExpiryForUser,
} = require('../services/analysisCleanupService');
const { mockQuery, objectId } = require('./helpers');

describe('retention rules (F19)', () => {
  test('the shorter of user and system retention applies', () => {
    expect(effectiveRetentionDays(30, 90)).toBe(30);
    expect(effectiveRetentionDays(null, 7)).toBe(7);
    expect(effectiveRetentionDays(90, null)).toBe(90);
    expect(effectiveRetentionDays(null, null)).toBeNull();
  });

  test('expiryDate', () => {
    const start = new Date('2026-01-01T00:00:00Z');
    expect(expiryDate(start, 7).getTime()).toBe(start.getTime() + 7 * DAY_MS);
    expect(expiryDate(start, null)).toBeNull();
  });

  test('parseDays only accepts the offered options', () => {
    expect(parseDays(30, [7, 30, 90])).toEqual({ ok: true, days: 30 });
    expect(parseDays('90', [7, 30, 90])).toEqual({ ok: true, days: 90 });
    expect(parseDays(null, [7, 30, 90])).toEqual({ ok: true, days: null });
    expect(parseDays(14, [7, 30, 90])).toEqual({ ok: false });
  });

  test('Mongoose 9 accepts the expiry update pipeline only with updatePipeline: true', () => {
    const pipeline = [{ $set: { expiresAt: { $add: ['$createdAt', DAY_MS] } } }];
    expect(() => Analysis.updateMany({}, pipeline)).toThrow(/updatePipeline/);
    expect(() => Analysis.updateMany({}, pipeline, { updatePipeline: true })).not.toThrow();
  });

  test('recomputeExpiryForUser sends the pipeline update', async () => {
    const spy = jest.spyOn(Analysis, 'updateMany').mockResolvedValue({});
    const userId = objectId();
    await expect(recomputeExpiryForUser(userId, 30, 90)).resolves.toBe(30);
    expect(spy.mock.calls[0][0]).toEqual({ user: userId });
    expect(Array.isArray(spy.mock.calls[0][1])).toBe(true);
    expect(spy.mock.calls[0][2]).toEqual({ updatePipeline: true });

    await expect(recomputeExpiryForUser(userId, null, null)).resolves.toBeNull();
    expect(spy.mock.calls[1][1]).toEqual({ $set: { expiresAt: null } });
  });
});

describe('deleting an analysis removes everything linked to it (M7)', () => {
  const stubDeletes = () => {
    const spies = [Comment, Feedback, Annotation, Share, Notification].map((Model) =>
      jest.spyOn(Model, 'deleteMany').mockResolvedValue({ deletedCount: 1 })
    );
    jest.spyOn(Batch, 'updateOne').mockResolvedValue({});
    jest.spyOn(User, 'updateOne').mockResolvedValue({});
    return spies;
  };

  test('deleteAnalysisCompletely', async () => {
    const analysis = { _id: objectId(), user: objectId(), imageBytes: 2048, cloudinaryPublicId: 'radiology-xrays/abc', batch: objectId() };
    jest.spyOn(Analysis, 'findByIdAndDelete').mockResolvedValue(analysis);
    const spies = stubDeletes();

    const result = await deleteAnalysisCompletely(analysis);

    expect(result).toEqual({ imageDeleted: true, alreadyDeleted: false });
    spies.slice(0, 4).forEach((spy) => expect(spy).toHaveBeenCalledWith({ analysis: analysis._id }));
    expect(Notification.deleteMany).toHaveBeenCalledWith({
      link: { $in: [`/results/${analysis._id}`, `/processing/${analysis._id}`] },
    });
    expect(Batch.updateOne).toHaveBeenCalledWith({ _id: analysis.batch }, { $pull: { analyses: analysis._id } });
    expect(User.updateOne).toHaveBeenCalledWith({ _id: analysis.user }, { $inc: { storageQuotaUsed: -2048 } });
    expect(deleteImage).toHaveBeenCalledWith('radiology-xrays/abc', 'upload');
  });

  test('an analysis that is already gone is skipped', async () => {
    jest.spyOn(Analysis, 'findByIdAndDelete').mockResolvedValue(null);
    const spies = stubDeletes();
    await expect(deleteAnalysisCompletely({ _id: objectId() })).resolves.toEqual({ imageDeleted: false, alreadyDeleted: true });
    spies.forEach((spy) => expect(spy).not.toHaveBeenCalled());
  });

  test('purgeExpiredAnalyses deletes expired analyses and tells the owner', async () => {
    const userId = objectId();
    const expired = [
      { _id: objectId(), user: userId, imageBytes: 0, cloudinaryPublicId: 'a', batch: null },
      { _id: objectId(), user: userId, imageBytes: 0, cloudinaryPublicId: 'b', batch: null },
    ];
    const findSpy = jest.spyOn(Analysis, 'find').mockReturnValue(mockQuery(expired));
    jest.spyOn(Analysis, 'findByIdAndDelete').mockImplementation(async (id) => expired.find((a) => a._id === id));
    stubDeletes();

    await expect(purgeExpiredAnalyses({ now: new Date('2026-12-10') })).resolves.toBe(2);
    expect(findSpy.mock.calls[0][0]).toEqual({
      expiresAt: { $ne: null, $lte: new Date('2026-12-10') },
      status: { $in: ['complete', 'failed'] },
    });
    expect(notify).toHaveBeenCalledWith(String(userId), 'data_deleted', expect.stringMatching(/2 analyses/), '/settings');
  });
});
