// F18 — checks what an uploaded file really is. The MIME type is sent by the
// browser and can be faked, so the first bytes (file signature) are compared too.
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const JPEG_SIGNATURE = Buffer.from([0xff, 0xd8, 0xff]);

/** @returns {'png' | 'jpeg' | null} */
const detectImageType = (buffer) => {
  if (!Buffer.isBuffer(buffer)) return null;
  if (buffer.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE)) return 'png';
  if (buffer.subarray(0, JPEG_SIGNATURE.length).equals(JPEG_SIGNATURE)) return 'jpeg';
  return null;
};

// Use after multer (single or array upload)
const verifyImageContent = (req, res, next) => {
  const files = req.file ? [req.file] : req.files || [];
  const bad = files.find((file) => !detectImageType(file.buffer));
  if (bad) {
    return res.status(400).json({
      success: false,
      message: `"${bad.originalname}" is not a valid JPEG or PNG image.`,
    });
  }
  return next();
};

module.exports = { verifyImageContent, detectImageType };
