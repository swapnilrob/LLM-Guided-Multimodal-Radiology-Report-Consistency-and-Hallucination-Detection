import asyncio
import os
import re

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field
from routers.llm_client import (
    chat_json,
    clamp_int,
    clean_bounding_box,
    normalize_verdict,
    resolve_model,
    resolve_temperature,
    to_http_exception,
)

router = APIRouter(prefix="/hallucination", tags=["Hallucination Detection"])

# How many self-consistency samples may run at the same time (keeps the
# OpenRouter free tier, about 20 requests per minute, from being flooded)
SAMPLE_CONCURRENCY = max(1, int(os.getenv("CONFIDENCE_SAMPLE_CONCURRENCY", "2")))


class ClaimInput(BaseModel):
    text: str
    anatomical_region: str | None = None


class HallucinationRequest(BaseModel):
    image_url: str
    claims: list[ClaimInput]
    # Optional overrides from the admin Model Config (sent by the Node pipeline)
    model: str | None = None
    temperature: float | None = Field(default=None, ge=0, le=1)


class ClaimVerdict(BaseModel):
    text: str
    anatomical_region: str | None = None
    verdict: str  # supported, uncertain, hallucinated
    risk_score: int | None = None  # 0–100
    explanation: str = ""
    bounding_box: dict | None = None


class HallucinationResponse(BaseModel):
    verdicts: list[ClaimVerdict]
    total_claims: int
    hallucinated_count: int
    supported_count: int
    uncertain_count: int


class ResampleRequest(BaseModel):
    image_url: str
    claims: list[ClaimInput]
    samples: int = Field(default=5, ge=2, le=10)
    temperature: float = Field(default=0.7, ge=0, le=1.5)
    model: str | None = None


class ClaimSamples(BaseModel):
    text: str
    verdicts: list[str | None]
    risk_scores: list[int | None]


class ResampleResponse(BaseModel):
    results: list[ClaimSamples]
    samples_requested: int
    samples_completed: int


HALLUCINATION_DETECTION_PROMPT = """
You are a radiology image analysis expert. You will be given a chest X-ray image
and a list of clinical claims extracted from a radiology report about that image.

For EACH claim, you must:
1. Examine the X-ray image carefully
2. Determine whether the image SUPPORTS, makes UNCERTAIN, or CONTRADICTS the claim
3. Assign a risk score from 0 to 100:
   - 0 = fully supported by the image
   - 50 = uncertain, cannot confirm or deny from the image
   - 100 = clearly hallucinated / contradicted by the image
4. Provide a clear, concise explanation of your reasoning
5. If possible, describe the approximate bounding box of the relevant region
   as percentages of image dimensions (x, y, width, height from 0 to 100)

Return ONLY a valid JSON object in this exact format, with no additional text:
{
  "verdicts": [
    {
      "text": "The exact claim text",
      "anatomical_region": "lungs",
      "verdict": "supported",
      "risk_score": 5,
      "explanation": "The lungs appear clear bilaterally with no visible opacities or consolidation.",
      "bounding_box": {"x": 10, "y": 15, "width": 80, "height": 60}
    },
    {
      "text": "Another claim",
      "anatomical_region": "pleural space",
      "verdict": "hallucinated",
      "risk_score": 90,
      "explanation": "A small left-sided pleural effusion is visible, contradicting the claim of no effusion.",
      "bounding_box": {"x": 60, "y": 70, "width": 30, "height": 25}
    }
  ]
}

IMPORTANT:
- verdict must be exactly one of: "supported", "uncertain", "hallucinated"
- risk_score must be an integer from 0 to 100
- Be conservative: if you cannot clearly see evidence, use "uncertain" not "supported"
- bounding_box values are percentages (0-100) of image width/height
"""

_DEFAULT_RISK = {"supported": 10, "uncertain": 50, "hallucinated": 90}


