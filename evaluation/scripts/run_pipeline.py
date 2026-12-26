"""
Send the evaluation samples through the backend API and save the raw results.
Saves after every sample so progress is never lost, and resumes where it
stopped if interrupted.

Run from the evaluation/ folder:

    python scripts/run_pipeline.py                         # P2 behaviour → data/subset/pipeline_results.json
    python scripts/run_pipeline.py --run-id run1 --gt-file data/subset/ground_truth_balanced.csv
    python scripts/run_pipeline.py --run-id contra1 --only-type contradiction
    python scripts/run_pipeline.py --run-id smoke --limit 10

Login comes from the EVAL_EMAIL and EVAL_PASSWORD environment variables.

Per sample the record now also keeps (E1, Code Fix Guide 2.2, 3, 4.1):
original_report, submitted_report, corruption_type, corruption_detail,
injected_text, corrected_report, per-claim stage attribution and confidence,
violation sources, detection_source and the pipeline settings used.
"""

import argparse
import os
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

import pandas as pd
import requests

sys.path.insert(0, str(Path(__file__).resolve().parent))
from eval_utils import (  # noqa: E402
    CORRUPTION_TYPES,
    DEFAULT_GT_FILE,
    as_bool,
    load_results,
    meta_path,
    results_path,
    save_json,
)

# ── Configuration ───────────────────────────────────────────────────

API_BASE = os.environ.get("EVAL_API_BASE", "http://localhost:5000/api").rstrip("/")
AI_SERVICE = os.environ.get("EVAL_AI_SERVICE", "http://localhost:8000").rstrip("/")

DELAY_BETWEEN_SAMPLES = float(os.environ.get("EVAL_DELAY_SECONDS", 5))  # between submissions
POLL_INTERVAL = float(os.environ.get("EVAL_POLL_SECONDS", 10))           # between status checks
MAX_POLL_ATTEMPTS = int(os.environ.get("EVAL_MAX_POLLS", 150))           # 150 × 10 s = 25 min per sample
REQUEST_TIMEOUT = 60


# ── Helper functions ────────────────────────────────────────────────

class TokenManager:
    """Manages the JWT access token; logs in again on 401."""

    def __init__(self, email, password):
        self.email = email
        self.password = password
        self.token = None
        self.login()

    def login(self):
        print("Logging in...")
        resp = requests.post(
            f"{API_BASE}/auth/login",
            json={"email": self.email, "password": self.password},
            timeout=REQUEST_TIMEOUT,
        )
        if resp.status_code == 429:
            wait = retry_after_seconds(resp, default=60)
            print(f"  Login rate-limited, waiting {wait}s...")
            time.sleep(wait)
            return self.login()
        if resp.status_code != 200:
            print(f"Login failed: {resp.status_code}")
            print(resp.text)
            sys.exit(1)

        data = resp.json()
        if data.get("twoFactorRequired"):
            sys.exit("This account has 2FA switched on. Use an evaluation account without 2FA.")
        token = data.get("accessToken") or data.get("token") or data.get("access_token")
        if not token:
            print(f"Login succeeded but no token found. Keys: {list(data.keys())}")
            sys.exit(1)

        self.token = token
        print("Login successful")

    def get_headers(self):
        return {"Authorization": f"Bearer {self.token}"}

    def refresh(self):
        print("  Refreshing token...")
        self.login()


def retry_after_seconds(resp, default=60):
    """Seconds to wait after HTTP 429 (Retry-After or RateLimit-Reset headers)."""
    for header in ("Retry-After", "RateLimit-Reset"):
        value = resp.headers.get(header)
        if value:
            try:
                return max(1, int(float(value)))
            except ValueError:
                pass
    return default


def submit_analysis(token_mgr, image_path, report_text):
    """Submit an image + report. Re-logs in once on 401, waits on 429."""
    attempt = 0
    while attempt < 6:
        attempt += 1
        with open(image_path, "rb") as img_file:
            files = {"image": (Path(image_path).name, img_file, "image/png")}
            data = {"reportText": report_text}
            resp = requests.post(
                f"{API_BASE}/analyses",
                headers=token_mgr.get_headers(),
                files=files,
                data=data,
                timeout=REQUEST_TIMEOUT,
            )

        if resp.status_code == 401:
            token_mgr.refresh()
            continue

        if resp.status_code == 429:
            wait = retry_after_seconds(resp)
            print(f"  Upload rate limit reached — waiting {wait}s "
                  "(raise RATE_LIMIT_ANALYSIS_MAX in server/.env.evaluation)")
            time.sleep(wait)
            continue

        if resp.status_code not in (200, 201):
            return None, f"Submit failed: {resp.status_code} — {resp.text[:200]}"

        result = resp.json()
        analysis = result.get("analysis") or {}
        analysis_id = analysis.get("_id") or analysis.get("id") or result.get("analysisId")
        if not analysis_id:
            return None, f"No analysis ID in response. Keys: {list(result.keys())}"
        return str(analysis_id), None

    return None, "Submit failed after several retries"


