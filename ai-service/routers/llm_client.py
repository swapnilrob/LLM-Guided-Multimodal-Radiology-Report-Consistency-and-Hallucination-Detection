"""
Shared LLM client for every pipeline stage (OpenRouter, OpenAI-compatible API).

This file used to be called gemini_client.py (the project first tried Gemini).
It now also holds the helpers every router needs:

- chat_json()          one chat call whose answer must be JSON; strips ``` fences
                       and retries once when the model returns invalid JSON (L7)
- normalize_verdict()  maps "Supported", "verified", "contradicted" ... onto the
                       three verdicts the database accepts (L7)
- to_http_exception()  turns provider errors into HTTP errors; a rate limit
                       becomes HTTP 429 with Retry-After, so the Node backend
                       can retry on the status code (L8)
"""

import json
import os
import re
from contextvars import ContextVar
from functools import lru_cache

from dotenv import load_dotenv
from fastapi import HTTPException
from openai import APIStatusError, OpenAI, RateLimitError

load_dotenv()

client = OpenAI(
    base_url=os.getenv("OPENROUTER_BASE_URL", "https://openrouter.ai/api/v1"),
    api_key=os.getenv("OPENROUTER_API_KEY") or "missing-api-key",
)

# F34 — OpenRouter key set in the admin panel. The backend sends it with each
# request in the X-Provider-Key header (see ProviderKeyMiddleware in main.py).
provider_key: ContextVar[str | None] = ContextVar("provider_key", default=None)


@lru_cache(maxsize=4)
def _client_for_key(key):
    return OpenAI(
        base_url=os.getenv("OPENROUTER_BASE_URL", "https://openrouter.ai/api/v1"),
        api_key=key,
    )


MODEL = os.getenv("AI_MODEL", "google/gemma-4-31b-it:free")

VALID_VERDICTS = ("supported", "uncertain", "hallucinated")

# Words models use instead of the three allowed verdicts
_VERDICT_ALIASES = {
    "supported": "supported",
    "support": "supported",
    "verified": "supported",
    "confirmed": "supported",
    "consistent": "supported",
    "true": "supported",
    "uncertain": "uncertain",
    "unsure": "uncertain",
    "unknown": "uncertain",
    "indeterminate": "uncertain",
    "inconclusive": "uncertain",
    "cannot determine": "uncertain",
    "not determinable": "uncertain",
    "hallucinated": "hallucinated",
    "hallucination": "hallucinated",
    "contradicted": "hallucinated",
    "contradicts": "hallucinated",
    "contradiction": "hallucinated",
    "unsupported": "hallucinated",
    "not supported": "hallucinated",
    "false": "hallucinated",
}


class LLMResponseError(Exception):
    """The model answered, but not with usable JSON."""


def get_client():
    key = provider_key.get()
    return _client_for_key(key) if key else client


def get_model():
    return MODEL


def resolve_model(requested_model=None):
    """Model chosen in the admin Model Config, or AI_MODEL from .env if none was sent."""
    if requested_model and str(requested_model).strip():
        return str(requested_model).strip()
    return MODEL


def resolve_temperature(requested_temperature, default):
    """Temperature chosen in the admin Model Config, or this stage's own default."""
    if requested_temperature is None:
        return default
    return requested_temperature


def normalize_verdict(value):
    """Return one of supported / uncertain / hallucinated. Unknown words become 'uncertain'."""
    if value is None:
        return "uncertain"
    text = str(value).strip().lower().replace("_", " ").replace("-", " ")
    text = re.sub(r"\s+", " ", text).strip(" .!\"'")
    if text in _VERDICT_ALIASES:
        return _VERDICT_ALIASES[text]
    # e.g. "partially supported", "likely hallucinated"
    if "hallucinat" in text or "contradict" in text or "not supported" in text:
        return "hallucinated"
    if "uncertain" in text or "indeterminate" in text:
        return "uncertain"
    if "support" in text or "verified" in text:
        return "supported"
    return "uncertain"


