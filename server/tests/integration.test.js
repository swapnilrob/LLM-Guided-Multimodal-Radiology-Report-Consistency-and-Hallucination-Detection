// The real API with a real MongoDB. Only the AI service, Cloudinary and the
// mail server are replaced. Runs when TEST_MONGODB_URI is set (GitHub Actions
// does); the database named there is emptied, so never use a real one.
const mockMails = [];
jest.mock('nodemailer', () => ({
  createTransport: () => ({ sendMail: async (mail) => { mockMails.push(mail); } }),
}));
jest.mock('../services/aiService', () => ({
  ...jest.requireActual('../services/aiService'),
  extractClaims: jest.fn(),
  detectHallucinations: jest.fn(),
  checkLocations: jest.fn(),
  resampleVerdicts: jest.fn(),
  checkConsistency: jest.fn(),
  correctReport: jest.fn(),
  getDefaultModel: jest.fn(),
}));

const mongoose = require('mongoose');
const request = require('supertest');
const speakeasy = require('speakeasy');
const { app } = require('../server');
const ai = require('../services/aiService');
const cloudinary = require('../config/cloudinary');
const Analysis = require('../models/Analysis');
const AuditLog = require('../models/AuditLog');
const Notification = require('../models/Notification');
const Session = require('../models/Session');
const User = require('../models/User');
const { archiveOldNotifications } = require('../controllers/notificationController');
const { PNG_1PX } = require('./helpers');
const { makeDicom } = require('./dicomHelper');

const URI = process.env.TEST_MONGODB_URI;
const suite = URI ? describe : describe.skip;
const PASSWORD = 'correct horse';
const REPORT = 'Findings: There is a right lower lobe opacity. Impression: Normal chest.';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (check) => {
  for (let i = 0; i < 100; i += 1) {
    const value = await check();
    if (value) return value;
    await wait(30);
  }
  throw new Error('Timed out');
};
const cookieOf = (res) => res.headers['set-cookie'].find((c) => /^refreshToken=[^;]+;/.test(c)).split(';')[0];

// A signed-in user: as.get('/api/...'), as.post(...)
const signUp = async (fullName, role) => {
  const email = `${fullName.toLowerCase().replace(/\W/g, '')}@example.com`;
  const res = await request(app).post('/api/auth/register').send({ fullName, email, password: PASSWORD });
  expect(res.status).toBe(201);
  if (role) await User.updateOne({ email }, { role });
  const as = { id: res.body.user._id, email, cookie: cookieOf(res), token: res.body.accessToken };
  ['get', 'post', 'put', 'patch', 'delete'].forEach((method) => {
    as[method] = (path) => request(app)[method](path).set('Authorization', `Bearer ${as.token}`);
  });
  return as;
};
const upload = (as, extra = {}) => {
  const req = as.post('/api/analyses').field('reportText', REPORT).attach('image', PNG_1PX, 'x.png');
  Object.entries(extra).forEach(([k, v]) => req.field(k, v));
  return req;
};
const finished = (id) => until(() => Analysis.findOne({ _id: id, status: 'complete' }));

