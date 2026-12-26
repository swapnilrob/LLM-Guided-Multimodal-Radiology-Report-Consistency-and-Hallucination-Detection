// Screens that showed wrong data (F29, F33, F35, F39), file signatures (F18),
// private image links (F15) and share revocation (F40).
const request = require('supertest');
const { app } = require('../server');
const Analysis = require('../models/Analysis');
const AuditLog = require('../models/AuditLog');
const Session = require('../models/Session');
const Share = require('../models/Share');
const User = require('../models/User');
const cloudinary = require('../config/cloudinary');
const { encrypt } = require('../utils/encryption');
const { getImageUrl, imageFieldsFromUpload } = require('../utils/imageAccess');
const { serializeAnalysis } = require('../utils/serializeAnalysis');
const { uploadImage, deleteImage } = require('../services/cloudinaryService');
const { detectImageType } = require('../middleware/verifyImageContent');
const { mockQuery, objectId, signInAs, makeUser, PNG_1PX } = require('./helpers');

afterEach(() => {
  delete process.env.CLOUDINARY_SIGNED_URLS;
  delete process.env.IMAGE_URL_TTL_MINUTES;
});

describe('analysis list (Dashboard, History, Analytics)', () => {
  test('contains the claim verdicts and the readable report text', async () => {
    const auth = signInAs(makeUser(), { Session, User });
    jest.spyOn(Analysis, 'find').mockReturnValue(
      mockQuery([
        { _id: objectId(), status: 'complete', originalReportText: encrypt('Findings: clear.'), claims: [{ verdict: 'hallucinated' }] },
        { _id: objectId(), status: 'complete', originalReportText: 'unreadable', claims: [] },
      ])
    );
    const res = await request(app).get('/api/analyses').set('Authorization', auth);
    expect(res.status).toBe(200);
    expect(res.body.analyses[0]).toMatchObject({ reportText: 'Findings: clear.', claims: [{ verdict: 'hallucinated' }] });
    expect(res.body.analyses[0].originalReportText).toBeUndefined();
    expect(res.body.analyses[1].reportText).toBe('');
  });
});

describe('admin data', () => {
  test('audit log search is done in the database, with special characters escaped', async () => {
    const auth = signInAs(makeUser({ role: 'admin' }), { Session, User });
    const id = objectId();
    jest.spyOn(User, 'find').mockReturnValue(mockQuery([{ _id: id }]));
    const find = jest.spyOn(AuditLog, 'find').mockReturnValue(mockQuery([]));
    jest.spyOn(AuditLog, 'countDocuments').mockResolvedValue(0);
    const res = await request(app).get('/api/admin/audit-logs?search=10.0.').set('Authorization', auth);
    expect(res.status).toBe(200);
    const query = find.mock.calls[0][0];
    expect(query.$or[0]).toEqual({ user: { $in: [id] } });
    expect(query.$or[1].ipAddress.$regex).toBe('10\\.0\\.');
  });

  test('research export counts hallucinated claims and includes the whole end day', async () => {
    const auth = signInAs(makeUser({ role: 'admin' }), { Session, User });
    const aggregate = jest.spyOn(Analysis, 'aggregate').mockResolvedValue([]);
    const res = await request(app)
      .get('/api/admin/research-export?dateFrom=2026-12-01&dateTo=2026-12-25')
      .set('Authorization', auth);
    expect(res.status).toBe(200);
    const [match, group] = aggregate.mock.calls[0][0];
    expect(match.$match.createdAt.$lte.toISOString()).toBe('2026-12-25T23:59:59.999Z');
    expect(JSON.stringify(group.$group.totalHallucinations)).toContain('$$claim.verdict');
  });
});

describe('file signature check (F18)', () => {
  test('recognises real images only', () => {
    expect(detectImageType(PNG_1PX)).toBe('png');
    expect(detectImageType(Buffer.from([0xff, 0xd8, 0xff, 0xe0]))).toBe('jpeg');
    expect(detectImageType(Buffer.from('<html></html>'))).toBeNull();
    expect(detectImageType(Buffer.alloc(0))).toBeNull();
  });

  test.each([
    ['/api/analyses', 'image'],
    ['/api/batches', 'images'],
  ])('%s refuses a fake PNG', async (path, field) => {
    const auth = signInAs(makeUser(), { Session, User });
    const res = await request(app)
      .post(path)
      .set('Authorization', auth)
      .field('reportText', 'Findings: clear.')
      .attach(field, Buffer.from('<html></html>'), { filename: 'fake.png', contentType: 'image/png' });
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/fake\.png.*not a valid JPEG, PNG or DICOM/);
  });
});

describe('private images (F15)', () => {
  const mockUpload = () =>
    jest.spyOn(cloudinary.uploader, 'upload_stream').mockImplementation((options, done) => ({
      end: () => done(null, { type: options.type, public_id: 'x/1', format: 'png', secure_url: 'https://stored' }),
    }));

  test('switched off: images keep their public URL', async () => {
    mockUpload();
    const fields = imageFieldsFromUpload(await uploadImage(PNG_1PX));
    expect(fields.imageDelivery).toBe('upload');
    expect(getImageUrl(fields)).toBe('https://stored');
  });

  test('switched on: a signed link that expires is given out', async () => {
    process.env.CLOUDINARY_SIGNED_URLS = 'true';
    process.env.IMAGE_URL_TTL_MINUTES = '10';
    mockUpload();
    const fields = imageFieldsFromUpload(await uploadImage(PNG_1PX));
    expect(fields.imageDelivery).toBe('authenticated');

    const analysis = new Analysis({ user: objectId(), ...fields, originalReportText: encrypt('x') });
    const out = serializeAnalysis(analysis);
    const url = new URL(out.imageUrl);
    expect(url.searchParams.get('signature')).toBeTruthy();
    const secondsLeft = Number(url.searchParams.get('expires_at')) - Date.now() / 1000;
    expect(secondsLeft).toBeGreaterThan(590);
    expect(secondsLeft).toBeLessThanOrEqual(600);
    expect(out.imageDelivery).toBeUndefined();
  });

  test('deleting uses the type the image was stored with', async () => {
    const destroy = jest.spyOn(cloudinary.uploader, 'destroy').mockResolvedValue({});
    await deleteImage('x/1', 'authenticated');
    expect(destroy.mock.calls[0][1].type).toBe('authenticated');
  });
});

describe('active share links (F40)', () => {
  test('the owner gets only working links, ready to copy', async () => {
    const user = makeUser();
    const auth = signInAs(user, { Session, User });
    const id = objectId();
    jest.spyOn(Analysis, 'findOne').mockReturnValue(mockQuery({ _id: id }));
    const find = jest.spyOn(Share, 'find').mockReturnValue(
      mockQuery([{ _id: objectId(), token: 'abc', accessLevel: 'view', sharedWith: null }])
    );
    const res = await request(app).get(`/api/collaboration/shares/${id}`).set('Authorization', auth);
    expect(res.status).toBe(200);
    expect(res.body.shares[0].shareLink).toMatch(/\/shared\/abc$/);
    expect(find.mock.calls[0][0]).toMatchObject({ revoked: false, expiresAt: { $gt: expect.any(Date) } });
  });
});
