from fastapi import APIRouter
from pydantic import BaseModel, Field
from routers.llm_client import chat_json, resolve_model, resolve_temperature, to_http_exception

router = APIRouter(prefix="/correction", tags=["Report Correction"])


class FlaggedClaim(BaseModel):
    text: str
    verdict: str
    explanation: str = ""


class ConsistencyViolation(BaseModel):
    findings_sentence: str
    impression_sentence: str
    explanation: str = ""


class CorrectionRequest(BaseModel):
    original_report: str
    flagged_claims: list[FlaggedClaim]
    consistency_violations: list[ConsistencyViolation]
    # Optional overrides from the admin Model Config (sent by the Node pipeline)
    model: str | None = None
    temperature: float | None = Field(default=None, ge=0, le=1)


class CorrectionResponse(BaseModel):
    corrected_report: str
    changes_made: list[str]


CORRECTION_PROMPT = """
You are a radiology report editor. You will be given:
1. An original radiology report
2. A list of claims that were flagged as hallucinated or uncertain
3. A list of consistency violations (contradictory pairs of statements in the report)

Your task is to produce a CORRECTED version of the report that:
- Removes or revises hallucinated claims (claims not supported by the image)
- Resolves the consistency violations so the report no longer contradicts itself
- Preserves all supported/accurate claims exactly as written
- Maintains proper radiology report format and professional language
- Does NOT add new findings that were not in the original report

Also provide a list of specific changes you made.

Return ONLY a valid JSON object in this exact format, with no additional text:
{
  "corrected_report": "The full corrected report text here...",
  "changes_made": [
    "Removed claim about clear lungs — image shows bilateral opacities",
    "Updated Impression to reflect pleural effusion noted in Findings"
  ]
}
"""


@router.post("/correct", response_model=CorrectionResponse)
def correct_report(request: CorrectionRequest):
    try:
        # Build context about flagged issues
        flagged_text = "\n".join(
            [f"- \"{c.text}\" — Verdict: {c.verdict}, Reason: {c.explanation}"
             for c in request.flagged_claims]
        )

        violations_text = "\n".join(
            [f"- \"{v.findings_sentence}\" vs \"{v.impression_sentence}\" — {v.explanation}"
             for v in request.consistency_violations]
        )

        user_message = f"""Original Report:
{request.original_report}

Flagged Claims:
{flagged_text if flagged_text else "None"}

Consistency Violations:
{violations_text if violations_text else "None"}"""

        parsed = chat_json(
            messages=[
                {"role": "system", "content": CORRECTION_PROMPT},
                {"role": "user", "content": user_message},
            ],
            model=resolve_model(request.model),
            temperature=resolve_temperature(request.temperature, 0.3),
        )

        corrected = parsed.get("corrected_report")
        if not isinstance(corrected, str) or not corrected.strip():
            # An empty draft would wipe the report; keep the original instead
            corrected = request.original_report
        changes = parsed.get("changes_made", [])
        changes = [str(c) for c in changes] if isinstance(changes, list) else []

        return CorrectionResponse(corrected_report=corrected, changes_made=changes)
    except Exception as error:  # noqa: BLE001
        raise to_http_exception(error, "Report correction") from error
