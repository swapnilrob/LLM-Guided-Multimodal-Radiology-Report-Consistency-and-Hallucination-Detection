const Analysis = require('../models/Analysis');
const ModelConfig = require('../models/ModelConfig');
const { decrypt } = require('../utils/encryption');
const { notify } = require('../utils/notify');
const { getImageUrl } = require('../utils/imageAccess');
const { getIO, userRoom } = require('../utils/realtime');
const { wilsonInterval } = require('../utils/stats');
const { normalizeVerdict, normalizeRiskScore } = require('../utils/verdicts');
const {
  extractClaims,
  detectHallucinations,
  checkLocations,
  resampleVerdicts,
  checkConsistency,
  checkPairwiseConsistency,
  correctReport,
  getDefaultModel,
  RateLimitExhaustedError,
} = require('./aiService');

const STEP_RESTART_DELAY_MS = Number(process.env.PIPELINE_STEP_RESTART_DELAY_MS) || 5000;
const MAX_STEP_RESTARTS = Number(process.env.PIPELINE_MAX_STEP_RESTARTS) || 3;

// F09 — claims with a risk score inside this range count as low-confidence
const LOW_CONFIDENCE_RISK_RANGE = [30, 70];
const SAMPLING_TEMPERATURE = 0.7;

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
  return undefined;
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

// L7 — make every verdict safe for the database schema
const normalizeVerdicts = (verdicts) =>
  (Array.isArray(verdicts) ? verdicts : [])
    .filter((v) => v && typeof v.text === 'string' && v.text.trim())
    .map((v) => ({
      ...v,
      text: v.text.trim(),
      verdict: normalizeVerdict(v.verdict),
      risk_score: normalizeRiskScore(v.risk_score),
    }));

/**
 * F09 — which claims get self-consistency sampling.
 *   'all'     → every claim
 *   'flagged' → uncertain claims and claims with a risk score of 30–70 (or none)
 *   'off'     → none
 * Returns the indexes of the chosen claims.
 */
const selectClaimsForResampling = (verdicts, mode) => {
  if (mode === 'off' || !Array.isArray(verdicts)) return [];
  const indexes = [];
  verdicts.forEach((v, i) => {
    if (mode === 'all') {
      indexes.push(i);
      return;
    }
    const risk = v.risk_score;
    const lowConfidence =
      v.verdict === 'uncertain' ||
      typeof risk !== 'number' ||
      (risk >= LOW_CONFIDENCE_RISK_RANGE[0] && risk <= LOW_CONFIDENCE_RISK_RANGE[1]);
    if (lowConfidence) indexes.push(i);
  });
  return indexes;
};

/**
 * F09 — share of the sampled verdicts that agree with the primary verdict,
 * with a 95% Wilson interval. Samples that could not be matched (null) are ignored.
 */
const computeConfidence = (primaryVerdict, sampledVerdicts) => {
  const valid = (sampledVerdicts || []).filter((v) => v !== null && v !== undefined).map(normalizeVerdict);
  if (valid.length === 0) return null;
  const agree = valid.filter((v) => v === primaryVerdict).length;
  return {
    confidence: Math.round((agree / valid.length) * 1000) / 1000,
    interval: wilsonInterval(agree, valid.length),
    samples: valid.length,
  };
};

const mapSectionViolations = (violations) =>
  (Array.isArray(violations) ? violations : [])
    .filter((v) => v && v.findings_sentence && v.impression_sentence)
    .map((v) => ({
      findingsSentence: v.findings_sentence,
      impressionSentence: v.impression_sentence,
      explanation: v.explanation || null,
      source: 'sections',
      votes: null,
      flaggedBy: 'stage4',
    }));

const mapPairwiseViolations = (violations) =>
  (Array.isArray(violations) ? violations : [])
    .filter((v) => v && v.statement_a && v.statement_b)
    .map((v) => ({
      findingsSentence: v.statement_a,
      impressionSentence: v.statement_b,
      explanation: v.explanation || null,
      source: 'pairwise',
      votes: typeof v.votes === 'number' ? v.votes : null,
      flaggedBy: 'stage4',
    }));

/**
 * Code Fix Guide Part 3 — report-level attribution of the detection.
 */
const buildDetectionSource = (claims, violations) => {
  const stage2Flags = (claims || []).filter((c) => c.verdict === 'hallucinated').length;
  const stage4Flags = (violations || []).length;
  let attribution = 'none';
  if (stage2Flags && stage4Flags) attribution = 'both';
  else if (stage2Flags) attribution = 'stage2';
  else if (stage4Flags) attribution = 'stage4';
  return { stage2Flags, stage4Flags, attribution };
};

