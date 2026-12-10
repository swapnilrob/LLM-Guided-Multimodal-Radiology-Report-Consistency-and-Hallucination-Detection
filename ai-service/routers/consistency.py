import asyncio
import itertools
import os
import re

from fastapi import APIRouter
from pydantic import BaseModel, Field
from routers.llm_client import (
    chat_json,
    is_rate_limit_error,
    resolve_model,
    resolve_temperature,
    to_http_exception,
)

router = APIRouter(prefix="/consistency", tags=["Consistency Checking"])

# Pair checks running at the same time (Code Fix Guide 6.1: about 4, so the
# provider rate limit is not tripped)
PAIRWISE_CONCURRENCY = max(1, int(os.getenv("PAIRWISE_CONCURRENCY", "4")))


# ── Findings vs Impression (original stage 4) ─────────────────────────


class ConsistencyRequest(BaseModel):
    report_text: str
    # Optional overrides from the admin Model Config (sent by the Node pipeline)
    model: str | None = None
    temperature: float | None = Field(default=None, ge=0, le=1)


class Violation(BaseModel):
    findings_sentence: str
    impression_sentence: str
    explanation: str


class ConsistencyResponse(BaseModel):
    is_consistent: bool
    violations: list[Violation]
    violation_count: int


CONSISTENCY_PROMPT = """
You are a radiology report quality expert. You will be given a radiology report
containing Findings and Impression sections.

Your task is to identify LOGICAL CONTRADICTIONS between the Findings and Impression
sections. A contradiction occurs when:
- A finding is mentioned in Findings but omitted or contradicted in Impression
- Impression states something not supported by the Findings
- Severity or laterality differs between the two sections
- A condition is described in one section but negated in the other

Do NOT flag:
- Impression being a shorter summary of Findings (that is normal)
- Minor wording differences that don't change clinical meaning
- Findings containing more detail than Impression (expected behavior)

Return ONLY a valid JSON object in this exact format, with no additional text:
{
  "is_consistent": false,
  "violations": [
    {
      "findings_sentence": "The exact sentence from Findings",
      "impression_sentence": "The exact sentence from Impression that contradicts it",
      "explanation": "Clear explanation of the contradiction"
    }
  ]
}

If the report is consistent (no contradictions), return:
{
  "is_consistent": true,
  "violations": []
}
"""


def _clean_violations(raw):
    cleaned = []
    for item in raw if isinstance(raw, list) else []:
        if not isinstance(item, dict):
            continue
        findings = item.get("findings_sentence")
        impression = item.get("impression_sentence")
        if not isinstance(findings, str) or not isinstance(impression, str):
            continue
        if not findings.strip() or not impression.strip():
            continue
        explanation = item.get("explanation")
        cleaned.append(
            Violation(
                findings_sentence=findings.strip(),
                impression_sentence=impression.strip(),
                explanation=explanation.strip() if isinstance(explanation, str) else "",
            )
        )
    return cleaned


@router.post("/check", response_model=ConsistencyResponse)
def check_consistency(request: ConsistencyRequest):
    try:
        parsed = chat_json(
            messages=[
                {"role": "system", "content": CONSISTENCY_PROMPT},
                {"role": "user", "content": f"Radiology Report:\n{request.report_text}"},
            ],
            model=resolve_model(request.model),
            temperature=resolve_temperature(request.temperature, 0.2),
        )
        violations = _clean_violations(parsed.get("violations", []))
        return ConsistencyResponse(
            is_consistent=len(violations) == 0,
            violations=violations,
            violation_count=len(violations),
        )
    except Exception as error:  # noqa: BLE001
        raise to_http_exception(error, "Consistency check") from error


# ── Pairwise claim comparison (Code Fix Guide Part 6.1 / 6.2) ─────────


class PairClaim(BaseModel):
    text: str
    anatomical_region: str | None = None


class PairwiseRequest(BaseModel):
    claims: list[PairClaim]
    model: str | None = None
    temperature: float | None = Field(default=None, ge=0, le=1)
    # Multi-pass voting: how many prompt wordings to run (1-3) and how many must
    # say "contradiction" for the pair to be flagged (1 = OR-logic, best recall)
    passes: int = Field(default=1, ge=1, le=3)
    min_votes: int = Field(default=1, ge=1, le=3)
    # Only compare claims whose anatomical regions overlap (fewer calls)
    same_region_only: bool = False
    max_pairs: int = Field(default=45, ge=1, le=200)


class PairViolation(BaseModel):
    statement_a: str
    statement_b: str
    explanation: str
    votes: int
    passes: int


class PairwiseResponse(BaseModel):
    is_consistent: bool
    violations: list[PairViolation]
    violation_count: int
    pairs_total: int
    pairs_checked: int
    truncated: bool
    failed_checks: int


_PAIR_JSON_FORMAT = """
Return ONLY a valid JSON object in this exact format, with no additional text:
{"contradiction": true, "explanation": "One sentence explaining why"}
or
{"contradiction": false, "explanation": "One sentence explaining why"}
"""

