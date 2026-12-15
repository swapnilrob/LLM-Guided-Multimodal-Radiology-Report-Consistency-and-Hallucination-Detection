"""
Compare pipeline results against ground truth.

Outputs precision, recall, F1 and accuracy with 95% Wilson intervals, the
confusion matrix, detection by corruption type, per-stage attribution
(Code Fix Guide Part 3), reliability-score dispersion with a Mann–Whitney U
test and rank-biserial effect size (Part 4.1), and — when several run ids are
given — the mean and SD of each metric across runs (Part 4.2).

Run from the evaluation/ folder:

    python scripts/score_results.py                                  # P2 results file
    python scripts/score_results.py --run-id run1 --gt-file data/subset/ground_truth_balanced.csv
    python scripts/score_results.py --run-id run1 run2 run3 --gt-file data/subset/ground_truth_balanced.csv
"""

import argparse
import statistics
import sys
from pathlib import Path

import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parent))
from eval_utils import (  # noqa: E402
    CORRUPTION_TYPES,
    DEFAULT_GT_FILE,
    SUBSET_DIR,
    as_bool,
    attribution_of,
    effect_label,
    load_results,
    mann_whitney_greater,
    output_suffix,
    pipeline_flagged,
    pipeline_flagged_any,
    wilson,
)


def pct(x):
    return "n/a" if x != x else f"{x:.2%}"  # x != x → NaN


def score_run(gt, results, any_stage=False):
    completed = {k: v for k, v in results.items() if v.get("status") == "complete"}
    details = []
    for _, row in gt.iterrows():
        sid = row["sample_id"]
        if sid not in completed:
            continue
        r = completed[sid]
        is_corrupted = as_bool(row["is_corrupted"])
        ctype = row["corruption_type"]
        flagged = pipeline_flagged_any(r) if any_stage else pipeline_flagged(r, ctype)

        if is_corrupted and flagged:
            outcome = "TP"
        elif is_corrupted:
            outcome = "FN"
        elif flagged:
            outcome = "FP"
        else:
            outcome = "TN"

        details.append({
            "sample_id": sid,
            "is_corrupted": is_corrupted,
            "corruption_type": ctype,
            "pipeline_flagged": flagged,
            "num_hallucinated": r.get("num_hallucinated", 0),
            "num_violations": r.get("num_violations", 0),
            "num_violations_pairwise": r.get("num_violations_pairwise", 0),
            "attribution": attribution_of(r),
            "reliability_score": r.get("reliability_score"),
            "outcome": outcome,
        })
    return pd.DataFrame(details), len(completed)


def metrics_of(df):
    tp = int((df["outcome"] == "TP").sum())
    fp = int((df["outcome"] == "FP").sum())
    tn = int((df["outcome"] == "TN").sum())
    fn = int((df["outcome"] == "FN").sum())
    precision = tp / (tp + fp) if tp + fp else float("nan")
    recall = tp / (tp + fn) if tp + fn else float("nan")
    f1 = 2 * precision * recall / (precision + recall) if tp and (precision + recall) else 0.0
    accuracy = (tp + tn) / len(df) if len(df) else float("nan")
    return {
        "tp": tp, "fp": fp, "tn": tn, "fn": fn,
        "precision": precision, "recall": recall, "f1": f1, "accuracy": accuracy,
        "precision_ci": wilson(tp, tp + fp), "recall_ci": wilson(tp, tp + fn),
        "accuracy_ci": wilson(tp + tn, len(df)),
    }


