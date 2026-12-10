"""
Measure the quality of the corrected drafts (Code Fix Guide Part 2.3, E1).

Needs a results file written by the updated run_pipeline.py (it stores
original_report, submitted_report and corrected_report for every sample).
The P2 results file (pipeline_results.json from before this change) does not
have these fields, so that run cannot be scored — run the pipeline again.

Metrics (similarity = difflib.SequenceMatcher ratio on lower-cased text,
chosen before seeing results; zero extra dependencies):

  Hallucination Removal Rate — of the corrupted reports the pipeline DETECTED,
      how many corrected drafts no longer contain the injected text.
  Content Preservation       — of ALL corrupted reports, how many corrected
      drafts are at least --threshold similar to the original (pre-corruption)
      report. Mean sentence retention is reported alongside.
  Over-correction Rate       — of the CLEAN reports, how many corrected drafts
      differ from the submitted report (similarity below --threshold).

When no corrected draft was produced (nothing was flagged), the submitted
report is the final text.

Run from the evaluation/ folder:

    python scripts/score_corrections.py --run-id run1 --gt-file data/subset/ground_truth_balanced.csv
    python scripts/score_corrections.py --run-id run1 --review 10     # print 10 drafts to check by hand
"""

import argparse
import random
import re
import sys
from pathlib import Path

import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parent))
from eval_utils import (  # noqa: E402
    CORRUPTION_TYPES,
    DEFAULT_GT_FILE,
    SUBSET_DIR,
    as_bool,
    injected_span,
    load_results,
    normalize_text,
    output_suffix,
    pipeline_flagged,
    similarity,
    span_present,
    wilson,
)


def sentences(text):
    text = re.sub(r"^\s*(findings|impression)\s*:\s*", "", str(text or ""), flags=re.I | re.M)
    parts = re.split(r"(?<=[.!?])\s+|\n+", text)
    return [normalize_text(p) for p in parts if len(normalize_text(p)) > 3]


def sentence_retention(original, corrected, skip=""):
    """Share of the original sentences (except the corrupted one) found again in the draft."""
    skip_norm = normalize_text(skip)
    reference = [s for s in sentences(original) if not (skip_norm and s in skip_norm)]
    if not reference:
        return float("nan")
    draft = sentences(corrected)
    kept = 0
    for sentence in reference:
        if any(similarity(sentence, d) >= 0.9 for d in draft):
            kept += 1
    return kept / len(reference)


def count_true(series):
    """Number of entries that are exactly True (None / NaN / False do not count)."""
    return int(sum(1 for value in series if value is True or value == True))  # noqa: E712


def rate_line(name, k, n):
    if n == 0:
        return f"  {name:<28} n/a (no samples)"
    low, high = wilson(k, n)
    return f"  {name:<28} {k}/{n} = {k / n:.1%}  (95% CI {low:.1%}–{high:.1%})"


