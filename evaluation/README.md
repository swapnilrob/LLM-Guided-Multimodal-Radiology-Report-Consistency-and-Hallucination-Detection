# Evaluation

Scripts that send IU-Xray samples through the running system (backend API → AI
service) and score the results. Run every command from this `evaluation/`
folder, inside a virtual environment:

```powershell
cd evaluation
python -m venv venv
venv\Scripts\activate            # macOS/Linux: source venv/bin/activate
pip install -r requirements.txt
```

## Files

| Script | What it does |
|---|---|
| `select_subset.py`, `prepare_images.py` | Build the 200-sample subset and the resized images (unchanged) |
| `build_ground_truth.py` | **P2 ground truth** — kept unchanged so the P2 numbers stay reproducible |
| `build_ground_truth_balanced.py` | Balanced ground truth (25 per corruption type, most-constrained type assigned first, injected text recorded) → `data/subset/ground_truth_balanced.csv` |
| `run_pipeline.py` | Sends samples to the API and saves one record per sample, including original / submitted / corrected report, per-stage attribution, confidence and the pipeline settings |
| `score_results.py` | Precision, recall, F1, accuracy with Wilson intervals; detection by type; attribution; reliability-score SD, Mann–Whitney U and rank-biserial effect size; mean ± SD across runs |
| `score_corrections.py` | Hallucination removal rate, content preservation, over-correction rate; `--review 10` prints drafts for a hand check |
| `generate_charts.py` | The four thesis charts (`--run-id` for a named run) |
| `eval_utils.py` | Shared helpers (file paths, detection rule, statistics) |

## What is committed (E2)

`data/subset/ground_truth.csv`, `data/subset/ground_truth_balanced.csv`,
`data/subset/pipeline_results.json` and `data/subset/runs/*.json` are tracked by
git so anyone can recompute the reported numbers. The raw dataset and the
images stay out of git.

## Re-run workflow (Code Fix Guide)

1. **Backend in evaluation mode** — copy `server/.env.evaluation.example` to
   `server/.env.evaluation`, then start the backend with
   `$env:EXTRA_ENV_FILE=".env.evaluation"; node server.js` (PowerShell).
   This raises the upload rate limit for the evaluation account.
2. **Model Config** (Admin → Model Config): choose the consistency mode
   (`Both` for the pairwise run), passes / votes, and confidence sampling.
   The settings are saved with every analysis (`pipelineMeta`).
3. **Balanced test set**: `python scripts/build_ground_truth_balanced.py`
4. **Smoke test on ten samples** and check the JSON field by field:
   `python scripts/run_pipeline.py --run-id smoke --gt-file data/subset/ground_truth_balanced.csv --limit 10`
5. **Fast feedback on contradictions only**:
   `python scripts/run_pipeline.py --run-id contra1 --gt-file data/subset/ground_truth_balanced.csv --only-type contradiction`
6. **Full runs** (three passes for run-to-run variance):
   `python scripts/run_pipeline.py --run-id run1 --gt-file data/subset/ground_truth_balanced.csv` (then `run2`, `run3`)
7. **Score**:
   ```powershell
   python scripts/score_results.py --run-id run1 run2 run3 --gt-file data/subset/ground_truth_balanced.csv
   python scripts/score_corrections.py --run-id run1 --gt-file data/subset/ground_truth_balanced.csv --review 10
   python scripts/generate_charts.py --run-id run1
   ```

`EVAL_EMAIL` and `EVAL_PASSWORD` must be set for `run_pipeline.py`; use an
account without 2FA. Keep the old `pipeline_results.json`: showing how the
numbers moved, and why, is stronger than the new figures alone.

### Note on the P2 contradiction samples

`build_ground_truth.py` replaced the Impression whenever a keyword such as
"effusion" appeared anywhere in the Findings — including negative sentences
like "No pleural effusion." In those cases the new Impression ("No pleural
effusion is identified.") agrees with the Findings, so some P2 "contradiction"
samples contain no contradiction at all. This may explain part of the low
contradiction recall (7/39). The balanced generator only contradicts positive
findings. Check a few P2 contradiction samples by hand before discussing this
in the report.
