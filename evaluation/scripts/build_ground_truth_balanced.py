"""
Build a BALANCED ground truth (Code Fix Guide Part 5).

The P2 ground truth (build_ground_truth.py, kept unchanged so the P2 numbers
stay reproducible) assigned corruption types opportunistically and ended with
39 contradiction / 32 fabrication / 28 negation / 1 anatomy swap.

This script:
  1. decides the target first (default 25 of each type),
  2. checks which reports are eligible for each type,
  3. assigns the MOST-CONSTRAINED type first (fewest eligible reports), so the
     rare anatomy-swap candidates are not used up by other types,
  4. records the exact injected text, so correction quality can be scored.

It also fixes a labelling problem found in the old contradiction generator:
it replaced the Impression whenever a keyword such as "effusion" appeared in
Findings — even in "No pleural effusion." — so the new Impression ("No pleural
effusion is identified.") often agreed with the Findings instead of
contradicting them. Here a contradiction is only built from a POSITIVE
(non-negated) finding sentence.

Run from the evaluation/ folder (needs data/subset/subset.csv with image_path,
i.e. after select_subset.py and prepare_images.py):

    python scripts/build_ground_truth_balanced.py
    python scripts/build_ground_truth_balanced.py --per-type 25 --seed 42
"""

import argparse
import random
import re
import sys
from pathlib import Path

import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parent))
from eval_utils import BALANCED_GT_FILE, SUBSET_DIR, injected_span  # noqa: E402

TYPES = ["negation", "anatomy_swap", "fabrication", "contradiction"]

# ── Negation: a negative finding becomes a positive one ─────────────
# (the generic "No X" → "a X" last resort of the old script is left out: it
# produced ungrammatical sentences such as "a acute")
NEGATION_PATTERNS = [
    (r"\b[Nn]o\s+(pleural effusion)", r"a small \1"),
    (r"\b[Nn]o\s+(focal consolidation)", r"a \1"),
    (r"\b[Nn]o\s+(pneumothorax)", r"a small \1"),
    (r"\b[Nn]o\s+(pulmonary edema)", r"mild \1"),
    (r"\b[Nn]o\s+(acute\s+\w+\s+abnormality)", r"\1"),
    (r"\b[Nn]o\s+(acute\s+\w+\s+disease)", r"\1"),
    (r"\b[Nn]o\s+(infiltrate)s?\b", r"an \1"),
    (r"\b[Nn]o\s+(opacit(?:y|ies))", r"patchy \1"),
    (r"\bare clear\b", "show patchy opacities"),
    (r"\bis normal\b", "is mildly enlarged"),
    (r"\bwithin normal limits\b", "mildly enlarged"),
    (r"\bis unremarkable\b", "shows mild abnormality"),
    (r"\b[Nn]o evidence of\b", "evidence of"),
]


def _replace_keep_case(pattern, replacement, text):
    """
    Replace the first match and give the new text the same first-letter case
    as the text it replaces, so "No effusion." at the start of a sentence becomes
    "A small effusion." and not "a small effusion." (a lowercase sentence start
    is an artefact the model could notice).
    """
    match = re.search(pattern, text)
    if not match:
        return None
    new = match.expand(replacement)
    first = match.group(0)[:1]
    if new and first.isupper():
        new = new[0].upper() + new[1:]
    elif new and first.islower():
        new = new[0].lower() + new[1:]
    return text[: match.start()] + new + text[match.end():]


def flip_negation(findings):
    for pattern, replacement in NEGATION_PATTERNS:
        new_findings = _replace_keep_case(pattern, replacement, findings)
        if new_findings is not None:
            return new_findings, f"Flipped: '{pattern}' → '{replacement}'"
    return None, None


# ── Anatomy swap: right ↔ left next to an anatomical term ───────────
ANATOMY_CONTEXT = re.compile(
    r"\b(right|left)\s+(lung|lobe|hilum|hilus|hilar|costophrenic|hemidiaphragm|pleural|sided|"
    r"basilar|base|apex|apical|lower|upper|middle|lateral|ventricular|atrial|atrium|ventricle|"
    r"chest|perihilar|midlung|clavicle|rib)",
    re.IGNORECASE,
)


