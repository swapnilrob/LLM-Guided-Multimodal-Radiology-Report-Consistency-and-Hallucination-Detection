"""
Helpers shared by the evaluation scripts (run them from the evaluation/ folder).

- where the results of each run are stored (--run-id, Code Fix Guide 4.2)
- the report-level "was it flagged?" rule used by every scorer
- Wilson score intervals (the same method as Chapter 7 of the P2 report)
- Mann–Whitney U with rank-biserial effect size (Code Fix Guide 4.1)
- text helpers for the correction-quality metrics (Code Fix Guide Part 2)
"""

import difflib
import json
import math
import re
from pathlib import Path

SUBSET_DIR = Path("data/subset")
DEFAULT_GT_FILE = SUBSET_DIR / "ground_truth.csv"
BALANCED_GT_FILE = SUBSET_DIR / "ground_truth_balanced.csv"
RUNS_DIR = SUBSET_DIR / "runs"
CORRUPTION_TYPES = ["negation", "anatomy_swap", "fabrication", "contradiction"]


# ── Result files ────────────────────────────────────────────────────


def results_path(run_id=None):
    """No run id → the original P2 file (data/subset/pipeline_results.json)."""
    if not run_id:
        return SUBSET_DIR / "pipeline_results.json"
    safe = re.sub(r"[^A-Za-z0-9_.-]", "_", str(run_id))
    return RUNS_DIR / f"pipeline_results_{safe}.json"


def meta_path(run_id=None):
    path = results_path(run_id)
    return path.with_name(path.stem + ".meta.json")


def output_suffix(run_id=None):
    if not run_id:
        return ""
    return "_" + re.sub(r"[^A-Za-z0-9_.-]", "_", str(run_id))


def load_results(run_id=None):
    path = results_path(run_id)
    if not path.exists():
        raise FileNotFoundError(f"Results file not found: {path}")
    with open(path, encoding="utf-8") as f:
        return json.load(f)


def save_json(path, data):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".tmp")
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(data, f, indent=2, ensure_ascii=False)
    tmp.replace(path)  # never leaves a half-written results file


def as_bool(value):
    """ground_truth.csv stores booleans as True/False or 'True'/'False'."""
    if isinstance(value, str):
        return value.strip().lower() in ("true", "1", "yes")
    return bool(value)


# ── Detection rule (same as the P2 evaluation) ──────────────────────


def pipeline_flagged(record, corruption_type):
    """
    A report counts as flagged when at least one claim is hallucinated.
    For contradiction-type samples a consistency violation also counts.
    (Clean samples have corruption_type 'none', so for them only Stage 2 counts —
    exactly the rule used for the P2 numbers.)
    """
    has_hallucination = (record.get("num_hallucinated") or 0) > 0
    has_violation = (record.get("num_violations") or 0) > 0
    if corruption_type == "contradiction":
        return has_hallucination or has_violation
    return has_hallucination


def pipeline_flagged_any(record):
    """Stricter alternative: any Stage 2 OR Stage 4 flag counts, for every sample."""
    return (record.get("num_hallucinated") or 0) > 0 or (record.get("num_violations") or 0) > 0


def attribution_of(record):
    """'stage2' | 'stage4' | 'both' | 'none' — from the backend, or rebuilt from counts."""
    source = record.get("detection_source") or {}
    if source.get("attribution"):
        return source["attribution"]
    s2 = (record.get("num_hallucinated") or 0) > 0
    s4 = (record.get("num_violations") or 0) > 0
    if s2 and s4:
        return "both"
    if s2:
        return "stage2"
    if s4:
        return "stage4"
    return "none"


# ── Statistics ──────────────────────────────────────────────────────


def wilson(successes, n, z=1.96):
    """95% Wilson score interval → (low, high); (nan, nan) when n == 0."""
    if n <= 0:
        return (float("nan"), float("nan"))
    p = successes / n
    z2 = z * z
    denom = 1 + z2 / n
    centre = (p + z2 / (2 * n)) / denom
    margin = z * math.sqrt(p * (1 - p) / n + z2 / (4 * n * n)) / denom
    return (max(0.0, centre - margin), min(1.0, centre + margin))


