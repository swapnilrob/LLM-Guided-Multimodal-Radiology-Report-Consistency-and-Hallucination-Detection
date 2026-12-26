// Parts of the remaining features that need no database.
const { PNG } = require('pngjs');
const { dicomToImage, isDicom, DicomError } = require('../utils/dicom');
const { locateIp } = require('../utils/geo');
const { getPreferences } = require('../utils/notificationPrefs');
const { createRecoveryCodes, hashRecoveryCode } = require('../utils/secrets');
const { crossedLevel, monthlyLimitOf } = require('../services/quotaService');
const { sendEmail, isEmailConfigured } = require('../utils/mailer');
const { makeDicom } = require('./dicomHelper');

const gray = (png, x) => png.data[x * 4];

describe('DICOM images (F01)', () => {
  test('are converted to a PNG over the full brightness range, without patient data', () => {
    const file = makeDicom({ rows: 1, cols: 3, pixels: [1000, 2000, 3000] });
    expect(isDicom(file)).toBe(true);
    const { buffer, type } = dicomToImage(file);
    expect(type).toBe('png');
    expect(buffer.includes('SECRET')).toBe(false);
    const png = PNG.sync.read(buffer);
    expect([png.width, png.height]).toEqual([3, 1]);
    expect([gray(png, 0), gray(png, 1), gray(png, 2)]).toEqual([0, 128, 255]);
  });

  test('use the stored window, and MONOCHROME1 is inverted', () => {
    const pixels = [0, 1000, 4000];
    const windowed = PNG.sync.read(dicomToImage(makeDicom({ rows: 1, cols: 3, pixels, window: [1000, 2000] })).buffer);
    expect([gray(windowed, 0), gray(windowed, 1), gray(windowed, 2)]).toEqual([0, 128, 255]);
    const inverted = PNG.sync.read(dicomToImage(makeDicom({ rows: 1, cols: 3, pixels, photometric: 'MONOCHROME1' })).buffer);
    expect(gray(inverted, 0)).toBe(255);
    expect(gray(inverted, 2)).toBe(0);
  });

  test('large images are scaled down', () => {
    const png = PNG.sync.read(dicomToImage(makeDicom({ rows: 2, cols: 4100, pixels: Array(8200).fill(7) })).buffer);
    expect(png.width).toBeLessThanOrEqual(2048);
  });

  test('damaged and unsupported files give a clear error', () => {
    const jpeg2000 = makeDicom({ rows: 1, cols: 1, pixels: [1], syntax: '1.2.840.10008.1.2.4.90' });
    expect(() => dicomToImage(jpeg2000)).toThrow(DicomError);
    expect(() => dicomToImage(makeDicom({ rows: 50, cols: 50, pixels: [1] }))).toThrow(/incomplete/);
  });
});

test('locations: private addresses and countries (F20)', () => {
  expect(locateIp('::ffff:192.168.0.5').label).toBe('Local network');
  expect(locateIp('::1').label).toBe('Local network');
  expect(locateIp('8.8.8.8')).toEqual({ country: 'US', label: 'United States' });
  expect(locateIp('unknown').label).toBe('Unknown location');
});

test('notification settings: saved values win over the defaults (F28)', () => {
  const prefs = getPreferences({ notificationPrefs: { batch_complete: { email: false } } });
  expect(prefs.batch_complete).toEqual({ inApp: true, email: false });
  expect(prefs.new_device.email).toBe(true);
});

test('recovery codes can be typed in any style (F16)', () => {
  const { codes, hashes } = createRecoveryCodes();
  expect(new Set(codes).size).toBe(10);
  expect(hashRecoveryCode(codes[0].toLowerCase().replace('-', ' '))).toBe(hashes[0]);
});

test('quota warnings fire once per level (F36)', () => {
  expect(crossedLevel(7, 8, 10)).toBe(80);
  expect(crossedLevel(8, 9, 10)).toBeUndefined();
  expect(crossedLevel(7, 10, 10)).toBe(95);
  expect(crossedLevel(7, 8, null)).toBeUndefined();
  expect(monthlyLimitOf({})).toBeNull();
});

test('without a mail account, emails are skipped quietly', async () => {
  expect(isEmailConfigured()).toBe(false);
  expect(await sendEmail({ to: 'a@example.com', subject: 's', message: 'm' })).toBe(false);
});
