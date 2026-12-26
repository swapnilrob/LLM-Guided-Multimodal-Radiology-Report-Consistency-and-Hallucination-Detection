const multer = require('multer');

// Files stay in memory until they are sent to Cloudinary
const storage = multer.memoryStorage();

const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/jpg'];
// Browsers do not agree on a type for .dcm files; verifyImageContent.js checks
// the real content of every file afterwards.
const DICOM_TYPES = ['application/dicom', 'image/dicom', 'application/octet-stream', ''];
const MAX_FILE_SIZE = 40 * 1024 * 1024; // raw DICOM; PNG/JPEG are limited to 10 MB later

const isDicomUpload = (file) =>
  /\.(dcm|dicom)$/i.test(file.originalname || '') && DICOM_TYPES.includes(file.mimetype || '');

const fileFilter = (req, file, cb) => {
  if (IMAGE_TYPES.includes(file.mimetype) || isDicomUpload(file)) {
    cb(null, true);
  } else {
    cb(new Error('Invalid file type. Only JPEG, PNG and DICOM images are allowed.'), false);
  }
};

module.exports = multer({ storage, fileFilter, limits: { fileSize: MAX_FILE_SIZE } });