def _rank(values):
    """Average ranks (1-based), ties share the mean rank."""
    order = sorted(range(len(values)), key=lambda i: values[i])
    ranks = [0.0] * len(values)
    i = 0
    while i < len(order):
        j = i
        while j + 1 < len(order) and values[order[j + 1]] == values[order[i]]:
            j += 1
        mean_rank = (i + j) / 2 + 1
        for k in range(i, j + 1):
            ranks[order[k]] = mean_rank
        i = j + 1
    return ranks


def mann_whitney_greater(x, y):
    """
    One-sided Mann–Whitney U test (H1: x tends to be larger than y).
    Uses scipy when installed; otherwise the normal approximation with tie
    correction (very close to scipy for n ≥ 20).
    Returns (U, p_value, rank_biserial) where rank_biserial = 2U/(n1·n2) − 1,
    i.e. positive when x is larger. (Equivalently 1 − 2·U_y/(n1·n2).)
    """
    x = [float(v) for v in x]
    y = [float(v) for v in y]
    n1, n2 = len(x), len(y)
    if n1 == 0 or n2 == 0:
        return (float("nan"), float("nan"), float("nan"))

    try:
        from scipy.stats import mannwhitneyu  # type: ignore

        u, p = mannwhitneyu(x, y, alternative="greater")
        u = float(u)
        p = float(p)
    except ImportError:
        ranks = _rank(x + y)
        r1 = sum(ranks[:n1])
        u = r1 - n1 * (n1 + 1) / 2
        n = n1 + n2
        counts = {}
        for v in x + y:
            counts[v] = counts.get(v, 0) + 1
        tie_term = sum(t ** 3 - t for t in counts.values())
        sigma = math.sqrt(n1 * n2 / 12 * ((n + 1) - tie_term / (n * (n - 1))))
        if sigma == 0:
            p = float("nan")
        else:
            z = (u - n1 * n2 / 2 - 0.5) / sigma  # continuity correction
            p = 0.5 * math.erfc(z / math.sqrt(2))

    effect = 2 * u / (n1 * n2) - 1
    return (u, p, effect)


def effect_label(r):
    r = abs(r)
    if r < 0.1:
        return "negligible"
    if r < 0.3:
        return "small"
    if r < 0.5:
        return "moderate"
    return "large"


# ── Text helpers for correction quality ─────────────────────────────


def normalize_text(text):
    text = "" if text is None else str(text)
    text = text.lower()
    text = re.sub(r"\s+", " ", text)
    return text.strip()


def similarity(a, b):
    """difflib ratio on normalised text, 0–1 (no extra dependencies)."""
    return difflib.SequenceMatcher(None, normalize_text(a), normalize_text(b)).ratio()


def injected_span(original, submitted, context_words=2):
    """
    The text the corruption put into the report: the words of `submitted` that
    are not in `original`, plus up to `context_words` words on each side from
    the same sentence. Used when the ground truth has no injected_text column
    (the P2 ground_truth.csv). Returns '' when the two texts are identical.
    """
    a = normalize_text(original).split(" ")
    b = normalize_text(submitted).split(" ")
    ends_sentence = lambda token: token.endswith((".", "!", "?", ":"))  # noqa: E731
    matcher = difflib.SequenceMatcher(None, a, b, autojunk=False)
    spans = []
    for tag, _i1, _i2, j1, j2 in matcher.get_opcodes():
        if tag not in ("replace", "insert"):
            continue
        start = j1
        while start > 0 and j1 - start < context_words and not ends_sentence(b[start - 1]):
            start -= 1
        end = j2
        while end < len(b) and end - j2 < context_words and not ends_sentence(b[end - 1]):
            end += 1
        spans.append(" ".join(b[start:end]))
    return " ... ".join(spans)


def span_present(span, text):
    """True if every '...'-separated piece of the span still appears in text."""
    if not span:
        return False
    target = normalize_text(text)
    pieces = [normalize_text(p) for p in span.split("...") if normalize_text(p)]
    return bool(pieces) and all(piece in target for piece in pieces)
