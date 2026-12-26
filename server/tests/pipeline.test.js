jest.mock('../services/aiService', () => {
  const actual = jest.requireActual('../services/aiService');
  return {
    ...actual,
    extractClaims: jest.fn(),
    detectHallucinations: jest.fn(),
    resampleVerdicts: jest.fn(),
    checkConsistency: jest.fn(),
    checkPairwiseConsistency: jest.fn(),
    correctReport: jest.fn(),
    getDefaultModel: jest.fn().mockResolvedValue('google/gemma-4-31b-it:free'),
  };
});
jest.mock('../utils/notify', () => ({ notify: jest.fn().mockResolvedValue(null), notifyMany: jest.fn() }));

const ai = require('../services/aiService');
const { notify } = require('../utils/notify');
const Analysis = require('../models/Analysis');
const ModelConfig = require('../models/ModelConfig');
const { encrypt } = require('../utils/encryption');
const {
  runPipeline,
  computeReliabilityScore,
  selectClaimsForResampling,
  computeConfidence,
  buildDetectionSource,
  mapPairwiseViolations,
  normalizeVerdicts,
} = require('../services/pipelineService');
const { objectId } = require('./helpers');

describe('pipeline helpers', () => {
  test('reliability score formula is unchanged', () => {
    const verdicts = [{ verdict: 'supported' }, { verdict: 'uncertain' }, { verdict: 'hallucinated' }];
    expect(computeReliabilityScore(verdicts, 0)).toBe(50);
    expect(computeReliabilityScore(verdicts, 5)).toBe(20); // penalty capped at 30
    expect(computeReliabilityScore([], 0)).toBeNull();
  });

  test('normalizeVerdicts makes model output safe for the schema (L7)', () => {
    const out = normalizeVerdicts([
      { text: ' A. ', verdict: 'Supported', risk_score: '4' },
      { text: '', verdict: 'supported' },
      { text: 'B.', verdict: 'contradicted', risk_score: 250 },
    ]);
    expect(out).toEqual([
      { text: 'A.', verdict: 'supported', risk_score: 4 },
      { text: 'B.', verdict: 'hallucinated', risk_score: 100 },
    ]);
  });

  test('selectClaimsForResampling (F09)', () => {
    const verdicts = [
      { verdict: 'supported', risk_score: 5 },
      { verdict: 'uncertain', risk_score: 50 },
      { verdict: 'hallucinated', risk_score: 65 },
      { verdict: 'hallucinated', risk_score: 95 },
      { verdict: 'supported', risk_score: null },
    ];
    expect(selectClaimsForResampling(verdicts, 'flagged')).toEqual([1, 2, 4]);
    expect(selectClaimsForResampling(verdicts, 'all')).toEqual([0, 1, 2, 3, 4]);
    expect(selectClaimsForResampling(verdicts, 'off')).toEqual([]);
  });

  test('computeConfidence = agreement with a Wilson interval', () => {
    const result = computeConfidence('hallucinated', ['hallucinated', 'Hallucinated', 'uncertain', null, 'hallucinated']);
    expect(result.samples).toBe(4);
    expect(result.confidence).toBe(0.75);
    expect(result.interval.low).toBeLessThan(0.75);
    expect(result.interval.high).toBeGreaterThan(0.75);
    expect(computeConfidence('supported', [null, null])).toBeNull();
  });

  test('buildDetectionSource (Code Fix Guide Part 3)', () => {
    expect(buildDetectionSource([{ verdict: 'hallucinated' }], [])).toEqual({ stage2Flags: 1, stage4Flags: 0, attribution: 'stage2' });
    expect(buildDetectionSource([], [{}])).toEqual({ stage2Flags: 0, stage4Flags: 1, attribution: 'stage4' });
    expect(buildDetectionSource([{ verdict: 'hallucinated' }], [{}]).attribution).toBe('both');
    expect(buildDetectionSource([{ verdict: 'supported' }], []).attribution).toBe('none');
  });

  test('pairwise violations are stored with statement A/B and votes', () => {
    expect(mapPairwiseViolations([{ statement_a: 'A', statement_b: 'B', explanation: 'x', votes: 2 }])).toEqual([
      { findingsSentence: 'A', impressionSentence: 'B', explanation: 'x', source: 'pairwise', votes: 2, flaggedBy: 'stage4' },
    ]);
  });
});

