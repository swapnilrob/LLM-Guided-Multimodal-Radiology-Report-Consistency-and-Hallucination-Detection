// F11 — processes the analyses of a batch one after another (a queue), so a
// batch of ten does not fire ten pipelines at the AI provider at once.

const Analysis = require('../models/Analysis');
const Batch = require('../models/Batch');
const { runPipeline } = require('./pipelineService');
const { notify } = require('../utils/notify');

const runBatch = async (batchId) => {
  const batch = await Batch.findById(batchId);
  if (!batch) return null;

  batch.status = 'running';
  await batch.save();

  let complete = 0;
  let failed = 0;

  for (const analysisId of batch.analyses) {
    // Skip analyses that were deleted or already processed
    // eslint-disable-next-line no-await-in-loop
    const exists = await Analysis.exists({ _id: analysisId, status: 'processing' });
    if (!exists) continue;
    try {
      // eslint-disable-next-line no-await-in-loop
      await runPipeline(analysisId, { notifyUser: false });
      complete += 1;
    } catch (error) {
      failed += 1;
      console.error(`[Batch] Analysis ${analysisId} failed:`, error.message);
    }
  }

  batch.status = 'complete';
  batch.completedAt = new Date();
  await batch.save();

  const label = batch.name ? `"${batch.name}"` : 'Your batch';
  await notify(
    batch.user,
    'batch_complete',
    `${label} is finished: ${complete} of ${batch.totalItems} analyses complete${failed ? `, ${failed} failed` : ''}.`,
    `/batch/${batch._id}`
  );

  return { complete, failed };
};

module.exports = { runBatch };
