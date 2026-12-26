import json

import pytest

from routers import llm_client
from tests.conftest import make_rate_limit_error


@pytest.mark.parametrize(
    "raw, expected",
    [
        ("supported", "supported"),
        ("Supported", "supported"),
        (" VERIFIED ", "supported"),
        ("Hallucinated", "hallucinated"),
        ("contradicted", "hallucinated"),
        ("not_supported", "hallucinated"),
        ("Likely hallucinated", "hallucinated"),
        ("Uncertain", "uncertain"),
        ("indeterminate", "uncertain"),
        ("something else", "uncertain"),
        (None, "uncertain"),
    ],
)
def test_normalize_verdict(raw, expected):
    assert llm_client.normalize_verdict(raw) == expected


def test_parse_json_text_strips_fences_and_extra_text():
    assert llm_client.parse_json_text('```json\n{"a": 1}\n```') == {"a": 1}
    assert llm_client.parse_json_text('Here you go: {"a": 2} Thanks!') == {"a": 2}
    with pytest.raises(json.JSONDecodeError):
        llm_client.parse_json_text("no json here")


def test_clamp_and_bounding_box():
    assert llm_client.clamp_int("85") == 85
    assert llm_client.clamp_int(120) == 100
    assert llm_client.clamp_int("abc", default=50) == 50
    assert llm_client.clean_bounding_box({"x": 90, "y": 10, "width": 30, "height": 20}) == {
        "x": 90.0, "y": 10.0, "width": 10.0, "height": 20.0,
    }
    assert llm_client.clean_bounding_box({"x": "a"}) is None
    assert llm_client.clean_bounding_box(None) is None


def test_chat_json_retries_once_on_bad_json(fake_llm):
    fake_llm.queue("not json at all", {"ok": True})
    assert llm_client.chat_json([], "m", 0.2) == {"ok": True}
    assert len(fake_llm.calls) == 2


def test_chat_json_gives_up_after_retry(fake_llm):
    fake_llm.queue("bad", "still bad")
    with pytest.raises(llm_client.LLMResponseError):
        llm_client.chat_json([], "m", 0.2)


def test_rate_limit_maps_to_429_with_retry_after():
    error = llm_client.to_http_exception(make_rate_limit_error("12"), "Stage")
    assert error.status_code == 429
    assert error.headers == {"Retry-After": "12"}
    assert "429" in error.detail