describe('runPipeline smoke test', () => {
  const REPORT = 'Findings: There is a small pleural effusion. Heart size is normal.\n\nImpression: No pleural effusion.';

  const makeAnalysis = () => {
    const doc = new Analysis({
      user: objectId(),
      imageUrl: 'https://example.com/x.png',
      originalReportText: encrypt(REPORT),
      status: 'processing',
    });
    const statuses = [];
    doc.save = jest.fn(async function save() {
      if (statuses[statuses.length - 1] !== this.status) statuses.push(this.status);
      await this.validate(); // schema errors (e.g. a bad verdict) fail the test
      return this;
    });
    return { doc, statuses };
  };

  beforeEach(() => {
    ai.extractClaims.mockResolvedValue({
      claims: [
        { text: 'There is a small pleural effusion.', anatomical_region: 'pleural space' },
        { text: 'Heart size is normal.', anatomical_region: 'heart' },
        { text: 'No pleural effusion.', anatomical_region: 'pleural space' },
      ],
    });
    ai.detectHallucinations.mockResolvedValue({
      verdicts: [
        { text: 'There is a small pleural effusion.', verdict: 'Supported', risk_score: 10, explanation: 'visible' },
        { text: 'Heart size is normal.', verdict: 'supported', risk_score: 5, explanation: 'ok' },
        { text: 'No pleural effusion.', verdict: 'Hallucinated', risk_score: 55, explanation: 'effusion visible', bounding_box: { x: 60, y: 60, width: 20, height: 20 } },
      ],
    });
    ai.resampleVerdicts.mockResolvedValue({
      results: [{ text: 'No pleural effusion.', verdicts: ['hallucinated', 'hallucinated', 'uncertain', 'hallucinated', 'hallucinated'] }],
      samples_completed: 5,
    });
    ai.checkConsistency.mockResolvedValue({ violations: [] });
    ai.checkPairwiseConsistency.mockResolvedValue({
      violations: [{ statement_a: 'There is a small pleural effusion.', statement_b: 'No pleural effusion.', explanation: 'presence vs absence', votes: 1 }],
      pairs_checked: 3,
      pairs_total: 3,
      truncated: false,
      failed_checks: 0,
    });
    ai.correctReport.mockResolvedValue({ corrected_report: 'Findings: There is a small pleural effusion. Heart size is normal.\n\nImpression: Small pleural effusion.' });
  });

  test('runs every stage, stores confidence, attribution and the correction', async () => {
    const { doc, statuses } = makeAnalysis();
    jest.spyOn(Analysis, 'findById').mockResolvedValue(doc);
    jest.spyOn(ModelConfig, 'getConfig').mockResolvedValue({ consistencyMode: 'both', confidenceSampling: 'flagged', confidenceSamples: 5 });

    await runPipeline(doc._id);

    expect(statuses).toEqual([
      'extracting_claims',
      'detecting_hallucinations',
      'checking_consistency',
      'generating_correction',
      'complete',
    ]);
    expect(doc.claims.map((c) => c.verdict)).toEqual(['supported', 'supported', 'hallucinated']);
    expect(doc.claims[2].flaggedBy).toBe('stage2');
    expect(doc.claims[2].confidence).toBe(0.8);
    expect(doc.claims[2].confidenceInterval.low).toBeGreaterThan(0);
    expect(doc.claims[0].confidence).toBeNull();
    // only the low-confidence claim was resampled, at temperature 0.7
    expect(ai.resampleVerdicts.mock.calls[0][1]).toHaveLength(1);
    expect(ai.resampleVerdicts.mock.calls[0][2].temperature).toBe(0.7);

    expect(doc.consistencyViolations).toHaveLength(1);
    expect(doc.consistencyViolations[0].source).toBe('pairwise');
    expect(doc.detectionSource.toObject()).toEqual({ stage2Flags: 1, stage4Flags: 1, attribution: 'both' });
    expect(doc.reliabilityScore).toBe(57); // (100+100+0)/3 = 66.7 − 10
    expect(doc.correctedReportText).toMatch(/Small pleural effusion/);
    expect(doc.pipelineMeta.consistencyMode).toBe('both');
    expect(doc.pipelineMeta.model).toBe('google/gemma-4-31b-it:free');
    expect(doc.pipelineMeta.completedAt).toBeInstanceOf(Date);
    expect(notify).toHaveBeenCalledWith(doc.user, 'analysis_complete', expect.any(String), `/results/${doc._id}`);
  });

  test('default config keeps the original sections-only behaviour', async () => {
    const { doc } = makeAnalysis();
    jest.spyOn(Analysis, 'findById').mockResolvedValue(doc);
    jest.spyOn(ModelConfig, 'getConfig').mockResolvedValue({});
    await runPipeline(doc._id, { notifyUser: false });
    expect(ai.checkConsistency).toHaveBeenCalled();
    expect(ai.checkPairwiseConsistency).not.toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();
  });

  test('a failed confidence sampling step does not fail the analysis', async () => {
    const { doc } = makeAnalysis();
    jest.spyOn(Analysis, 'findById').mockResolvedValue(doc);
    jest.spyOn(ModelConfig, 'getConfig').mockResolvedValue({});
    ai.resampleVerdicts.mockRejectedValue(new Error('AI service error (502)'));
    await runPipeline(doc._id);
    expect(doc.status).toBe('complete');
    expect(doc.claims[2].confidence).toBeNull();
    expect(doc.pipelineMeta.warnings[0]).toMatch(/Confidence sampling failed/);
  });

  test('a failing stage marks the analysis as failed', async () => {
    const { doc } = makeAnalysis();
    jest.spyOn(Analysis, 'findById').mockResolvedValue(doc);
    jest.spyOn(ModelConfig, 'getConfig').mockResolvedValue({});
    ai.detectHallucinations.mockRejectedValue(new Error('AI service error (422)'));
    await expect(runPipeline(doc._id)).rejects.toThrow('422');
    expect(doc.status).toBe('failed');
    expect(doc.errorMessage).toMatch(/422/);
    expect(notify).toHaveBeenCalledWith(doc.user, 'analysis_failed', expect.any(String), `/processing/${doc._id}`);
  });
});
