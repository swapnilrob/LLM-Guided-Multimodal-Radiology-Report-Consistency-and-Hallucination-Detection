const cloudinary = require('../config/cloudinary');

// F15 — private X-ray images.
// With CLOUDINARY_SIGNED_URLS=true new images are uploaded as "authenticated"
// (no public URL) and every response gets a signed link that expires.
// Images uploaded before that keep their public URL.
const signedUrlsEnabled = () => process.env.CLOUDINARY_SIGNED_URLS === 'true';

const urlLifetimeSeconds = () => {
  const minutes = Number(process.env.IMAGE_URL_TTL_MINUTES);
  return (Number.isFinite(minutes) && minutes > 0 ? minutes : 60) * 60;
};

// Fields an Analysis query must load for getImageUrl to work
const IMAGE_FIELDS = 'imageUrl imageDelivery imageFormat cloudinaryPublicId';

/** The URL to give to a browser or to the AI service for this analysis. */
const getImageUrl = (analysis) => {
  if (!analysis) return null;
  if (analysis.imageDelivery !== 'authenticated') return analysis.imageUrl;
  return cloudinary.utils.private_download_url(
    analysis.cloudinaryPublicId,
    analysis.imageFormat || 'png',
    {
      resource_type: 'image',
      type: 'authenticated',
      expires_at: Math.floor(Date.now() / 1000) + urlLifetimeSeconds(),
    }
  );
};

/** Image fields of a new Analysis, from the Cloudinary upload result. */
const imageFieldsFromUpload = (upload) => ({
  imageUrl: upload.secure_url,
  cloudinaryPublicId: upload.public_id || null,
  imageDelivery: upload.type === 'authenticated' ? 'authenticated' : 'upload',
  imageFormat: upload.format || null,
});

module.exports = { signedUrlsEnabled, getImageUrl, imageFieldsFromUpload, IMAGE_FIELDS };