def main():
    parser = argparse.ArgumentParser(description="Score correction quality.")
    parser.add_argument("--run-id", default=None)
    parser.add_argument("--gt-file", default=str(DEFAULT_GT_FILE))
    parser.add_argument("--threshold", type=float, default=0.95,
                        help="Similarity needed to count as 'unchanged' (default 0.95)")
    parser.add_argument("--review", type=int, default=0,
                        help="Print this many random drafts next to their originals for a hand check")
    parser.add_argument("--seed", type=int, default=42)
    args = parser.parse_args()

    gt = pd.read_csv(args.gt_file).set_index("sample_id")
    results = load_results(args.run_id)
    rows = []
    missing_fields = 0

    for sid, record in results.items():
        if record.get("status") != "complete" or sid not in gt.index:
            continue
        if "submitted_report" not in record or "original_report" not in record:
            missing_fields += 1
            continue
        g = gt.loc[sid]
        is_corrupted = as_bool(g["is_corrupted"])
        ctype = g["corruption_type"]
        submitted = record["submitted_report"]
        original = record["original_report"]
        corrected = record.get("corrected_report")
        final_text = corrected if corrected else submitted

        injected = record.get("injected_text")
        if not injected and is_corrupted:
            injected = injected_span(original, submitted)

        detected = pipeline_flagged(record, ctype)
        removed = (not span_present(injected, final_text)) if is_corrupted and injected else None
        sim_original = similarity(final_text, original)
        sim_submitted = similarity(final_text, submitted)

        rows.append({
            "sample_id": sid,
            "is_corrupted": is_corrupted,
            "corruption_type": ctype,
            "detected": detected,
            "has_corrected_draft": bool(corrected),
            "injected_text": injected or "",
            "removed": removed,
            "similarity_to_original": round(sim_original, 4),
            "similarity_to_submitted": round(sim_submitted, 4),
            "sentence_retention": sentence_retention(original, final_text, injected or "") if is_corrupted else float("nan"),
            "preserved": sim_original >= args.threshold if is_corrupted else None,
            "over_corrected": (sim_submitted < args.threshold) if not is_corrupted else None,
            "original_report": original,
            "submitted_report": submitted,
            "final_report": final_text,
        })

    if missing_fields:
        print(f"WARNING: {missing_fields} completed records have no original/submitted report text "
              "(they come from the old run_pipeline.py) and were skipped.")
    if not rows:
        sys.exit("Nothing to score. Run scripts/run_pipeline.py (updated version) first.")

    df = pd.DataFrame(rows)
    corrupted = df[df["is_corrupted"]]
    detected = corrupted[corrupted["detected"]]
    clean = df[~df["is_corrupted"]]

    print("=" * 64)
    print(f"CORRECTION QUALITY — {args.run_id or 'P2 results file'} (threshold {args.threshold})")
    print("=" * 64)
    removed_detected = count_true(detected["removed"])
    print(rate_line("Hallucination Removal Rate", removed_detected, len(detected)))
    removed_all = count_true(corrupted["removed"])
    print(rate_line("  (over all corrupted)", removed_all, len(corrupted)))
    preserved = count_true(corrupted["preserved"])
    print(rate_line("Content Preservation", preserved, len(corrupted)))
    if len(corrupted):
        print(f"  {'  mean sentence retention':<28} {corrupted['sentence_retention'].mean():.1%}")
        print(f"  {'  mean similarity to original':<28} {corrupted['similarity_to_original'].mean():.3f}")
    over = count_true(clean["over_corrected"])
    print(rate_line("Over-correction Rate", over, len(clean)))
    print(f"  Clean reports with a corrected draft: {int(clean['has_corrected_draft'].sum())}/{len(clean)}")

    print("\nBY CORRUPTION TYPE (detected samples)")
    for ctype in CORRUPTION_TYPES:
        sub = detected[detected["corruption_type"] == ctype]
        if len(sub):
            k = count_true(sub["removed"])
            print(f"  {ctype:<15} removed {k}/{len(sub)} ({k / len(sub):.0%}), "
                  f"mean similarity to original {sub['similarity_to_original'].mean():.3f}")

    out = SUBSET_DIR / f"correction_results{output_suffix(args.run_id)}.csv"
    df.to_csv(out, index=False)
    print(f"\nPer-sample results saved to {out}")

    if args.review:
        rng = random.Random(args.seed)
        pool = df[df["has_corrected_draft"]].to_dict("records")
        picks = rng.sample(pool, min(args.review, len(pool)))
        print("\n" + "=" * 64)
        print(f"HAND CHECK — {len(picks)} random corrected drafts")
        print("=" * 64)
        for item in picks:
            print(f"\n[{item['sample_id']}] type={item['corruption_type']} removed={item['removed']} "
                  f"similarity_to_original={item['similarity_to_original']}")
            if item["injected_text"]:
                print(f"  Injected : {item['injected_text']}")
            print(f"  Original : {item['original_report']}")
            print(f"  Submitted: {item['submitted_report']}")
            print(f"  Corrected: {item['final_report']}")
        print("\nIf your own judgement disagrees with the automatic verdicts, tune --threshold first.")


if __name__ == "__main__":
    main()
