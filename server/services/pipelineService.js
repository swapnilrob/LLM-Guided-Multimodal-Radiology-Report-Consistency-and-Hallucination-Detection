const Analysis = require('../models/Analysis');
const ModelConfig = require('../models/ModelConfig');
const { decrypt } = require('../utils/encryption');
const { notify } = require('../utils/notify');
const { getIO, userRoom } = require('../utils/realtime');
const {
  extractClaims,
  detectHallucinations,
  checkConsistency,
  correctReport,
  RateLimitExhaustedError,
} = require('./aiService');

const STEP_RESTART_DELAY_MS = 5000; // wait 5s before restarting a step
const MAX_STEP_RESTARTS = 3;        // max times a single step can restart

/**
 * Runs a pipeline step with automatic restart on rate-limit exhaustion.
 * If all retries inside callAIService are exhausted due to 429s,
 * this wrapper waits and restarts that same step from scratch.
 */
const runWithRestart = async (stepName, fn) => {
  for (let restart = 1; restart <= MAX_STEP_RESTARTS; restart++) {
    try {
      return await fn();
    } catch (error) {
      if (error instanceof RateLimitExhaustedError && restart < MAX_STEP_RESTARTS) {
        console.log(
          `[Pipeline] Rate limit exhausted on "${stepName}" — restarting step (attempt ${restart + 1}/${MAX_STEP_RESTARTS}) in ${STEP_RESTART_DELAY_MS / 1000}s...`
        );
        await new Promise((r) => setTimeout(r, STEP_RESTART_DELAY_MS));
        continue;
      }
      throw error;
    }
  }
};

/**
 * Computes a 0–100 reliability score based on claim verdicts
 * and consistency violations.
 *
 * Formula:
 *   base = (supported * 100 + uncertain * 50 + hallucinated * 0) / totalClaims
 *   penalty = min(violationCount * 10, 30)
 *   score = max(base - penalty, 0)
 */
const computeReliabilityScore = (verdicts, violationCount) => {
  if (!verdicts || verdicts.length === 0) return null;

  const supported = verdicts.filter((v) => v.verdict === 'supported').length;
  const uncertain = verdicts.filter((v) => v.verdict === 'uncertain').length;
  const hallucinated = verdicts.filter((v) => v.verdict === 'hallucinated').length;
  const total = verdicts.length;

  const base = (supported * 100 + uncertain * 50 + hallucinated * 0) / total;
  const penalty = Math.min(violationCount * 10, 30);
  const score = Math.max(Math.round(base - penalty), 0);

  return score;
};

/**
 * Fallback used when claim extraction is switched off in Model Config:
 * every sentence of the report becomes one claim, so the later stages
 * still have something to verify.
 */
const splitIntoSentenceClaims = (reportText) =>
  reportText
    .replace(/^\s*(findings|impression)\s*:\s*/gim, '')
    .split(/(?<=[.!?])\s+|\n+/)
    .map((t) => t.trim())
    .filter((t) => t.length > 3)
    .map((text) => ({ text, anatomical_region: null }));

/**
 * Decides which claims are sent to the correction step.
 * Claims whose verdict is not "supported" are always sent. If an admin set a
 * confidence threshold, a "supported" claim is also sent when its confidence
 * (100 - riskScore) is below threshold × 100.
 */
const selectFlaggedClaims = (verdicts, confidenceThreshold) =>
  verdicts.filter((v) => {
    if (v.verdict !== 'supported') return true;
    if (typeof confidenceThreshold !== 'number' || typeof v.risk_score !== 'number') return false;
    return 100 - v.risk_score < confidenceThreshold * 100;
  });

// Loads the admin Model Config (H4). Falls back to defaults if it cannot be read.
const loadConfig = async () => {
  try {
    return (await ModelConfig.getConfig()) || {};
  } catch (error) {
    console.error('[Pipeline] Could not load model config, using defaults:', error.message);
    return {};
  }
};

// Tells the owner's open browser tabs that the status changed
const emitStatus = (analysis) => {
  const io = getIO();
  if (io) {
    io.to(userRoom(analysis.user)).emit('analysis_status', {
      analysisId: String(analysis._id),
      status: analysis.status,
    });
  }
};

const setStatus = async (analysis, status) => {
  analysis.status = status;
  await analysis.save();
  emitStatus(analysis);
};

/**
 * Runs the full analysis pipeline on a given Analysis document.
 * Updates the document's status at each stage.
 */
