"""
Shared test helpers. The OpenRouter client is replaced by a fake, so the tests
never call the network and need no API key.
"""

import json
import os
from types import SimpleNamespace

import pytest

os.environ.setdefault("OPENROUTER_API_KEY", "test-key")

from fastapi.testclient import TestClient  # noqa: E402

import main  # noqa: E402
from routers import llm_client  # noqa: E402


class FakeCompletions:
    """Returns queued answers in order; a callable answer is called with the request kwargs."""

    def __init__(self):
        self.answers = []
        self.calls = []

    def queue(self, *answers):
        self.answers.extend(answers)

    def create(self, **kwargs):
        self.calls.append(kwargs)
        if not self.answers:
            raise AssertionError("FakeCompletions: no answer queued for this call")
        answer = self.answers.pop(0)
        if callable(answer):
            answer = answer(**kwargs)
        if isinstance(answer, BaseException):
            raise answer
        content = answer if isinstance(answer, str) else json.dumps(answer)
        message = SimpleNamespace(content=content)
        return SimpleNamespace(choices=[SimpleNamespace(message=message)])


@pytest.fixture
def fake_llm(monkeypatch):
    completions = FakeCompletions()
    fake_client = SimpleNamespace(chat=SimpleNamespace(completions=completions))
    monkeypatch.setattr(llm_client, "client", fake_client)
    return completions


@pytest.fixture
def api():
    return TestClient(main.app)


def make_rate_limit_error(retry_after="7"):
    """Build the exception the OpenAI SDK raises on HTTP 429."""
    from openai import RateLimitError

    try:  # openai 3.x uses httpx2; older versions use httpx
        import httpx2 as httpx_module
    except ImportError:  # pragma: no cover
        import httpx as httpx_module

    request = httpx_module.Request("POST", "https://openrouter.ai/api/v1/chat/completions")
    response = httpx_module.Response(429, request=request, headers={"retry-after": retry_after})
    return RateLimitError("Rate limit exceeded", response=response, body=None)
