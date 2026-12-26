const { decrypt } = require('./encryption');
const { getImageUrl } = require('./imageAccess');

/**
 * Turns an Analysis document into the object sent to the browser:
 * decrypts the original report and the clinician's final report.
 *
 * @param {object} analysis  Mongoose document
 * @param {object} [extra]   extra top-level fields to merge in (e.g. access info)
 */
const serializeAnalysis = (analysis, extra = {}) => {
  const obj = analysis.toObject();

  if (obj.originalReportText) {
    obj.originalReportText = decrypt(obj.originalReportText);
  }

  if (obj.clinicianDecision && obj.clinicianDecision.finalReportText) {
    obj.clinicianDecision = {
      ...obj.clinicianDecision,
      finalReportText: decrypt(obj.clinicianDecision.finalReportText),
    };
  }

  obj.imageUrl = getImageUrl(obj); // F15 — signed link for private images

  // Internal storage details the client does not need
  delete obj.cloudinaryPublicId;
  delete obj.imageDelivery;
  delete obj.imageFormat;

  const { includeOwner, ...rest } = extra;
  if (includeOwner === false) {
    delete obj.user;
  }

  return { ...obj, ...rest };
};

module.exports = { serializeAnalysis };