def print_report(df, m, run_label):
    print("\n" + "=" * 64)
    print(f"REPORT-LEVEL HALLUCINATION DETECTION — {run_label}")
    print("=" * 64)
    print("Confusion Matrix:")
    print("                    Pipeline says     Pipeline says")
    print("                    HALLUCINATED      CLEAN")
    print(f"  Actually corrupt    TP = {m['tp']:<6}       FN = {m['fn']}")
    print(f"  Actually clean      FP = {m['fp']:<6}       TN = {m['tn']}")
    print()
    print(f"  Precision:  {pct(m['precision'])}  95% CI {pct(m['precision_ci'][0])}–{pct(m['precision_ci'][1])}  ({m['tp']}/{m['tp'] + m['fp']})")
    print(f"  Recall:     {pct(m['recall'])}  95% CI {pct(m['recall_ci'][0])}–{pct(m['recall_ci'][1])}  ({m['tp']}/{m['tp'] + m['fn']})")
    print(f"  F1 Score:   {pct(m['f1'])}")
    print(f"  Accuracy:   {pct(m['accuracy'])}  95% CI {pct(m['accuracy_ci'][0])}–{pct(m['accuracy_ci'][1])}")

    corrupted = df[df["is_corrupted"]]
    clean = df[~df["is_corrupted"]]

    print("\nDETECTION RATE BY CORRUPTION TYPE")
    for ctype in CORRUPTION_TYPES:
        subset = corrupted[corrupted["corruption_type"] == ctype]
        if len(subset) == 0:
            continue
        detected = int((subset["outcome"] == "TP").sum())
        low, high = wilson(detected, len(subset))
        print(f"  {ctype:<15} {detected:>3}/{len(subset):<3} ({detected / len(subset):.0%})  95% CI {low:.0%}–{high:.0%}")

    print("\nFALSE ALARM RATE ON CLEAN REPORTS")
    false_alarms = int((clean["outcome"] == "FP").sum())
    if len(clean):
        print(f"  {false_alarms}/{len(clean)} clean reports falsely flagged ({false_alarms / len(clean):.0%})")

    # Code Fix Guide Part 3 — which stage raised the flag, per corruption type
    print("\nPER-STAGE ATTRIBUTION (any flag, by corruption type)")
    table = pd.crosstab(df["corruption_type"], df["attribution"])
    for col in ["stage2", "stage4", "both", "none"]:
        if col not in table.columns:
            table[col] = 0
    print(table[["stage2", "stage4", "both", "none"]].to_string())
    tp_only = df[df["outcome"] == "TP"]
    if len(tp_only):
        print("\n  Detected (TP) samples by attribution:")
        print("  " + tp_only.groupby(["corruption_type", "attribution"]).size().to_string().replace("\n", "\n  "))
    if "num_violations_pairwise" in df and df["num_violations_pairwise"].sum() > 0:
        print(f"\n  Samples with at least one pairwise violation: {(df['num_violations_pairwise'] > 0).sum()}")

    # Code Fix Guide Part 4.1 — dispersion and significance
    print("\nRELIABILITY SCORE COMPARISON")
    clean_scores = clean["reliability_score"].dropna().astype(float)
    corrupted_scores = corrupted["reliability_score"].dropna().astype(float)
    if len(clean_scores) and len(corrupted_scores):
        def describe(series):
            sd = series.std(ddof=1) if len(series) > 1 else float("nan")
            return (f"mean {series.mean():.1f}, SD {sd:.1f}, median {series.median():.1f}, "
                    f"IQR {series.quantile(0.25):.1f}–{series.quantile(0.75):.1f} (n={len(series)})")

        print(f"  Clean reports     — {describe(clean_scores)}")
        print(f"  Corrupted reports — {describe(corrupted_scores)}")
        print(f"  Gap in means: {clean_scores.mean() - corrupted_scores.mean():.1f} points")
        u, p, effect = mann_whitney_greater(clean_scores.tolist(), corrupted_scores.tolist())
        print(f"  Mann–Whitney U (clean > corrupted): U = {u:.1f}, one-sided p = {p:.3g}")
        print(f"  Rank-biserial effect size: {effect:.3f} ({effect_label(effect)})")
    else:
        print("  Not enough scores to compare.")


def main():
    parser = argparse.ArgumentParser(description="Score pipeline results against the ground truth.")
    parser.add_argument("--run-id", nargs="*", default=None,
                        help="One or more run ids (omit for the P2 results file)")
    parser.add_argument("--gt-file", default=str(DEFAULT_GT_FILE))
    parser.add_argument("--any-stage", action="store_true",
                        help="Count a Stage 4 violation as a detection for every corruption type "
                             "(default: the P2 rule — only for contradiction samples)")
    args = parser.parse_args()

    gt = pd.read_csv(args.gt_file)
    run_ids = args.run_id if args.run_id else [None]
    print(f"Ground truth: {len(gt)} samples ({args.gt_file})")
    print("Rule: " + ("any Stage 2 or Stage 4 flag counts" if args.any_stage
                      else "hallucinated claim; consistency violation also counts for contradiction samples"))

    per_run = []
    for run_id in run_ids:
        try:
            results = load_results(run_id)
        except FileNotFoundError as error:
            print(f"\n{error}")
            continue
        df, n_completed = score_run(gt, results, any_stage=args.any_stage)
        label = run_id or "P2 results file"
        print(f"\n{label}: {len(results)} records, {n_completed} completed, {len(df)} matched to the ground truth")
        if df.empty:
            continue
        m = metrics_of(df)
        print_report(df, m, label)
        out = SUBSET_DIR / f"evaluation_results{output_suffix(run_id)}.csv"
        df.to_csv(out, index=False)
        print(f"\nDetailed results saved to {out}")
        per_run.append((label, m))

    # Code Fix Guide Part 4.2 — run-to-run variance
    if len(per_run) > 1:
        print("\n" + "=" * 64)
        print(f"ACROSS {len(per_run)} RUNS (mean ± SD)")
        print("=" * 64)
        for key in ["precision", "recall", "f1", "accuracy"]:
            values = [m[key] for _, m in per_run if m[key] == m[key]]
            if len(values) > 1:
                print(f"  {key:<10} {statistics.mean(values):.2%} ± {statistics.stdev(values):.2%}  "
                      f"(runs: {', '.join(f'{v:.2%}' for v in values)})")

    if per_run:
        label, m = per_run[-1]
        print("\n" + "=" * 64)
        print("COPY THESE NUMBERS INTO YOUR THESIS" + (f" ({label})" if len(per_run) > 1 else ""))
        print("=" * 64)
        print("  Dataset: IU-Xray (Indiana University Chest X-ray)")
        print(f"  Report-level Precision: {m['precision']:.4f}")
        print(f"  Report-level Recall:    {m['recall']:.4f}")
        print(f"  Report-level F1:        {m['f1']:.4f}")
        print(f"  Report-level Accuracy:  {m['accuracy']:.4f}")
        print("  (State the model from the run's .meta.json / pipeline_meta, not from memory.)")


if __name__ == "__main__":
    main()