def _build_messages(image_url, claims):
    claims_text = "\n".join(
        [f"- Claim: \"{c.text}\" (Region: {c.anatomical_region or 'not specified'})" for c in claims]
    )
    return [
        {"role": "system", "content": HALLUCINATION_DETECTION_PROMPT},
        {
            "role": "user",
            "content": [
                {"type": "image_url", "image_url": {"url": image_url}},
                {
                    "type": "text",
                    "text": f"Here are the claims to verify against this chest X-ray:\n{claims_text}",
                },
            ],
        },
    ]


def _clean_verdict(raw, fallback_text=None):
    """Normalise one verdict object from the model (L7). Returns None if unusable."""
    if not isinstance(raw, dict):
        return None
    text = raw.get("text") if isinstance(raw.get("text"), str) and raw.get("text").strip() else fallback_text
    if not text:
        return None
    verdict = normalize_verdict(raw.get("verdict"))
    risk = clamp_int(raw.get("risk_score"), default=_DEFAULT_RISK[verdict])
    region = raw.get("anatomical_region")
    explanation = raw.get("explanation")
    return {
        "text": text.strip(),
        "anatomical_region": region.strip() if isinstance(region, str) and region.strip() else None,
        "verdict": verdict,
        "risk_score": risk,
        "explanation": explanation.strip() if isinstance(explanation, str) else "",
        "bounding_box": clean_bounding_box(raw.get("bounding_box")),
    }


def _norm_text(text):
    return re.sub(r"[^a-z0-9]+", " ", str(text).lower()).strip()


def align_to_claims(claims, verdicts):
    """
    Match the model's verdicts back to the input claims.
    First by (normalised) text, then by position for any claim still unmatched.
    Returns a list with one verdict dict (or None) per input claim.
    """
    by_text = {}
    for v in verdicts:
        by_text.setdefault(_norm_text(v["text"]), v)

    aligned = []
    used = set()
    for claim in claims:
        match = by_text.get(_norm_text(claim.text))
        if match is not None and id(match) not in used:
            aligned.append(match)
            used.add(id(match))
        else:
            aligned.append(None)

    for i, item in enumerate(aligned):
        if item is None and i < len(verdicts) and id(verdicts[i]) not in used:
            aligned[i] = verdicts[i]
            used.add(id(verdicts[i]))
    return aligned


def run_detection(image_url, claims, model, temperature):
    parsed = chat_json(
        messages=_build_messages(image_url, claims),
        model=model,
        temperature=temperature,
    )
    raw_verdicts = parsed.get("verdicts", [])
    if not isinstance(raw_verdicts, list):
        raw_verdicts = []
    cleaned = []
    for index, raw in enumerate(raw_verdicts):
        fallback = claims[index].text if index < len(claims) else None
        item = _clean_verdict(raw, fallback)
        if item is not None:
            cleaned.append(item)
    return cleaned


@router.post("/detect", response_model=HallucinationResponse)
def detect_hallucinations(request: HallucinationRequest):
    try:
        verdicts = run_detection(
            request.image_url,
            request.claims,
            resolve_model(request.model),
            resolve_temperature(request.temperature, 0.2),
        )
        return HallucinationResponse(
            verdicts=[ClaimVerdict(**v) for v in verdicts],
            total_claims=len(verdicts),
            hallucinated_count=sum(1 for v in verdicts if v["verdict"] == "hallucinated"),
            supported_count=sum(1 for v in verdicts if v["verdict"] == "supported"),
            uncertain_count=sum(1 for v in verdicts if v["verdict"] == "uncertain"),
        )
    except Exception as error:  # noqa: BLE001
        raise to_http_exception(error, "Hallucination detection") from error


class LocationResult(BaseModel):
    text: str
    status: str | None = None  # correct, incorrect, uncertain; None = nothing to check
    observed_region: str | None = None
    explanation: str = ""


class LocationResponse(BaseModel):
    results: list[LocationResult]


