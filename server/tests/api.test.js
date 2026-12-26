// API tests through the real Express app (routes, auth middleware, access
// control, validation). Database calls are replaced with Jest spies.
const request = require('supertest');
const { app } = require('../server');
const Analysis = require('../models/Analysis');
const Batch = require('../models/Batch');
const ModelConfig = require('../models/ModelConfig');
const Session = require('../models/Session');
const SystemSettings = require('../models/SystemSettings');
const Share = require('../models/Share');
const Team = require('../models/Team');
const User = require('../models/User');
const { encrypt } = require('../utils/encryption');
const { mockQuery, objectId, signInAs, makeUser, PNG_1PX } = require('./helpers');

describe('public and unauthenticated requests', () => {
  test('GET /api/health', async () => {
    const res = await request(app).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('ok');
  });

  test.each([
    ['get', '/api/analyses'],
    ['get', '/api/batches'],
    ['post', '/api/batches'],
    ['get', '/api/retention'],
    ['get', '/api/admin/metrics'],
  ])('%s %s needs a token', async (method, path) => {
    const res = await request(app)[method](path);
    expect(res.status).toBe(401);
  });

  test('an invalid token is rejected', async () => {
    const res = await request(app).get('/api/analyses').set('Authorization', 'Bearer not-a-token');
    expect(res.status).toBe(401);
  });
});

describe('analysis access through the API (C5)', () => {
  const owner = makeUser();
  const stranger = makeUser({ email: 'other@example.com' });
  let analysis;

  beforeEach(() => {
    analysis = new Analysis({
      user: owner._id,
      imageUrl: 'https://example.com/x.png',
      cloudinaryPublicId: 'secret-id',
      originalReportText: encrypt('Findings: Lungs are clear.'),
      status: 'complete',
    });
    jest.spyOn(analysis, 'populate').mockResolvedValue(analysis);
    jest.spyOn(Analysis, 'findById').mockReturnValue(mockQuery(analysis));
    jest.spyOn(Team, 'exists').mockResolvedValue(null);
    jest.spyOn(Share, 'find').mockReturnValue(mockQuery([]));
  });

  test('the owner gets the decrypted report and full rights', async () => {
    const auth = signInAs(owner, { Session, User });
    const res = await request(app).get(`/api/analyses/${analysis._id}`).set('Authorization', auth);
    expect(res.status).toBe(200);
    expect(res.body.analysis.originalReportText).toBe('Findings: Lungs are clear.');
    expect(res.body.analysis.cloudinaryPublicId).toBeUndefined();
    expect(res.body.access).toMatchObject({ role: 'owner', canDecide: true, canManage: true });
  });

  test('another user gets 404', async () => {
    const auth = signInAs(stranger, { Session, User });
    const res = await request(app).get(`/api/analyses/${analysis._id}`).set('Authorization', auth);
    expect(res.status).toBe(404);
  });

  test('a suspended account is refused (C6)', async () => {
    const auth = signInAs(makeUser({ accountStatus: 'suspended' }), { Session, User });
    const res = await request(app).get(`/api/analyses/${analysis._id}`).set('Authorization', auth);
    expect(res.status).toBe(403);
  });
});

describe('role checks', () => {
  test('a clinician cannot open admin routes', async () => {
    const auth = signInAs(makeUser({ role: 'clinician' }), { Session, User });
    const res = await request(app).get('/api/admin/retention-policy').set('Authorization', auth);
    expect(res.status).toBe(403);
  });

  test('model config rejects unknown values and votes above passes', async () => {
    const auth = signInAs(makeUser({ role: 'admin' }), { Session, User });
    jest.spyOn(ModelConfig, 'getConfig').mockResolvedValue({ consistencyPasses: 1, consistencyMinVotes: 1 });

    let res = await request(app).put('/api/admin/model-config').set('Authorization', auth).send({ consistencyMode: 'bogus' });
    expect(res.status).toBe(400);

    res = await request(app).put('/api/admin/model-config').set('Authorization', auth).send({ confidenceSamples: 50 });
    expect(res.status).toBe(400);

    res = await request(app).put('/api/admin/model-config').set('Authorization', auth).send({ consistencyMinVotes: 2 });
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/cannot be larger/);
  });
});

