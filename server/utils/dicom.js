const dicomParser = require('dicom-parser');
const { PNG } = require('pngjs');

// F01 — turns a DICOM chest X-ray into a PNG. Only the picture is kept: patient
// name, ID and every other tag in the file are dropped and never stored.
const MAX_PIXELS = 60 * 1000 * 1000;
const MAX_SIDE = 2048;

const IMPLICIT_LE = '1.2.840.10008.1.2';
const EXPLICIT_LE = '1.2.840.10008.1.2.1';
const JPEG_BASELINE = '1.2.840.10008.1.2.4.50';

class DicomError extends Error {}

const isDicom = (buffer) =>
  Buffer.isBuffer(buffer) && buffer.length > 132 && buffer.toString('latin1', 128, 132) === 'DICM';

const firstNumber = (value) => {
  const number = parseFloat(String(value ?? '').split('\\')[0]);
  return Number.isFinite(number) ? number : null;
};

const readSamples = (bytes, element, count, bitsAllocated, signed) => {
  const needed = count * (bitsAllocated / 8);
  if (element.length < needed) throw new DicomError('The image data in this DICOM file is incomplete.');
  const view = new DataView(bytes.buffer, bytes.byteOffset + element.dataOffset, needed);
  const out = new Float32Array(count);
  for (let i = 0; i < count; i += 1) {
    if (bitsAllocated === 8) out[i] = signed ? view.getInt8(i) : view.getUint8(i);
    else out[i] = signed ? view.getInt16(i * 2, true) : view.getUint16(i * 2, true);
  }
  return out;
};

/** @returns {{ buffer: Buffer, type: 'png' | 'jpeg' }} */
const dicomToImage = (buffer) => {
  let data;
  try {
    data = dicomParser.parseDicom(new Uint8Array(buffer));
  } catch {
    throw new DicomError('This DICOM file could not be read.');
  }

  const pixels = data.elements.x7fe00010;
  if (!pixels) throw new DicomError('This DICOM file contains no image.');
  const syntax = (data.string('x00020010') || IMPLICIT_LE).trim();

  // Already a normal JPEG inside the DICOM wrapper
  if (syntax === JPEG_BASELINE) {
    const jpeg = pixels.basicOffsetTable?.length
      ? dicomParser.readEncapsulatedImageFrame(data, pixels, 0)
      : dicomParser.readEncapsulatedPixelDataFromFragments(data, pixels, 0, pixels.fragments.length);
    return { buffer: Buffer.from(jpeg), type: 'jpeg' };
  }
  if (syntax !== IMPLICIT_LE && syntax !== EXPLICIT_LE) {
    throw new DicomError('This DICOM file uses a compression that is not supported. Export it as uncompressed DICOM, PNG or JPEG.');
  }

  const rows = data.uint16('x00280010');
  const cols = data.uint16('x00280011');
  const channels = data.uint16('x00280002') || 1;
  const bitsAllocated = data.uint16('x00280100');
  const signed = data.uint16('x00280103') === 1;
  const photometric = (data.string('x00280004') || 'MONOCHROME2').trim();
  if (!rows || !cols || rows * cols > MAX_PIXELS) throw new DicomError('This DICOM image has an unsupported size.');
  if (![8, 16].includes(bitsAllocated)) throw new DicomError('This DICOM image has an unsupported bit depth.');
  const isGray = channels === 1 && photometric.startsWith('MONOCHROME');
  if (!isGray && !(channels === 3 && photometric === 'RGB' && bitsAllocated === 8 && !data.uint16('x00280006'))) {
    throw new DicomError('This DICOM image has an unsupported colour format.');
  }

  const samples = readSamples(data.byteArray, pixels, rows * cols * channels, bitsAllocated, signed);

  // Brightness: the window stored in the file, or the full range of the image
  const slope = firstNumber(data.string('x00281053')) ?? 1;
  const intercept = firstNumber(data.string('x00281052')) ?? 0;
  const center = firstNumber(data.string('x00281050'));
  const width = firstNumber(data.string('x00281051'));
  let low = 0;
  let high = 255;
  if (isGray) {
    if (center !== null && width > 0) {
      low = center - width / 2;
      high = center + width / 2;
    } else {
      low = Infinity;
      high = -Infinity;
      for (let i = 0; i < samples.length; i += 1) {
        const value = samples[i] * slope + intercept;
        if (value < low) low = value;
        if (value > high) high = value;
      }
    }
  }
  const range = high - low || 1;
  const invert = photometric === 'MONOCHROME1';

  // Large detectors: average blocks of pixels so the longest side is ≤ 2048
  const step = Math.ceil(Math.max(rows, cols) / MAX_SIDE);
  const outW = Math.max(1, Math.floor(cols / step));
  const outH = Math.max(1, Math.floor(rows / step));
  const png = new PNG({ width: outW, height: outH, colorType: 2 });
  for (let y = 0; y < outH; y += 1) {
    for (let x = 0; x < outW; x += 1) {
      const target = (y * outW + x) * 4;
      for (let c = 0; c < 3; c += 1) {
        const channel = isGray ? 0 : c;
        let sum = 0;
        for (let dy = 0; dy < step; dy += 1) {
          for (let dx = 0; dx < step; dx += 1) {
            const row = Math.min(rows - 1, y * step + dy);
            const col = Math.min(cols - 1, x * step + dx);
            sum += samples[(row * cols + col) * channels + channel];
          }
        }
        let value = sum / (step * step);
        if (isGray) value = ((value * slope + intercept - low) / range) * 255;
        value = Math.max(0, Math.min(255, Math.round(value)));
        png.data[target + c] = invert ? 255 - value : value;
        if (isGray) {
          png.data[target + 1] = png.data[target];
          png.data[target + 2] = png.data[target];
          break;
        }
      }
      png.data[target + 3] = 255;
    }
  }
  return { buffer: PNG.sync.write(png, { colorType: isGray ? 0 : 2 }), type: 'png' };
};

module.exports = { isDicom, dicomToImage, DicomError };