LOCATION_CHECK_PROMPT = """
You are a radiology image analysis expert. You will be given a chest X-ray image
and claims from a radiology report, each with the anatomical region it names.

Check ONLY the location. Do not judge again whether the report is right overall.
For EACH claim choose one location_status:
- "correct": the described finding is visible, and it is in the named region
- "incorrect": the described finding is visible, but in a DIFFERENT region or on the other side
- "uncertain": you cannot tell where the finding is
- "not_applicable": the claim says something is normal or absent, or the finding is not visible anywhere

Remember that the patient's left side is on the right side of the image.

Return ONLY a valid JSON object in this exact format, with no additional text:
{
  "locations": [
    {
      "text": "The exact claim text",
      "location_status": "incorrect",
      "observed_region": "left lower lobe",
      "explanation": "The opacity is in the left lower lobe, not the right."
    }
  ]
}
"""

_LOCATION_STATUSES = ("correct", "incorrect", "uncertain")


@router.post("/locations", response_model=LocationResponse)
def check_locations(request: HallucinationRequest):
    """F04 — location errors, reported separately from the verdict on the finding."""
    if not request.claims:
        return LocationResponse(results=[])
    try:
        messages = _build_messages(request.image_url, request.claims)
        messages[0] = {"role": "system", "content": LOCATION_CHECK_PROMPT}
        parsed = chat_json(
            messages=messages,
            model=resolve_model(request.model),
            temperature=resolve_temperature(request.temperature, 0.2),
        )
        raw = parsed.get("locations")
        items = []
        for index, item in enumerate(raw if isinstance(raw, list) else []):
            if not isinstance(item, dict):
                continue
            text = item.get("text")
            if not isinstance(text, str) or not text.strip():
                text = request.claims[index].text if index < len(request.claims) else ""
            items.append({**item, "text": text})

        results = []
        for claim, item in zip(request.claims, align_to_claims(request.claims, items)):
            status = str((item or {}).get("location_status") or "").strip().lower()
            if status not in _LOCATION_STATUSES:
                results.append(LocationResult(text=claim.text))
                continue
            observed = item.get("observed_region")
            explanation = item.get("explanation")
            results.append(
                LocationResult(
                    text=claim.text,
                    status=status,
                    observed_region=observed.strip() if isinstance(observed, str) and observed.strip() else None,
                    explanation=explanation.strip() if isinstance(explanation, str) else "",
                )
            )
        return LocationResponse(results=results)
    except Exception as error:  # noqa: BLE001
        raise to_http_exception(error, "Location check") from error


@router.post("/resample", response_model=ResampleResponse)
async def resample_verdicts(request: ResampleRequest):
    """
    F09 — self-consistency sampling. Runs the same verdict prompt `samples` times
    at a higher temperature and returns every sampled verdict per claim. The Node
    backend turns the agreement rate into a confidence value with a Wilson interval.
    """
    if not request.claims:
        return ResampleResponse(results=[], samples_requested=request.samples, samples_completed=0)

    model = resolve_model(request.model)
    semaphore = asyncio.Semaphore(SAMPLE_CONCURRENCY)

    async def one_sample():
        async with semaphore:
            return await asyncio.to_thread(
                run_detection, request.image_url, request.claims, model, request.temperature
            )

    outcomes = await asyncio.gather(*[one_sample() for _ in range(request.samples)], return_exceptions=True)

    completed = [o for o in outcomes if not isinstance(o, BaseException)]
    errors = [o for o in outcomes if isinstance(o, BaseException)]
    if not completed:
        first = errors[0] if errors else HTTPException(status_code=502, detail="No samples completed")
        raise to_http_exception(first, "Confidence sampling")

    per_claim = [ClaimSamples(text=c.text, verdicts=[], risk_scores=[]) for c in request.claims]
    for sample in completed:
        aligned = align_to_claims(request.claims, sample)
        for index, item in enumerate(aligned):
            per_claim[index].verdicts.append(item["verdict"] if item else None)
            per_claim[index].risk_scores.append(item["risk_score"] if item else None)

    return ResampleResponse(
        results=per_claim,
        samples_requested=request.samples,
        samples_completed=len(completed),
    )