// Loads the admin Model Config (H4). Falls back to defaults if it cannot be read.
const loadConfig = async () => {
  try {
    return (await ModelConfig.getConfig()) || {};
  } catch (error) {
    console.error('[Pipeline] Could not load model config, using defaults:', error.message);
    return {};
  }
};

// F34 — key set in the admin panel. If it cannot be read, the key of the AI
// service itself is used.
const loadProviderKey = async (config) => {
  if (!config.providerKeyLast4) return null;
  try {
    return await ModelConfig.getProviderKey();
  } catch (error) {
    console.error('[Pipeline] Could not read the provider key:', error.message);
    return null;
  }
};

// F04 — location result of the AI service in the format of the database, or null
const mapLocationCheck = (result) =>
  ['correct', 'incorrect', 'uncertain'].includes(result?.status)
    ? {
        status: result.status,
        observedRegion: result.observed_region || null,
        explanation: result.explanation || null,
      }
    : null;

// Tells the owner's open browser tabs that the status changed
const emitStatus = (analysis) => {
  const io = getIO();
  if (io) {
    io.to(userRoom(analysis.user)).emit('analysis_status', {
      analysisId: String(analysis._id),
      status: analysis.status,
      batchId: analysis.batch ? String(analysis.batch) : null,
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
 *
 * @param {string} analysisId
 * @param {object} [options]
 * @param {boolean} [options.notifyUser=true]  false for batch items (the batch
 *        sends one notification when all of its analyses are done)
 */
const runPipeline = async (analysisId, { notifyUser = true } = {}) => {
  let analysis;

  try {
    analysis = await Analysis.findById(analysisId);
    if (!analysis) throw new Error('Analysis not found');

    const config = await loadConfig();
    const aiOptions = {
      apiKey: await loadProviderKey(config),
      model: config.aiModel || null,
      temperature: typeof config.temperature === 'number' ? config.temperature : null,
    };
    const enabled = (key) => config[key] !== false;
    const consistencyMode = config.consistencyMode || 'sections';
    const confidenceSampling = config.confidenceSampling || 'flagged';
    const confidenceSamples = config.confidenceSamples || 5;
    const warnings = [];

    analysis.errorMessage = null;
    analysis.pipelineMeta = {
      model: config.aiModel || (await getDefaultModel()),
      consistencyMode: enabled('consistencyCheckEnabled') ? consistencyMode : 'off',
      consistencyPasses: config.consistencyPasses || 1,
      consistencyMinVotes: config.consistencyMinVotes || 1,
      confidenceSampling,
      confidenceSamples: confidenceSampling === 'off' ? null : confidenceSamples,
      pairsChecked: null,
      pairsTotal: null,
      warnings: [],
      startedAt: new Date(),
      completedAt: null,
    };

    const reportText = decrypt(analysis.originalReportText);

    // --- Step 1: Extract claims ---
    await setStatus(analysis, 'extracting_claims');

    let claims;
    if (enabled('claimExtractionEnabled')) {
      const claimsResult = await runWithRestart('extractClaims', () =>
        extractClaims(reportText, aiOptions)
      );
      claims = (claimsResult.claims || []).filter((c) => c && typeof c.text === 'string' && c.text.trim());
    } else {
      claims = splitIntoSentenceClaims(reportText);
    }

    // --- Step 2: Detect hallucinations ---
    await setStatus(analysis, 'detecting_hallucinations');

    let verdicts;
    if (enabled('hallucinationDetectionEnabled') && claims.length > 0) {
      const hallucinationResult = await runWithRestart('detectHallucinations', () =>
        detectHallucinations(getImageUrl(analysis), claims, aiOptions)
      );
      verdicts = normalizeVerdicts(hallucinationResult.verdicts);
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

    // F09 — self-consistency sampling (never fails the analysis)
    const confidenceByIndex = {};
    const resampleIndexes = enabled('hallucinationDetectionEnabled')
      ? selectClaimsForResampling(verdicts, confidenceSampling)
      : [];
    if (resampleIndexes.length > 0) {
      try {
        const resampleClaims = resampleIndexes.map((i) => ({
          text: verdicts[i].text,
          anatomical_region: verdicts[i].anatomical_region || null,
        }));
        const sampled = await runWithRestart('resampleVerdicts', () =>
          resampleVerdicts(getImageUrl(analysis), resampleClaims, {
            samples: confidenceSamples,
            temperature: SAMPLING_TEMPERATURE,
            model: aiOptions.model,
            apiKey: aiOptions.apiKey,
          })
        );
        (sampled.results || []).forEach((result, position) => {
          const index = resampleIndexes[position];
          if (index === undefined) return;
          const conf = computeConfidence(verdicts[index].verdict, result.verdicts);
          if (conf) confidenceByIndex[index] = conf;
        });
      } catch (error) {
        console.error('[Pipeline] Confidence sampling failed:', error.message);
        warnings.push(`Confidence sampling failed: ${error.message}`);
      }
    }

    // F04 — location check (never fails the analysis). Claims that say something
    // is absent, or name no place, have no location to check.
    const locationByIndex = {};
    const locationIndexes =
      enabled('hallucinationDetectionEnabled') && enabled('locationCheckEnabled')
        ? verdicts.map((v, i) => (v.anatomical_region ? i : -1)).filter((i) => i >= 0)
        : [];
    if (locationIndexes.length > 0) {
      try {
        const checked = await runWithRestart('checkLocations', () =>
          checkLocations(
            getImageUrl(analysis),
            locationIndexes.map((i) => ({ text: verdicts[i].text, anatomical_region: verdicts[i].anatomical_region })),
            aiOptions
          )
        );
        (checked.results || []).forEach((result, position) => {
          const index = locationIndexes[position];
          if (index !== undefined) locationByIndex[index] = mapLocationCheck(result);
        });
      } catch (error) {
        console.error('[Pipeline] Location check failed:', error.message);
        warnings.push(`Location check failed: ${error.message}`);
      }
    }

    // Map verdicts to the claim schema format
    analysis.claims = verdicts.map((v, index) => {
      const conf = confidenceByIndex[index] || null;
      return {
        text: v.text,
        anatomicalRegion: v.anatomical_region || null,
        verdict: v.verdict,
        riskScore: v.risk_score,
        confidence: conf ? conf.confidence : null,
        confidenceInterval: conf ? conf.interval : null,
        confidenceSamples: conf ? conf.samples : null,
        flaggedBy: v.verdict === 'hallucinated' ? 'stage2' : null,
        explanation: v.explanation || null,
        locationCheck: locationByIndex[index] || null,
        boundingBox: v.bounding_box
          ? {
              x: v.bounding_box.x,
              y: v.bounding_box.y,
              width: v.bounding_box.width,
              height: v.bounding_box.height,
            }
          : { x: null, y: null, width: null, height: null },
      };
    });
    await analysis.save();

    // --- Step 3: Check consistency ---
    await setStatus(analysis, 'checking_consistency');

    let violations = [];
    if (enabled('consistencyCheckEnabled')) {
      if (consistencyMode === 'sections' || consistencyMode === 'both') {
        const consistencyResult = await runWithRestart('checkConsistency', () =>
          checkConsistency(reportText, aiOptions)
        );
        violations = violations.concat(mapSectionViolations(consistencyResult.violations));
      }
      if ((consistencyMode === 'pairwise' || consistencyMode === 'both') && verdicts.length >= 2) {
        const pairwiseResult = await runWithRestart('checkPairwiseConsistency', () =>
          checkPairwiseConsistency(
            verdicts,
            {
              passes: config.consistencyPasses || 1,
              minVotes: config.consistencyMinVotes || 1,
              sameRegionOnly: !!config.pairwiseSameRegionOnly,
            },
            aiOptions
          )
        );
        violations = violations.concat(mapPairwiseViolations(pairwiseResult.violations));
        analysis.pipelineMeta.pairsChecked = pairwiseResult.pairs_checked ?? null;
        analysis.pipelineMeta.pairsTotal = pairwiseResult.pairs_total ?? null;
        if (pairwiseResult.truncated) {
          warnings.push(
            `Pairwise check compared ${pairwiseResult.pairs_checked} of ${pairwiseResult.pairs_total} claim pairs.`
          );
        }
        if (pairwiseResult.failed_checks) {
          warnings.push(`${pairwiseResult.failed_checks} pairwise checks returned no usable answer.`);
        }
      }
    }

    analysis.consistencyViolations = violations;
    analysis.detectionSource = buildDetectionSource(analysis.claims, violations);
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
    analysis.pipelineMeta.warnings = warnings;
    analysis.pipelineMeta.completedAt = new Date();
    await setStatus(analysis, 'complete');

    if (notifyUser) {
      await notify(
        analysis.user,
        'analysis_complete',
        `Your analysis is complete. Reliability score: ${analysis.reliabilityScore ?? '—'}.`,
        `/results/${analysis._id}`
      );
    }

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
      if (notifyUser) {
        await notify(
          analysis.user,
          'analysis_failed',
          'Your analysis could not be completed. Open it to see the error and try again.',
          `/processing/${analysis._id}`
        );
      }
    }

    throw error;
  }
};

module.exports = {
  runPipeline,
  computeReliabilityScore,
  selectFlaggedClaims,
  splitIntoSentenceClaims,
  normalizeVerdicts,
  selectClaimsForResampling,
  computeConfidence,
  mapSectionViolations,
  mapPairwiseViolations,
  buildDetectionSource,
};