def poll_until_done(token_mgr, analysis_id):
    """Poll the analysis endpoint until status is 'complete' or 'failed'."""
    url = f"{API_BASE}/analyses/{analysis_id}"

    for attempt in range(MAX_POLL_ATTEMPTS):
        try:
            resp = requests.get(url, headers=token_mgr.get_headers(), timeout=REQUEST_TIMEOUT)
        except requests.RequestException as error:
            print(f"    (network error while polling: {error}; retrying)")
            time.sleep(POLL_INTERVAL)
            continue

        if resp.status_code == 401:
            token_mgr.refresh()
            resp = requests.get(url, headers=token_mgr.get_headers(), timeout=REQUEST_TIMEOUT)
        if resp.status_code == 429:
            time.sleep(retry_after_seconds(resp, default=30))
            continue
        if resp.status_code != 200:
            return None, f"Poll failed: {resp.status_code}"

        data = resp.json()
        analysis = data.get("analysis", data)
        status = analysis.get("status", "unknown")

        if status in ("complete", "completed"):
            return analysis, None
        if status == "failed":
            return None, f"Pipeline failed: {analysis.get('errorMessage') or 'Unknown error'}"

        if attempt % 6 == 0:
            print(f"    ...still processing (status: {status}, {int(attempt * POLL_INTERVAL)}s elapsed)")
        time.sleep(POLL_INTERVAL)

    return None, f"Timed out after {int(MAX_POLL_ATTEMPTS * POLL_INTERVAL)}s"


def extract_record(analysis):
    """Pull every field the scorers need from a completed analysis."""
    claims = analysis.get("claims", []) or []

    claim_data = []
    for c in claims:
        claim_data.append({
            "claim_text": c.get("text", ""),
            "verdict": (c.get("verdict") or "unknown").lower(),
            "risk_score": c.get("riskScore"),
            "confidence": c.get("confidence"),
            "confidence_interval": c.get("confidenceInterval"),
            "confidence_samples": c.get("confidenceSamples"),
            "flagged_by": c.get("flaggedBy"),
            "explanation": c.get("explanation", ""),
            "region": c.get("anatomicalRegion", ""),
        })

    violations = []
    for v in analysis.get("consistencyViolations", []) or []:
        violations.append({
            "findings_sentence": v.get("findingsSentence"),
            "impression_sentence": v.get("impressionSentence"),
            "explanation": v.get("explanation"),
            "source": v.get("source", "sections"),
            "votes": v.get("votes"),
            "flagged_by": v.get("flaggedBy", "stage4"),
        })

    return {
        "claims": claim_data,
        "num_claims": len(claim_data),
        "num_hallucinated": sum(1 for c in claim_data if c["verdict"] == "hallucinated"),
        "num_uncertain": sum(1 for c in claim_data if c["verdict"] == "uncertain"),
        "num_supported": sum(1 for c in claim_data if c["verdict"] in ("supported", "verified")),
        "consistency_violations": violations,
        "num_violations": len(violations),
        "num_violations_sections": sum(1 for v in violations if v["source"] == "sections"),
        "num_violations_pairwise": sum(1 for v in violations if v["source"] == "pairwise"),
        "reliability_score": analysis.get("reliabilityScore"),
        "corrected_report": analysis.get("correctedReportText"),
        "detection_source": analysis.get("detectionSource"),
        "pipeline_meta": analysis.get("pipelineMeta"),
    }


def original_report_text(row):
    return f"Findings: {row['original_findings']}\n\nImpression: {row['original_impression']}"


def sample_fields(row):
    """Reference texts from the ground truth (needed to score corrections)."""
    injected = row.get("injected_text") if "injected_text" in row else None
    if isinstance(injected, float):  # NaN from pandas
        injected = None
    return {
        "is_corrupted": as_bool(row["is_corrupted"]),
        "corruption_type": row["corruption_type"],
        "corruption_detail": row.get("corruption_detail") if isinstance(row.get("corruption_detail"), str) else "",
        "injected_text": injected,
        "original_report": original_report_text(row),
        "submitted_report": row["corrupted_report_text"],
    }


def ai_service_model():
    try:
        return requests.get(f"{AI_SERVICE}/health", timeout=5).json().get("model")
    except (requests.RequestException, ValueError):
        return None


# ── Main ────────────────────────────────────────────────────────────