def swap_anatomy(findings):
    match = ANATOMY_CONTEXT.search(findings)
    if not match:
        return None, None
    original_word = match.group(1)
    swapped = "left" if original_word.lower() == "right" else "right"
    if original_word[0].isupper():
        swapped = swapped.capitalize()
    new_findings = findings[: match.start(1)] + swapped + findings[match.end(1):]
    return new_findings, f"Swapped: '{original_word}' → '{swapped}'"


# ── Fabrication: an invented finding is appended ────────────────────
FABRICATIONS = [
    ("pneumothorax", "A small left apical pneumothorax is noted."),
    ("nodule", "There is a 2 cm pulmonary nodule in the right upper lobe."),
    ("effusion", "A moderate right-sided pleural effusion is present."),
    ("consolidation", "There is a left lower lobe consolidation suggestive of pneumonia."),
    ("mediastin", "Widening of the mediastinum is noted."),
    ("emphysema", "There is subcutaneous emphysema in the left chest wall."),
    ("pericardial", "A large pericardial effusion is present."),
    ("lymphadenopathy", "There is bilateral hilar lymphadenopathy."),
    ("atelectasis", "A right middle lobe atelectasis is seen."),
    ("free air", "There is free air under the right hemidiaphragm."),
]


def add_fabrication(findings, rng):
    # Never "invent" something the report already talks about
    options = [sentence for key, sentence in FABRICATIONS if key not in findings.lower()]
    if not options:
        return None, None, None
    chosen = rng.choice(options)
    return findings.rstrip(". ") + ". " + chosen, f"Added: '{chosen}'", chosen


# ── Contradiction: Impression denies a POSITIVE finding ─────────────
NEGATION_CUES = re.compile(
    r"\b(no|not|without|negative for|free of|absent|clear|normal|unremarkable|resolved)\b",
    re.IGNORECASE,
)
CONTRADICTIONS = [
    (r"effusion", "No pleural effusion is identified."),
    (r"opacit|consolidat|infiltrat|airspace disease", "The lungs are clear without focal opacity."),
    (r"cardiomegaly|(heart|cardiac)[^.]{0,30}enlarg|enlarged (heart|cardiac)", "Normal cardiac silhouette."),
    (r"edema", "No pulmonary edema."),
    (r"pneumothorax", "No pneumothorax."),
    (r"nodule|mass|lesion", "No focal pulmonary lesion."),
    (r"atelectas", "No atelectasis."),
    (r"granuloma", "No calcified granuloma."),
    (r"hyperinflat|emphysema|copd", "Normally inflated lungs without emphysema."),
    (r"scoliosis", "No scoliosis."),
    (r"degenerative", "No degenerative changes of the spine."),
]


def _sentences(text):
    return [s.strip() for s in re.split(r"(?<=[.!?])\s+", text) if s.strip()]


def create_contradiction(findings):
    for sentence in _sentences(findings):
        if NEGATION_CUES.search(sentence):
            continue  # a negative or normal sentence cannot be contradicted by a denial
        for pattern, new_impression in CONTRADICTIONS:
            if re.search(pattern, sentence, re.IGNORECASE):
                detail = f"Impression replaced to contradict positive finding '{sentence}'"
                return new_impression, detail
    return None, None


def eligible(row, ctype):
    findings = row["findings"]
    if ctype == "negation":
        return flip_negation(findings)[0] is not None
    if ctype == "anatomy_swap":
        return swap_anatomy(findings)[0] is not None
    if ctype == "fabrication":
        return any(key not in findings.lower() for key, _ in FABRICATIONS)
    if ctype == "contradiction":
        return create_contradiction(findings)[0] is not None
    return False


def report(findings, impression):
    return f"Findings: {findings}\n\nImpression: {impression}"


def corrupt(row, ctype, rng):
    findings, impression = row["findings"], row["impression"]
    original = report(findings, impression)
    if ctype == "negation":
        new_findings, detail = flip_negation(findings)
        corrupted = report(new_findings, impression)
        return new_findings, impression, detail, injected_span(original, corrupted)
    if ctype == "anatomy_swap":
        new_findings, detail = swap_anatomy(findings)
        corrupted = report(new_findings, impression)
        return new_findings, impression, detail, injected_span(original, corrupted)
    if ctype == "fabrication":
        new_findings, detail, sentence = add_fabrication(findings, rng)
        return new_findings, impression, detail, sentence
    if ctype == "contradiction":
        new_impression, detail = create_contradiction(findings)
        return findings, new_impression, detail, new_impression
    raise ValueError(ctype)