suite('with a real database', () => {
  let admin;
  let alice;
  let bob;

  beforeAll(async () => {
    process.env.SMTP_HOST = 'mail.test';
    process.env.EMAIL_FROM = 'app@example.com';
    await mongoose.connect(URI);
    await mongoose.connection.dropDatabase();
    await Promise.all(Object.values(mongoose.models).map((m) => m.init()));
  });
  afterAll(async () => {
    process.env.SMTP_HOST = '';
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });

  beforeEach(() => {
    jest.spyOn(cloudinary.uploader, 'upload_stream').mockImplementation((options, done) => ({
      end: () => done(null, { type: options.type, public_id: 'x/1', format: 'png', secure_url: 'https://img.test/x.png' }),
    }));
    jest.spyOn(cloudinary.uploader, 'destroy').mockResolvedValue({});
    jest.spyOn(console, 'log').mockImplementation(() => {});
    ai.extractClaims.mockResolvedValue({ claims: [{ text: 'Right lower lobe opacity.', anatomical_region: 'Right lower lobe' }, { text: 'Normal chest.' }] });
    ai.detectHallucinations.mockResolvedValue({ verdicts: [
      { text: 'Right lower lobe opacity.', anatomical_region: 'Right lower lobe', verdict: 'hallucinated', risk_score: 90, bounding_box: { x: 1, y: 2, width: 3, height: 4 } },
      { text: 'Normal chest.', verdict: 'supported', risk_score: 5 },
    ] });
    ai.checkLocations.mockResolvedValue({ results: [{ status: 'incorrect', observed_region: 'left lower lobe', explanation: 'Other side' }] });
    ai.checkConsistency.mockResolvedValue({ violations: [{ findings_sentence: 'opacity', impression_sentence: 'normal', explanation: 'conflict' }] });
    ai.correctReport.mockResolvedValue({ corrected_report: 'Findings: corrected.' });
    ai.getDefaultModel.mockResolvedValue('test-model');
    mockMails.length = 0;
  });

  test('accounts are created', async () => {
    admin = await signUp('Ad Min', 'admin');
    alice = await signUp('Alice A', 'clinician');
    bob = await signUp('Bob B');
    expect((await alice.get('/api/auth/me')).body.user.role).toBe('clinician');
  });

  test('F13: a refresh token works once; an old one ends the session', async () => {
    const refresh = (cookie) => request(app).post('/api/auth/refresh').set('Cookie', cookie);
    const first = await refresh(bob.cookie);
    expect(first.status).toBe(200);
    const second = cookieOf(first);
    expect(second).not.toBe(bob.cookie);

    // Another tab with the previous token, at nearly the same moment
    const tab = await refresh(bob.cookie);
    expect(tab.status).toBe(200);

    // The same token much later
    await Session.updateMany({ user: bob.id }, { refreshRotatedAt: new Date(Date.now() - 10 * 60 * 1000) });
    expect((await refresh(bob.cookie)).status).toBe(401);
    expect((await refresh(second)).status).toBe(401); // the whole session is over
    expect(await Notification.findOne({ recipient: admin.id, type: 'security_alert' })).toBeTruthy();

    const login = await request(app).post('/api/auth/login').send({ email: bob.email, password: PASSWORD });
    bob.token = login.body.accessToken;
  });

  test('F16: app codes, recovery codes and email codes', async () => {
    const setup = await bob.post('/api/auth/2fa/setup');
    const code = () => speakeasy.totp({ secret: setup.body.secret, encoding: 'base32' });
    const enabled = await bob.post('/api/auth/2fa/verify').send({ token: code() });
    expect(enabled.body.recoveryCodes).toHaveLength(10);

    const login = () => request(app).post('/api/auth/login').send({ email: bob.email, password: PASSWORD });
    const verify = (body) => request(app).post('/api/auth/verify-2fa').send(body);
    let { tempToken } = (await login()).body;
    expect((await verify({ tempToken, twoFactorToken: '000000' })).status).toBe(401);
    expect((await verify({ tempToken, twoFactorToken: code() })).status).toBe(200);
    const recoveryCode = enabled.body.recoveryCodes[0];
    expect((await verify({ tempToken, recoveryCode })).status).toBe(200);
    expect((await verify({ tempToken, recoveryCode })).status).toBe(401); // used up

    expect((await bob.post('/api/auth/2fa/disable').send({ password: PASSWORD })).status).toBe(200);
    mockMails.length = 0;
    expect((await bob.post('/api/auth/2fa/email/setup')).status).toBe(200);
    const mailed = () => mockMails.at(-1).text.match(/\d{6}/)[0];
    expect((await bob.post('/api/auth/2fa/email/verify').send({ token: mailed() })).body.recoveryCodes).toHaveLength(10);
    const second = await login();
    expect(second.body).toMatchObject({ method: 'email', emailSent: true });
    tempToken = second.body.tempToken;
    const right = mailed();
    const wrong = right === '111111' ? '222222' : '111111';
    for (let i = 0; i < 5; i += 1) expect((await verify({ tempToken, twoFactorToken: wrong })).status).toBe(401);
    expect((await verify({ tempToken, twoFactorToken: right })).status).toBe(401); // locked after 5 tries
    await request(app).post('/api/auth/2fa/resend').send({ tempToken });
    expect((await verify({ tempToken, twoFactorToken: mailed() })).status).toBe(200);
    await bob.post('/api/auth/2fa/disable').send({ password: PASSWORD });

    const me = await User.findOne({ email: bob.email });
    expect(JSON.stringify((await bob.get('/api/auth/me')).body)).not.toMatch(/recoveryCodes|emailOtp|passwordReset"/);
    expect(me.twoFactorEnabled).toBe(false);
  });

  test('F16: with REQUIRE_2FA clinicians must set it up first', async () => {
    process.env.REQUIRE_2FA = 'true';
    try {
      const blocked = await alice.get('/api/analyses');
      expect(blocked.status).toBe(403);
      expect(blocked.body.code).toBe('TWO_FACTOR_SETUP_REQUIRED');
      expect((await alice.get('/api/auth/me')).body.user.twoFactorSetupRequired).toBe(true);
      expect((await bob.get('/api/analyses')).status).toBe(200); // general user
    } finally {
      process.env.REQUIRE_2FA = '';
    }
  });

  test('F35: repeated failed sign-ins alert the admins once', async () => {
    for (let i = 0; i < 7; i += 1) {
      await request(app).post('/api/auth/login').send({ email: bob.email, password: 'wrong' });
    }
    const alerts = await AuditLog.find({ actionType: 'security_alert', 'details.rule': 'failed_logins' });
    expect(alerts).toHaveLength(1);
    expect(await Notification.exists({ recipient: admin.id, message: alerts[0].details.message })).toBeTruthy();
  });

  test('F21: audit entries cannot be changed or removed', async () => {
    const entry = await AuditLog.findOne();
    await expect(AuditLog.deleteMany({})).rejects.toThrow(/append-only/);
    await expect(AuditLog.updateOne({ _id: entry._id }, { actionType: 'x' })).rejects.toThrow(/append-only/);
    entry.actionType = 'x';
    await expect(entry.save()).rejects.toThrow(/append-only/);
    await expect(entry.deleteOne()).rejects.toThrow(/append-only/);
  });

  test('F35: filters and pages', async () => {
    const page = await admin.get('/api/admin/audit-logs?action=login_failed&limit=2&page=2');
    expect(page.body.data).toHaveLength(2);
    expect(page.body.total).toBe(7);
    expect(page.body.pages).toBe(4);
    expect((await admin.get('/api/admin/audit-logs?dateTo=2020-01-01')).body.total).toBe(0);
    expect((await admin.get('/api/admin/audit-logs?search=alice')).body.data[0].user.fullName).toBe('Alice A');
  });

  let analysisId;
  let teamId;

  test('F01, F04, F12: a DICOM upload is analysed, with location errors, and exported', async () => {
    const res = await alice
      .post('/api/analyses')
      .field('reportText', REPORT)
      .field('reportSource', 'ai')
      .attach('image', makeDicom({ rows: 2, cols: 2, pixels: [1, 2, 3, 4] }), { filename: 'scan.dcm', contentType: 'application/octet-stream' });
    expect(res.status).toBe(201);
    analysisId = res.body.analysis._id;
    const done = await finished(analysisId);
    expect(done.claims[0].locationCheck).toMatchObject({ status: 'incorrect', observedRegion: 'left lower lobe' });
    expect(done.claims[0].verdict).toBe('hallucinated');
    expect(done.claims[1].locationCheck).toBeNull();

    const out = (await alice.get(`/api/analyses/${analysisId}/export`)).body.data;
    expect(out.analysis.originalReportText).toBe(REPORT);
    expect(out.auditTrail.map((t) => t.action)).toContain('analysis_created');
    expect((await bob.get(`/api/analyses/${analysisId}/export`)).status).toBe(404);
  });

  test('a failing location check does not fail the analysis', async () => {
    ai.checkLocations.mockRejectedValue(new Error('boom'));
    jest.spyOn(console, 'error').mockImplementation(() => {});
    const res = await upload(alice);
    const done = await finished(res.body.analysis._id);
    expect(done.pipelineMeta.warnings[0]).toMatch(/Location check failed/);
  });

  test('F42: team roles, shared storage and batch queue', async () => {
    const { team } = (await alice.post('/api/teams').send({ name: 'Ward 1' })).body;
    teamId = team._id;
    await bob.post('/api/teams/join').send({ inviteCode: team.inviteCode });
    expect((await bob.patch(`/api/teams/${teamId}/members/${bob.id}`).send({ permissionLevel: 'admin' })).status).toBe(403);
    expect((await alice.patch(`/api/teams/${teamId}/members/${bob.id}`).send({ permissionLevel: 'admin' })).status).toBe(200);

    expect((await alice.patch(`/api/analyses/${analysisId}/team`).send({ teamId })).status).toBe(200);
    const batch = await alice.post('/api/batches').field('teamId', teamId).field('name', 'Night shift')
      .field('reports', JSON.stringify([REPORT, REPORT]))
      .attach('images', PNG_1PX, 'a.png').attach('images', PNG_1PX, 'b.png');
    expect(batch.status).toBe(201);
    await until(() => mockMails.find((m) => /Batch finished/.test(m.subject))); // F23
    const space = (await bob.get(`/api/teams/${teamId}/workspace`)).body;
    expect(space.batches[0]).toMatchObject({ name: 'Night shift', owner: 'Alice A' });
    expect((await bob.get(`/api/batches/${batch.body.batch._id}`)).body.batch.items).toHaveLength(2);
    expect((await admin.get(`/api/teams/${teamId}/workspace`)).status).toBe(404);

    await admin.patch(`/api/admin/teams/${teamId}/quota`).send({ quotaMB: 1 });
    await Analysis.updateOne({ _id: analysisId }, { imageBytes: 1024 * 1024 });
    expect((await upload(alice, { teamId })).body.code).toBe('TEAM_QUOTA_EXCEEDED');
  });

  test('F43: comments on a violation or an area, and @mentions', async () => {
    const people = (await bob.get(`/api/comments/${analysisId}/participants`)).body.participants;
    expect(people.map((p) => p.fullName)).toEqual(['Alice A', 'Bob B']);
    const { analysis } = (await alice.get(`/api/analyses/${analysisId}`)).body;
    mockMails.length = 0;
    const res = await alice.post('/api/comments').send({
      analysisId, text: 'Look here @Bob B', mentions: [bob.id, admin.id],
      violationId: analysis.consistencyViolations[0]._id, region: { x: 10, y: 10, width: 20, height: 20 },
    });
    expect(res.status).toBe(201);
    expect(res.body.comment.mentions.map((m) => m.fullName)).toEqual(['Bob B']); // not the admin
    expect(await Notification.findOne({ recipient: bob.id, type: 'mention' })).toBeTruthy();
    expect(mockMails[0].to).toBe(bob.email);
    expect((await alice.post('/api/comments').send({ analysisId, text: 'x', region: { x: 90, y: 0, width: 50, height: 5 } })).status).toBe(400);
  });

  test('F44, F39: feedback statistics and research export', async () => {
    const { analysis } = (await alice.get(`/api/analyses/${analysisId}`)).body;
    await alice.post('/api/collaboration/feedback').send({ analysisId, claimId: analysis.claims[0]._id, verdict: 'thumbs_down' });
    await alice.post('/api/collaboration/feedback').send({ analysisId, claimId: analysis.claims[1]._id, verdict: 'thumbs_up' });
    const stats = (await admin.get('/api/admin/feedback-stats')).body.data;
    expect(stats.overall).toMatchObject({ total: 2, agreed: 1, agreementPercent: 50 });
    expect(stats.mostDisputedRegions).toEqual([expect.objectContaining({ name: 'right lower lobe', disputed: 1 })]);

    const research = (await admin.get('/api/admin/research-export')).body.data;
    expect(research.summary.totalHallucinations).toBe(4);
    expect(research.byRegion).toEqual([{ region: 'right lower lobe', hallucinations: 4 }]);
    expect(research.bySource.find((s) => s.source === 'ai')).toMatchObject({ totalAnalyses: 1, violationRatePercent: 100 });
    expect(research.byDate[0].violationRatePercent).toBe(100);
  });

  test('F36: monthly limit, also for uploads at the same moment', async () => {
    const used = (await User.findOne({ email: bob.email })).analysisUsage.count;
    await admin.patch(`/api/admin/users/${bob.id}/quota`).send({ monthlyAnalyses: used + 2 });
    const results = await Promise.all([upload(bob), upload(bob), upload(bob), upload(bob)]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 201, 429, 429]);
    await Promise.all(results.filter((r) => r.status === 201).map((r) => finished(r.body.analysis._id)));

    // A failed upload gives the analysis back
    await admin.patch(`/api/admin/users/${bob.id}/quota`).send({ monthlyAnalyses: used + 3 });
    jest.spyOn(console, 'error').mockImplementation(() => {});
    cloudinary.uploader.upload_stream.mockImplementationOnce((o, done) => ({ end: () => done(new Error('down')) }));
    expect((await upload(bob)).status).toBe(500);
    expect((await upload(bob)).status).toBe(201);
    expect((await admin.patch('/api/admin/quotas/role').send({ role: 'general_user', monthlyAnalyses: null, quotaMB: 700 })).body.users).toBe(1);
    await wait(300);
  });

  test('F34: the provider key is stored encrypted, never shown, and used', async () => {
    const key = 'sk-or-v1-abcdefghijklmnop1234';
    const res = await admin.put('/api/admin/model-config').send({ providerKey: key });
    expect(res.body.data.providerKeyLast4).toBe('1234');
    expect(JSON.stringify(res.body) + JSON.stringify((await admin.get('/api/admin/model-config')).body)).not.toMatch(/abcdefgh|Encrypted/);
    expect(JSON.stringify(await AuditLog.find({ actionType: 'model_config_updated' }).lean())).not.toMatch(/abcdefgh|Encrypted/);
    const made = await upload(alice);
    await finished(made.body.analysis._id);
    expect(ai.extractClaims.mock.calls.at(-1)[1].apiKey).toBe(key);
    expect((await admin.put('/api/admin/model-config').send({ providerKey: '' })).body.data.providerKeyLast4).toBeNull();
  });

  test('F45: an institution submits and reads an analysis with its key', async () => {
    const make = (scopes) => alice.post('/api/api-keys').send({ name: 'HIS', institution: 'City Hospital', scopes });
    const readOnly = (await make(['read:analyses'])).body.apiKey.key;
    const key = (await make(['read:analyses', 'write:analyses'])).body.apiKey.key;
    const post = (k) => request(app).post('/api/v1/analyses').set('x-api-key', k).field('reportText', REPORT).attach('image', PNG_1PX, 'x.png');
    expect((await post(readOnly)).status).toBe(403);
    const res = await post(key);
    expect(res.status).toBe(201);
    await finished(res.body.analysis._id);
    const read = await request(app).get(`/api/v1/analyses/${res.body.analysis._id}`).set('x-api-key', key);
    expect(read.body.analysis.claims[0].locationCheck.status).toBe('incorrect');
    expect(read.headers['ratelimit-limit']).toBe('60');
  });

  test('F38: bug reports go to the admin inbox and back', async () => {
    const { report } = (await bob.post('/api/bug-reports').send({ title: 'Broken', description: 'It broke', page: '/upload', severity: 'high' })).body;
    const inbox = (await admin.get('/api/admin/bug-reports?severity=high')).body;
    expect(inbox.reports[0].user.fullName).toBe('Bob B');
    expect((await bob.get('/api/admin/bug-reports')).status).toBe(403);
    await admin.patch(`/api/admin/bug-reports/${report._id}`).send({ status: 'in_progress' });
    await admin.post(`/api/admin/bug-reports/${report._id}/replies`).send({ text: 'On it' });
    expect((await alice.post(`/api/bug-reports/${report._id}/replies`).send({ text: 'hi' })).status).toBe(404);
    const mine = (await bob.get('/api/bug-reports')).body.reports[0];
    expect(mine).toMatchObject({ status: 'in_progress', replies: [{ text: 'On it', fromAdmin: true }] });
    expect(await Notification.countDocuments({ recipient: bob.id, type: 'report_reply' })).toBe(2);
  });

  test('F28: settings switch notifications off, and old ones are archived', async () => {
    const saved = await bob.patch('/api/auth/preferences').send({
      notifications: { report_reply: { inApp: false, email: false }, nonsense: { email: true } },
      display: { fontSize: 'large', theme: 'purple' }, onboardingCompleted: true,
    });
    expect(saved.body.user).toMatchObject({ onboardingCompleted: true, displayPrefs: { fontSize: 'large', theme: 'light' } });
    const { reports } = (await bob.get('/api/bug-reports')).body;
    const before = await Notification.countDocuments({ recipient: bob.id });
    await admin.post(`/api/admin/bug-reports/${reports[0]._id}/replies`).send({ text: 'Done' });
    expect(await Notification.countDocuments({ recipient: bob.id })).toBe(before);

    const shown = (await bob.get('/api/notifications')).body.notifications.length;
    expect(shown).toBeGreaterThan(0);
    await archiveOldNotifications(new Date(Date.now() + 31 * 24 * 60 * 60 * 1000));
    expect((await bob.get('/api/notifications')).body.notifications).toHaveLength(0);
    expect((await bob.get('/api/notifications?archived=true')).body.notifications).toHaveLength(shown);
  });

  test('F33: password reset link, activity, bulk actions and full deletion', async () => {
    mockMails.length = 0;
    expect((await admin.post(`/api/admin/users/${bob.id}/reset-password`)).body).toEqual({ success: true, emailed: true });
    const token = mockMails[0].text.match(/reset-password\/(\w+)/)[1];
    const reset = () => request(app).post('/api/auth/reset-password').send({ token, newPassword: 'a new password' });
    expect((await reset()).status).toBe(200);
    expect((await reset()).status).toBe(400);
    expect((await bob.get('/api/auth/me')).status).toBe(401); // signed out everywhere
    expect((await request(app).post('/api/auth/login').send({ email: bob.email, password: 'a new password' })).status).toBe(200);
    expect((await admin.get(`/api/admin/users/${bob.id}/activity`)).body.activity.length).toBeGreaterThan(3);

    const bulk = (action, userIds) => admin.post('/api/admin/users/bulk').send({ action, userIds });
    expect((await bulk('suspend', [bob.id, admin.id])).body.changed).toBe(1); // never yourself
    expect((await User.findById(admin.id)).accountStatus).toBe('active');
    expect((await bulk('activate', [bob.id])).body.changed).toBe(1);

    expect((await bulk('delete', [alice.id])).body.changed).toBe(1);
    expect(await Analysis.countDocuments({ user: alice.id })).toBe(0);
    const team = await mongoose.model('Team').findById(teamId);
    expect(String(team.workspaceAdmin)).toBe(bob.id); // the team lives on
  });

  test('F32: metrics', async () => {
    const { data } = (await admin.get('/api/admin/metrics')).body;
    expect(data.queueDepth).toBe(0);
    expect(data.memoryPercent).toBeGreaterThan(0);
    expect(data.cpuPercent).toBeGreaterThanOrEqual(0);
  });
});
