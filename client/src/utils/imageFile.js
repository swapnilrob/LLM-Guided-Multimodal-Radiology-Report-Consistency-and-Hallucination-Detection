// F01 — the same rules for single and batch uploads. The server checks again.
const MB = 1024 * 1024;

export const ACCEPTED_FILES = '.jpg,.jpeg,.png,.dcm,.dicom';

export const isDicomFile = (file) => /\.(dcm|dicom)$/i.test(file?.name || '');

/** @returns {string|null} what is wrong with the file, or null */
export const checkImageFile = (file) => {
  if (isDicomFile(file)) {
    return file.size > 40 * MB ? 'DICOM files must be under 40 MB.' : null;
  }
  if (!['image/jpeg', 'image/png'].includes(file.type)) {
    return 'Only JPEG, PNG and DICOM (.dcm) images are accepted.';
  }
  return file.size > 10 * MB ? 'The image must be under 10 MB.' : null;
};
