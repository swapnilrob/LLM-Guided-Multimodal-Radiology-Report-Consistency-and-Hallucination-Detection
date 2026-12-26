const cloudinary = require('../config/cloudinary');
const { signedUrlsEnabled } = require('../utils/imageAccess');

/**
 * Uploads an image buffer to Cloudinary.
 * @param {Buffer} fileBuffer - the raw image data (from multer memoryStorage)
 * @param {string} folder - Cloudinary folder to organize uploads
 * @returns {Promise<object>} - Cloudinary upload result (contains secure_url, public_id, etc.)
 */
const uploadImage = (fileBuffer, folder = 'radiology-xrays') => {
  return new Promise((resolve, reject) => {
    const uploadStream = cloudinary.uploader.upload_stream(
      {
        folder,
        resource_type: 'image',
        type: signedUrlsEnabled() ? 'authenticated' : 'upload', // F15
      },
      (error, result) => {
        if (error) {
          return reject(error);
        }
        resolve(result);
      }
    );

    uploadStream.end(fileBuffer);
  });
};

module.exports = { uploadImage };
/**
 * Deletes an image from Cloudinary. Never throws — a failed clean-up must not
 * block deleting the analysis itself.
 * @param {string} publicId - Cloudinary public_id saved with the analysis
 * @param {string} type - 'upload' or 'authenticated' (analysis.imageDelivery)
 */
const deleteImage = async (publicId, type = 'upload') => {
  if (!publicId) return false;
  try {
    // invalidate: true also clears cached CDN copies (F19 — permanently wiped)
    await cloudinary.uploader.destroy(publicId, { resource_type: 'image', type, invalidate: true });
    return true;
  } catch (error) {
    console.error('Failed to delete Cloudinary image:', error.message);
    return false;
  }
};

module.exports.deleteImage = deleteImage;