def clamp_int(value, low=0, high=100, default=None):
    """Turn '85', 85.4 or 120 into an int inside [low, high]; default if impossible."""
    try:
        number = int(round(float(value)))
    except (TypeError, ValueError):
        return default
    return max(low, min(high, number))


def clean_bounding_box(box):
    """Keep a bounding box only if it has four numbers that fit inside 0-100 %."""
    if not isinstance(box, dict):
        return None
    try:
        x = float(box.get("x"))
        y = float(box.get("y"))
        width = float(box.get("width"))
        height = float(box.get("height"))
    except (TypeError, ValueError):
        return None
    if width <= 0 or height <= 0:
        return None
    x = max(0.0, min(100.0, x))
    y = max(0.0, min(100.0, y))
    width = max(0.0, min(100.0 - x, width))
    height = max(0.0, min(100.0 - y, height))
    if width == 0 or height == 0:
        return None
    return {"x": x, "y": y, "width": width, "height": height}


def parse_json_text(raw_text):
    """Parse a model answer that should be JSON (tolerates ``` fences and text around it)."""
    if raw_text is None:
        raise json.JSONDecodeError("Empty response", "", 0)
    text = raw_text.strip()
    text = re.sub(r"^```(?:json)?\s*", "", text)
    text = re.sub(r"\s*```$", "", text)
    text = text.strip()
    try:
        return json.loads(text)
    except json.JSONDecodeError:
        # Some models add a sentence before or after the JSON object
        start = text.find("{")
        end = text.rfind("}")
        if start != -1 and end > start:
            return json.loads(text[start : end + 1])
        raise


def chat_json(messages, model, temperature, json_retries=1):
    """
    One chat completion whose answer must be a JSON object.
    On invalid JSON the same request is sent again (json_retries times).
    Rate-limit and other provider errors are raised unchanged.
    """
    last_error = None
    for _ in range(json_retries + 1):
        response = get_client().chat.completions.create(
            model=model,
            messages=messages,
            temperature=temperature,
        )
        content = response.choices[0].message.content if response.choices else None
        try:
            parsed = parse_json_text(content)
        except json.JSONDecodeError as error:
            last_error = error
            continue
        if not isinstance(parsed, dict):
            last_error = LLMResponseError("The model did not return a JSON object")
            continue
        return parsed
    raise LLMResponseError(f"Failed to parse AI response as JSON: {last_error}")


def _retry_after_seconds(error):
    response = getattr(error, "response", None)
    headers = getattr(response, "headers", None) or {}
    value = headers.get("retry-after") if hasattr(headers, "get") else None
    if value is None:
        return None
    try:
        return max(0, int(float(value)))
    except (TypeError, ValueError):
        return None


def is_rate_limit_error(error):
    if isinstance(error, RateLimitError):
        return True
    return isinstance(error, APIStatusError) and getattr(error, "status_code", None) == 429


def to_http_exception(error, stage):
    """Map any exception raised while calling the model to an HTTPException."""
    if isinstance(error, HTTPException):
        return error
    if is_rate_limit_error(error):
        retry_after = _retry_after_seconds(error)
        headers = {"Retry-After": str(retry_after)} if retry_after is not None else None
        return HTTPException(
            status_code=429,
            detail=f"{stage}: the AI provider rate limit was reached (429). Try again shortly.",
            headers=headers,
        )
    if isinstance(error, LLMResponseError):
        return HTTPException(status_code=502, detail=f"{stage}: {error}")
    if isinstance(error, APIStatusError):
        status = getattr(error, "status_code", 502) or 502
        # Provider-side 5xx → 502 (bad gateway); provider 4xx (bad model name, bad key) → 502 too,
        # but keep the provider's status in the message so it is easy to diagnose.
        return HTTPException(status_code=502, detail=f"{stage} failed (provider status {status}): {error}")
    return HTTPException(status_code=500, detail=f"{stage} failed: {error}")