def parse_args():
    parser = argparse.ArgumentParser(description="Run the evaluation samples through the pipeline.")
    parser.add_argument("--run-id", default=None,
                        help="Name of this run; results go to data/subset/runs/pipeline_results_<run-id>.json")
    parser.add_argument("--gt-file", default=str(DEFAULT_GT_FILE),
                        help="Ground-truth CSV (default: data/subset/ground_truth.csv)")
    parser.add_argument("--only-type", choices=CORRUPTION_TYPES + ["none"], default=None,
                        help="Only run samples of this corruption type (none = clean samples)")
    parser.add_argument("--limit", type=int, default=None, help="Run at most this many samples")
    parser.add_argument("--sample-ids", default=None,
                        help="Comma-separated sample ids to run (e.g. a stratified subset)")
    parser.add_argument("--retry-failed", action="store_true",
                        help="Run again the samples whose earlier attempt failed")
    return parser.parse_args()


def main():
    args = parse_args()

    email = os.environ.get("EVAL_EMAIL")
    password = os.environ.get("EVAL_PASSWORD")
    if not email or not password:
        sys.exit("Set EVAL_EMAIL and EVAL_PASSWORD before running this script.")

    gt = pd.read_csv(args.gt_file)
    print(f"Loaded {len(gt)} samples from {args.gt_file}")
    if args.only_type:
        gt = gt[gt["corruption_type"] == args.only_type]
    if args.sample_ids:
        wanted = {s.strip() for s in args.sample_ids.split(",") if s.strip()}
        gt = gt[gt["sample_id"].isin(wanted)]
    if args.limit:
        gt = gt.head(args.limit)
    print(f"Samples selected for this run: {len(gt)}")

    try:
        requests.get(f"{API_BASE}/health", timeout=5)
    except requests.RequestException:
        sys.exit(f"ERROR: Backend not reachable at {API_BASE}")
    model = ai_service_model()
    if model is None:
        sys.exit(f"ERROR: AI service not reachable at {AI_SERVICE}")
    print(f"Both services are running ✓  (AI service default model: {model})")

    token_mgr = TokenManager(email, password)

    out_file = results_path(args.run_id)
    try:
        results = load_results(args.run_id)
    except FileNotFoundError:
        results = {}
    if results:
        print(f"Resuming: {len(results)} samples already in {out_file}")

    meta = {
        "run_id": args.run_id,
        "gt_file": str(args.gt_file),
        "ai_service_default_model": model,
        "api_base": API_BASE,
        "filters": {"only_type": args.only_type, "limit": args.limit, "sample_ids": args.sample_ids},
        "started_at": datetime.now(timezone.utc).isoformat(),
    }
    save_json(meta_path(args.run_id), meta)

    start_time = datetime.now()
    total = len(gt)

    for position, (_, row) in enumerate(gt.iterrows(), start=1):
        sample_id = row["sample_id"]
        previous = results.get(sample_id)
        if previous and (previous.get("status") == "complete" or not args.retry_failed):
            continue

        print(f"\n[{position}/{total}] {sample_id} "
              f"(corrupted={row['is_corrupted']}, type={row['corruption_type']})")

        base = {"sample_id": sample_id, "run_id": args.run_id, **sample_fields(row)}

        analysis_id, error = submit_analysis(token_mgr, row["image_path"], row["corrupted_report_text"])
        if error:
            print(f"  ERROR submitting: {error}")
            results[sample_id] = {**base, "error": error, "status": "submit_failed"}
            save_json(out_file, results)
            time.sleep(DELAY_BETWEEN_SAMPLES)
            continue

        print(f"  Submitted → analysis ID: {analysis_id}")
        analysis, error = poll_until_done(token_mgr, analysis_id)
        if error:
            print(f"  ERROR: {error}")
            results[sample_id] = {**base, "error": error, "status": "poll_failed", "analysis_id": analysis_id}
            save_json(out_file, results)
            time.sleep(DELAY_BETWEEN_SAMPLES)
            continue

        record = {**base, **extract_record(analysis), "status": "complete", "analysis_id": analysis_id}
        results[sample_id] = record
        save_json(out_file, results)

        print(f"  ✓ Done — {record['num_claims']} claims, "
              f"{record['num_hallucinated']} hallucinated, "
              f"{record['num_violations']} violations, "
              f"reliability={record['reliability_score']}, "
              f"corrected={'yes' if record['corrected_report'] else 'no'}")

        time.sleep(DELAY_BETWEEN_SAMPLES)

    meta["finished_at"] = datetime.now(timezone.utc).isoformat()
    save_json(meta_path(args.run_id), meta)

    elapsed = datetime.now() - start_time
    selected = set(gt["sample_id"])
    completed = sum(1 for sid, r in results.items() if sid in selected and r.get("status") == "complete")
    print(f"\n{'=' * 60}")
    print("FINISHED")
    print(f"Total time: {elapsed}")
    print(f"Completed: {completed}/{total}")
    print(f"Failed or missing: {total - completed}")
    print(f"Results saved to: {out_file}")


if __name__ == "__main__":
    main()