PAIR_PROMPTS = [
    # 1 — the wording suggested in the Code Fix Guide
    """You check radiology reports for internal contradictions.
You will receive two statements taken from the SAME chest X-ray report.
Question: could both statements be simultaneously true of one chest X-ray?
If they cannot both be true (presence vs absence of the same finding, opposite
laterality, incompatible severity, normal vs abnormal for the same structure),
answer contradiction = true. If both could be true at once, answer false.
Statements about different structures are NOT a contradiction.
""" + _PAIR_JSON_FORMAT,
    # 2 — radiologist peer-review wording
    """You are a senior radiologist peer-reviewing a colleague's chest X-ray report.
Two sentences from the report are shown. Do they contradict each other?
Look especially for: a finding stated in one and negated in the other, left/right
swaps, "normal" versus "enlarged/abnormal" for the same organ, and different
severities for the same finding. Differences in detail or wording are fine.
""" + _PAIR_JSON_FORMAT,
    # 3 — logical implication wording
    """Treat the two statements below as logical propositions about one chest X-ray.
If statement A is true, must statement B be false (or the reverse)? If yes, the
pair is a contradiction. If both can hold at the same time, it is not.
""" + _PAIR_JSON_FORMAT,
]


def _region_words(region):
    if not region:
        return set()
    words = re.findall(r"[a-z]+", region.lower())
    stop = {"the", "of", "and", "left", "right", "bilateral", "upper", "lower", "middle", "space"}
    return {w[:-1] if w.endswith("s") and len(w) > 3 else w for w in words if w not in stop}


def _regions_overlap(a, b):
    words_a, words_b = _region_words(a.anatomical_region), _region_words(b.anatomical_region)
    if not words_a or not words_b:
        return True  # unknown region: keep the pair
    return bool(words_a & words_b)


def build_pairs(claims, same_region_only, max_pairs):
    """All unordered claim pairs; pairs with overlapping regions come first."""
    all_pairs = list(itertools.combinations(range(len(claims)), 2))
    if same_region_only:
        all_pairs = [p for p in all_pairs if _regions_overlap(claims[p[0]], claims[p[1]])]
    all_pairs.sort(key=lambda p: 0 if _regions_overlap(claims[p[0]], claims[p[1]]) else 1)
    total = len(all_pairs)
    return all_pairs[:max_pairs], total


def _as_bool(value):
    if isinstance(value, bool):
        return value
    if isinstance(value, str):
        return value.strip().lower() in ("true", "yes", "1", "contradiction")
    return False


def check_one_pair(statement_a, statement_b, prompt, model, temperature):
    parsed = chat_json(
        messages=[
            {"role": "system", "content": prompt},
            {"role": "user", "content": f"Statement A: {statement_a}\nStatement B: {statement_b}"},
        ],
        model=model,
        temperature=temperature,
    )
    explanation = parsed.get("explanation")
    return _as_bool(parsed.get("contradiction")), explanation if isinstance(explanation, str) else ""


@router.post("/pairwise", response_model=PairwiseResponse)
async def check_pairwise(request: PairwiseRequest):
    claims = [c for c in request.claims if c.text and c.text.strip()]
    pairs, total = build_pairs(claims, request.same_region_only, request.max_pairs)
    passes = request.passes
    min_votes = min(request.min_votes, passes)
    model = resolve_model(request.model)
    temperature = resolve_temperature(request.temperature, 0.0)
    semaphore = asyncio.Semaphore(PAIRWISE_CONCURRENCY)

    async def run(pair, prompt):
        async with semaphore:
            a, b = claims[pair[0]].text, claims[pair[1]].text
            return await asyncio.to_thread(check_one_pair, a, b, prompt, model, temperature)

    jobs = [(pair, PAIR_PROMPTS[k]) for pair in pairs for k in range(passes)]
    outcomes = await asyncio.gather(*[run(pair, prompt) for pair, prompt in jobs], return_exceptions=True)

    # A rate limit anywhere → the whole call returns 429 and the backend retries it
    for outcome in outcomes:
        if isinstance(outcome, BaseException) and is_rate_limit_error(outcome):
            raise to_http_exception(outcome, "Pairwise consistency check")

    votes = {}
    explanations = {}
    failed = 0
    for (pair, _prompt), outcome in zip(jobs, outcomes):
        if isinstance(outcome, BaseException):
            failed += 1
            continue
        is_contradiction, explanation = outcome
        if is_contradiction:
            votes[pair] = votes.get(pair, 0) + 1
            explanations.setdefault(pair, explanation)

    if jobs and failed == len(jobs):
        first_error = next(o for o in outcomes if isinstance(o, BaseException))
        raise to_http_exception(first_error, "Pairwise consistency check")

    violations = [
        PairViolation(
            statement_a=claims[pair[0]].text,
            statement_b=claims[pair[1]].text,
            explanation=explanations.get(pair) or "These two statements cannot both be true.",
            votes=count,
            passes=passes,
        )
        for pair, count in sorted(votes.items())
        if count >= min_votes
    ]

    return PairwiseResponse(
        is_consistent=len(violations) == 0,
        violations=violations,
        violation_count=len(violations),
        pairs_total=total,
        pairs_checked=len(pairs),
        truncated=len(pairs) < total,
        failed_checks=failed,
    )
