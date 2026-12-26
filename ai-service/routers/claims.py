from fastapi import APIRouter
from pydantic import BaseModel, Field
from routers.llm_client import chat_json, resolve_model, resolve_temperature, to_http_exception

router = APIRouter(prefix="/claims", tags=["Claims"])


class ClaimExtractionRequest(BaseModel):
    report_text: str
    # Optional overrides from the admin Model Config (sent by the Node pipeline)
    model: str | None = None
    temperature: float | None = Field(default=None, ge=0, le=1)


class Claim(BaseModel):
    text: str
    anatomical_region: str | None = None


class ClaimExtractionResponse(BaseModel):
    claims: list[Claim]
    total_count: int


CLAIM_EXTRACTION_PROMPT = """
You are a radiology report analysis expert. Your task is to extract discrete,
independently verifiable clinical claims from the provided radiology report.

A claim is a single, atomic statement that:
- Describes a specific finding, observation, or conclusion
- Can be independently verified against an X-ray image
- Is stated as a fact (not a recommendation or procedural note)

Instructions:
1. Extract EVERY distinct clinical claim from both the Findings and Impression sections
2. Each claim must be a single, complete sentence
3. Identify the anatomical region referenced in each claim (if any)
4. Do NOT merge multiple findings into one claim
5. Do NOT include recommendations (e.g., "clinical correlation suggested")

Return ONLY a valid JSON object in this exact format, with no additional text:
{
  "claims": [
    {
      "text": "The lungs are clear bilaterally without focal consolidation.",
      "anatomical_region": "lungs"
    },
    {
      "text": "No pleural effusion is identified.",
      "anatomical_region": "pleural space"
    }
  ]
}
"""


def _clean_claims(raw_claims):
    """Drop entries without text; accept plain strings as claims too."""
    cleaned = []
    for item in raw_claims if isinstance(raw_claims, list) else []:
        if isinstance(item, str):
            text, region = item, None
        elif isinstance(item, dict):
            text, region = item.get("text"), item.get("anatomical_region")
        else:
            continue
        if not isinstance(text, str) or not text.strip():
            continue
        region = region.strip() if isinstance(region, str) and region.strip() else None
        cleaned.append(Claim(text=text.strip(), anatomical_region=region))
    return cleaned


@router.post("/extract", response_model=ClaimExtractionResponse)
def extract_claims(request: ClaimExtractionRequest):
    try:
        parsed = chat_json(
            messages=[
                {"role": "system", "content": CLAIM_EXTRACTION_PROMPT},
                {"role": "user", "content": f"Radiology Report:\n{request.report_text}"},
            ],
            model=resolve_model(request.model),
            temperature=resolve_temperature(request.temperature, 0.2),
        )
        claims = _clean_claims(parsed.get("claims", []))
        return ClaimExtractionResponse(claims=claims, total_count=len(claims))
    except Exception as error:  # noqa: BLE001 — every failure becomes an HTTP error
        raise to_http_exception(error, "Claim extraction") from error