const runPipeline = async (analysisId) => {
  let analysis;

  try {
    analysis = await Analysis.findById(analysisId);
    if (!analysis) throw new Error('Analysis not found');

    const config = await loadConfig();
    const aiOptions = {
      model: config.aiModel || null,
      temperature: typeof config.temperature === 'number' ? config.temperature : null,
    };
    const enabled = (key) => config[key] !== false;

    const reportText = decrypt(analysis.originalReportText);

    // --- Step 1: Extract claims ---
    await setStatus(analysis, 'extracting_claims');

    let claims;
    if (enabled('claimExtractionEnabled')) {
      const claimsResult = await runWithRestart('extractClaims', () =>
        extractClaims(reportText, aiOptions)
      );
      claims = claimsResult.claims || [];
    } else {
      claims = splitIntoSentenceClaims(reportText);
    }

    // --- Step 2: Detect hallucinations ---
    await setStatus(analysis, 'detecting_hallucinations');

    let verdicts;
    if (enabled('hallucinationDetectionEnabled') && claims.length > 0) {
      const hallucinationResult = await runWithRestart('detectHallucinations', () =>
        detectHallucinations(analysis.imageUrl, claims, aiOptions)
      );
      verdicts = hallucinationResult.verdicts || [];
    } else {
      verdicts = claims.map((c) => ({
        text: c.text,
        anatomical_region: c.anatomical_region || null,
        verdict: 'uncertain',
        risk_score: null,
        explanation: enabled('hallucinationDetectionEnabled')
          ? null
          : 'Hallucination detection is switched off in Model Config.',
        bounding_box: null,
      }));
    }

    // Map verdicts to the claim schema format
    analysis.claims = verdicts.map((v) => ({
      text: v.text,
      anatomicalRegion: v.anatomical_region || null,
      verdict: v.verdict,
      riskScore: v.risk_score,
      confidenceInterval: null,
      explanation: v.explanation,
      boundingBox: v.bounding_box
        ? {
            x: v.bounding_box.x,
            y: v.bounding_box.y,
            width: v.bounding_box.width,
            height: v.bounding_box.height,
          }
        : { x: null, y: null, width: null, height: null },
    }));
    await analysis.save();

    // --- Step 3: Check consistency ---
    await setStatus(analysis, 'checking_consistency');

    let violations = [];
    if (enabled('consistencyCheckEnabled')) {
      const consistencyResult = await runWithRestart('checkConsistency', () =>
        checkConsistency(reportText, aiOptions)
      );
      violations = consistencyResult.violations || [];
    }

    analysis.consistencyViolations = violations.map((v) => ({
      findingsSentence: v.findings_sentence,
      impressionSentence: v.impression_sentence,
      explanation: v.explanation,
    }));
    await analysis.save();

    // --- Step 4: Compute reliability score, then generate the corrected report ---
    await setStatus(analysis, 'generating_correction');

    analysis.reliabilityScore = computeReliabilityScore(verdicts, violations.length);
    await analysis.save();

    const flaggedClaims = selectFlaggedClaims(verdicts, config.confidenceThreshold).map((v) => ({
      text: v.text,
      verdict: v.verdict,
      explanation: v.explanation,
    }));

    if (enabled('correctionEnabled') && (flaggedClaims.length > 0 || violations.length > 0)) {
      const correctionResult = await runWithRestart('correctReport', () =>
        correctReport(reportText, flaggedClaims, violations, aiOptions)
      );
      analysis.correctedReportText = correctionResult.corrected_report;
    }

    // --- Done ---
    await setStatus(analysis, 'complete');

    await notify(
      analysis.user,
      'analysis_complete',
      `Your analysis is complete. Reliability score: ${analysis.reliabilityScore ?? '—'}.`,
      `/results/${analysis._id}`
    );

    console.log(`Pipeline complete for analysis ${analysisId}`);
    return analysis;
  } catch (error) {
    console.error(`Pipeline failed for analysis ${analysisId}:`, error.message);

    if (analysis) {
      analysis.errorMessage = error.message;
      try {
        await setStatus(analysis, 'failed');
      } catch (saveError) {
        console.error('[Pipeline] Could not save failed status:', saveError.message);
      }
      await notify(
        analysis.user,
        'analysis_failed',
        'Your analysis could not be completed. Open it to see the error and try again.',
        `/processing/${analysis._id}`
      );
    }

    throw error;
  }
};

module.exports = {
  runPipeline,
  computeReliabilityScore,
  selectFlaggedClaims,
  splitIntoSentenceClaims,
};