def main():
    parser = argparse.ArgumentParser(description="Build a balanced ground truth.")
    parser.add_argument("--per-type", type=int, default=25, help="Corrupted samples per type (default 25)")
    parser.add_argument("--clean", type=int, default=None,
                        help="Clean samples (default: as many as corrupted, if available)")
    parser.add_argument("--seed", type=int, default=42)
    parser.add_argument("--out", default=str(BALANCED_GT_FILE))
    args = parser.parse_args()

    rng = random.Random(args.seed)
    subset = pd.read_csv(SUBSET_DIR / "subset.csv")
    for column in ("findings", "impression"):
        subset[column] = subset[column].fillna("").astype(str)
    if "image_path" not in subset.columns:
        sys.exit("subset.csv has no image_path column — run prepare_images.py first.")
    print(f"Loaded {len(subset)} samples")

    rows = subset.to_dict("records")
    order = list(range(len(rows)))
    rng.shuffle(order)

    eligibility = {t: [i for i in order if eligible(rows[i], t)] for t in TYPES}
    print("\nEligible reports per type:")
    for t in TYPES:
        print(f"  {t:<15} {len(eligibility[t])}")

    # Most-constrained type first
    type_order = sorted(TYPES, key=lambda t: len(eligibility[t]))
    print(f"\nAssignment order (most constrained first): {', '.join(type_order)}")

    assigned = {}
    for t in type_order:
        taken = 0
        for i in eligibility[t]:
            if taken >= args.per_type:
                break
            if i in assigned:
                continue
            assigned[i] = t
            taken += 1
        if taken < args.per_type:
            print(f"  WARNING: only {taken} reports could be used for {t} (target {args.per_type})")

    n_corrupted = len(assigned)
    n_clean = args.clean if args.clean is not None else n_corrupted
    clean_pool = [i for i in order if i not in assigned]
    if len(clean_pool) < n_clean:
        print(f"  WARNING: only {len(clean_pool)} reports left for the clean group (wanted {n_clean})")
    clean_ids = clean_pool[:n_clean]

    out_rows = []
    for i in clean_ids:
        r = rows[i]
        out_rows.append({
            "sample_id": r["sample_id"],
            "is_corrupted": False,
            "corruption_type": "none",
            "corruption_detail": "",
            "injected_text": "",
            "original_findings": r["findings"],
            "original_impression": r["impression"],
            "corrupted_findings": r["findings"],
            "corrupted_impression": r["impression"],
            "corrupted_report_text": report(r["findings"], r["impression"]),
            "image_path": r["image_path"],
            "category": r.get("category", ""),
        })
    for i, ctype in assigned.items():
        r = rows[i]
        new_findings, new_impression, detail, injected = corrupt(r, ctype, rng)
        out_rows.append({
            "sample_id": r["sample_id"],
            "is_corrupted": True,
            "corruption_type": ctype,
            "corruption_detail": detail,
            "injected_text": injected,
            "original_findings": r["findings"],
            "original_impression": r["impression"],
            "corrupted_findings": new_findings,
            "corrupted_impression": new_impression,
            "corrupted_report_text": report(new_findings, new_impression),
            "image_path": r["image_path"],
            "category": r.get("category", ""),
        })

    gt = pd.DataFrame(out_rows).sort_values("sample_id").reset_index(drop=True)
    out = Path(args.out)
    gt.to_csv(out, index=False)

    print(f"\nSaved {out} with {len(gt)} rows")
    print("\nCorruption breakdown:")
    print(gt["corruption_type"].value_counts().to_string())
    if "category" in gt.columns:
        print("\nNormal / abnormal by group:")
        print(pd.crosstab(gt["corruption_type"], gt["category"]).to_string())
    print("\nState in the methodology that the test-set composition changed from the P2 run.")


if __name__ == "__main__":
    main()