describe('retention settings (F19)', () => {
  test('only 7, 30, 90 or null are accepted', async () => {
    const auth = signInAs(makeUser(), { Session, User });
    const res = await request(app).put('/api/retention').set('Authorization', auth).send({ retentionDays: 14 });
    expect(res.status).toBe(400);
  });

  test('a valid choice is saved and applied to existing analyses', async () => {
    const user = makeUser();
    const auth = signInAs(user, { Session, User });
    const userUpdate = jest.spyOn(User, 'updateOne').mockResolvedValue({});
    jest.spyOn(SystemSettings, 'getSettings').mockResolvedValue({ retentionDays: 90 });
    const analysesUpdate = jest.spyOn(Analysis, 'updateMany').mockResolvedValue({});

    const res = await request(app).put('/api/retention').set('Authorization', auth).send({ retentionDays: 30 });

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ userRetentionDays: 30, systemRetentionDays: 90, effectiveRetentionDays: 30 });
    expect(userUpdate).toHaveBeenCalledWith({ _id: user._id }, { $set: { retentionDays: 30 } });
    expect(analysesUpdate.mock.calls[0][2]).toEqual({ updatePipeline: true });
  });
});

describe('batch upload validation (F11)', () => {
  test('needs at least two images', async () => {
    const auth = signInAs(makeUser(), { Session, User });
    const res = await request(app)
      .post('/api/batches')
      .set('Authorization', auth)
      .attach('images', PNG_1PX, 'a.png')
      .field('reports', JSON.stringify(['Findings: clear.']));
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/between 2 and 10/);
  });

  test('needs one report per image', async () => {
    const auth = signInAs(makeUser(), { Session, User });
    const res = await request(app)
      .post('/api/batches')
      .set('Authorization', auth)
      .attach('images', PNG_1PX, 'a.png')
      .attach('images', PNG_1PX, 'b.png')
      .field('reports', JSON.stringify(['Findings: clear.']));
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/one report text for every image/);
  });

  test('more than ten images gives a clear message', async () => {
    const auth = signInAs(makeUser(), { Session, User });
    let req = request(app).post('/api/batches').set('Authorization', auth);
    for (let i = 0; i < 11; i += 1) req = req.attach('images', PNG_1PX, `x${i}.png`);
    const res = await req.field('reports', JSON.stringify(Array(11).fill('Findings: clear.')));
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/Too many images/);
  });

  test('rejects files that are not images', async () => {
    const auth = signInAs(makeUser(), { Session, User });
    const res = await request(app)
      .post('/api/batches')
      .set('Authorization', auth)
      .attach('images', Buffer.from('hello'), 'a.txt')
      .attach('images', PNG_1PX, 'b.png')
      .field('reports', JSON.stringify(['a', 'b']));
    expect(res.status).toBe(400);
  });

  test('refuses a batch larger than the free quota', async () => {
    const auth = signInAs(makeUser({ storageQuotaLimit: 1, storageQuotaUsed: 1024 * 1024 }), { Session, User });
    const res = await request(app)
      .post('/api/batches')
      .set('Authorization', auth)
      .attach('images', PNG_1PX, 'a.png')
      .attach('images', PNG_1PX, 'b.png')
      .field('reports', JSON.stringify(['Findings: a.', 'Findings: b.']));
    expect(res.status).toBe(413);
  });

  test("someone else's batch is not found", async () => {
    const auth = signInAs(makeUser(), { Session, User });
    jest.spyOn(Batch, 'findOne').mockReturnValue(mockQuery(null));
    const res = await request(app).get(`/api/batches/${objectId()}`).set('Authorization', auth);
    expect(res.status).toBe(404);
  });
});
