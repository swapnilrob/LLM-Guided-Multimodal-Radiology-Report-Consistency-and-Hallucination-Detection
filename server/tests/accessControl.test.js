const Analysis = require('../models/Analysis');
const Share = require('../models/Share');
const Team = require('../models/Team');
const { canAccessAnalysis } = require('../utils/accessControl');
const { mockQuery, objectId } = require('./helpers');

describe('canAccessAnalysis (C5)', () => {
  const owner = { _id: objectId() };
  const stranger = { _id: objectId() };
  let analysis;

  beforeEach(() => {
    analysis = new Analysis({
      user: owner._id,
      team: objectId(),
      imageUrl: 'x',
      originalReportText: 'y',
    });
    jest.spyOn(Analysis, 'findById').mockReturnValue(mockQuery(analysis));
    jest.spyOn(Team, 'exists').mockResolvedValue(null);
    jest.spyOn(Share, 'find').mockReturnValue(mockQuery([]));
  });

  test('owner can read and write', async () => {
    const access = await canAccessAnalysis(owner, String(analysis._id), { write: true });
    expect(access).toMatchObject({ role: 'owner', canWrite: true });
  });

  test('team member can read and write', async () => {
    Team.exists.mockResolvedValue({ _id: analysis.team });
    const access = await canAccessAnalysis(stranger, String(analysis._id), { write: true });
    expect(access).toMatchObject({ role: 'team', canWrite: true });
  });

  test('view-only share can read but not write', async () => {
    Share.find.mockReturnValue(mockQuery([{ accessLevel: 'view' }]));
    expect(await canAccessAnalysis(stranger, String(analysis._id))).toMatchObject({ role: 'shared', canWrite: false });
    expect(await canAccessAnalysis(stranger, String(analysis._id), { write: true })).toBeNull();
  });

  test('comment share can write', async () => {
    Share.find.mockReturnValue(mockQuery([{ accessLevel: 'comment' }]));
    expect(await canAccessAnalysis(stranger, String(analysis._id), { write: true })).toMatchObject({ canWrite: true });
  });

  test('anyone else, anonymous users and bad ids get nothing', async () => {
    expect(await canAccessAnalysis(stranger, String(analysis._id))).toBeNull();
    expect(await canAccessAnalysis(null, String(analysis._id))).toBeNull();
    expect(await canAccessAnalysis(owner, 'not-an-id')).toBeNull();
  });
});
