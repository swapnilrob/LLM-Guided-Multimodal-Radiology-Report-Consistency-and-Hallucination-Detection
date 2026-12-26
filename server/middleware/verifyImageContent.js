const { isDicom, dicomToImage, DicomError } = require('../utils/dicom');

// F18 — checks what an uploaded file really is. The MIME type is sent by the
// browser and can be faked, so the first bytes (file signature) are compared too.
// F01 — a DICOM file is converted here, so everything after this sees PNG/JPEG.
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const JPEG_SIGNATURE = Buffer.from([0xff, 0xd8, 0xff]);
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;

/** @returns {'png' | 'jpeg' | 'dicom' | null} */
const detectImageType = (buffer) => {
  if (!Buffer.isBuffer(buffer)) return null;
  if (buffer.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE)) return 'png';
  if (buffer.subarray(0, JPEG_SIGNATURE.length).equals(JPEG_SIGNATURE)) return 'jpeg';
  if (isDicom(buffer)) return 'dicom';
  return null;
};

// Use after multer (single or array upload)
const verifyImageContent = (req, res, next) => {
  const files = req.file ? [req.file] : req.files || [];
  const reject = (message) => res.status(400).json({ success: false, message });

  for (const file of files) {
    const type = detectImageType(file.buffer);
    if (!type) return reject(`"${file.originalname}" is not a valid JPEG, PNG or DICOM image.`);
    if (type === 'dicom') {
      try {
        const converted = dicomToImage(file.buffer);
        file.buffer = converted.buffer;
        file.size = converted.buffer.length;
        file.mimetype = `image/${converted.type}`;
      } catch (error) {
        if (error instanceof DicomError) return reject(`"${file.originalname}": ${error.message}`);
        return next(error);
      }
    }
    if (file.size > MAX_IMAGE_BYTES) return reject(`"${file.originalname}" is larger than 10 MB.`);
  }
  return next();
};

module.exports = { verifyImageContent, detectImageType };
