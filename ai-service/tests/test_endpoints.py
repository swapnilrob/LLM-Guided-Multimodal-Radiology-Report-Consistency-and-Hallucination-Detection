from tests.conftest import make_rate_limit_error

IMAGE = "https://example.com/xray.png"


def test_health(api):
    res = api.get("/health")
    assert res.status_code == 200
    assert res.json()["status"] == "ok"


def test_claim_extraction_cleans_output(fake_llm, api):
    fake_llm.queue('```json\n{"claims": [{"text": " No effusion. ", "anatomical_region": "pleural space"}, {"text": ""}, "Heart size is normal."]}\n```')
    res = api.post("/claims/extract", json={"report_text": "Findings: ..."})
    assert res.status_code == 200
    body = res.json()
    assert body["total_count"] == 2
    assert body["claims"][0] == {"text": "No effusion.", "anatomical_region": "pleural space"}
    assert body["claims"][1]["anatomical_region"] is None


def test_detection_normalises_verdicts(fake_llm, api):
    fake_llm.queue({
        "verdicts": [
            {"text": "Lungs clear.", "verdict": "Supported", "risk_score": "5", "explanation": "ok"},
            {"text": "Effusion.", "verdict": "contradicted", "risk_score": 95.6},
            {"text": "Heart.", "verdict": "??"},
        ]
    })
    res = api.post("/hallucination/detect", json={
        "image_url": IMAGE,
        "claims": [{"text": "Lungs clear."}, {"text": "Effusion."}, {"text": "Heart."}],
    })
    assert res.status_code == 200
    body = res.json()
    assert [v["verdict"] for v in body["verdicts"]] == ["supported", "hallucinated", "uncertain"]
    assert [v["risk_score"] for v in body["verdicts"]] == [5, 96, 50]
    assert body["hallucinated_count"] == 1


def test_rate_limit_returns_http_429(fake_llm, api):
    fake_llm.queue(make_rate_limit_error("3"))
    res = api.post("/claims/extract", json={"report_text": "x"})
    assert res.status_code == 429
    assert res.headers.get("retry-after") == "3"


def test_bad_json_twice_returns_502(fake_llm, api):
    fake_llm.queue("nope", "nope again")
    res = api.post("/consistency/check", json={"report_text": "x"})
    assert res.status_code == 502


def test_resample_aligns_samples_to_claims(fake_llm, api):
    sample_a = {"verdicts": [
        {"text": "Effusion.", "verdict": "hallucinated", "risk_score": 90},
        {"text": "Lungs clear.", "verdict": "supported", "risk_score": 5},
    ]}
    sample_b = {"verdicts": [
        {"text": "Lungs clear.", "verdict": "uncertain", "risk_score": 50},
        {"text": "Effusion.", "verdict": "hallucinated", "risk_score": 85},
    ]}
    fake_llm.queue(sample_a, sample_b, sample_a)
    res = api.post("/hallucination/resample", json={
        "image_url": IMAGE,
        "claims": [{"text": "Lungs clear."}, {"text": "Effusion."}],
        "samples": 3,
    })
    assert res.status_code == 200
    body = res.json()
    assert body["samples_completed"] == 3
    lungs, effusion = body["results"]
    assert sorted(lungs["verdicts"]) == ["supported", "supported", "uncertain"]
    assert effusion["verdicts"] == ["hallucinated", "hallucinated", "hallucinated"]
    # sampling temperature is 0.7 by default
    assert all(call["temperature"] == 0.7 for call in fake_llm.calls)


def test_pairwise_flags_contradiction_with_votes(fake_llm, api):
    def answer(**kwargs):
        text = kwargs["messages"][1]["content"]
        contradiction = "No pleural effusion" in text and "small pleural effusion" in text
        return {"contradiction": contradiction, "explanation": "presence vs absence"}

    # 3 claims → 3 pairs, 2 passes → 6 calls
    fake_llm.queue(*([answer] * 6))
    res = api.post("/consistency/pairwise", json={
        "claims": [
            {"text": "There is a small pleural effusion.", "anatomical_region": "pleural space"},
            {"text": "No pleural effusion is identified.", "anatomical_region": "pleural space"},
            {"text": "Heart size is normal.", "anatomical_region": "heart"},
        ],
        "passes": 2,
        "min_votes": 2,
    })
    assert res.status_code == 200
    body = res.json()
    assert body["pairs_total"] == 3 and body["pairs_checked"] == 3
    assert body["violation_count"] == 1
    assert body["violations"][0]["votes"] == 2
    assert len(fake_llm.calls) == 6


def test_pairwise_same_region_only_skips_unrelated_pairs(fake_llm, api):
    fake_llm.queue({"contradiction": False, "explanation": ""})
    res = api.post("/consistency/pairwise", json={
        "claims": [
            {"text": "A small left effusion.", "anatomical_region": "left pleural space"},
            {"text": "No effusion.", "anatomical_region": "pleural space"},
            {"text": "Heart size is normal.", "anatomical_region": "heart"},
        ],
        "same_region_only": True,
    })
    assert res.status_code == 200
    assert res.json()["pairs_checked"] == 1


def test_pairwise_rate_limit_returns_429(fake_llm, api):
    fake_llm.queue(make_rate_limit_error())
    res = api.post("/consistency/pairwise", json={
        "claims": [{"text": "A."}, {"text": "B."}],
    })
    assert res.status_code == 429


def test_correction_keeps_original_when_draft_empty(fake_llm, api):
    fake_llm.queue({"corrected_report": "", "changes_made": "not a list"})
    res = api.post("/correction/correct", json={
        "original_report": "Findings: clear.",
        "flagged_claims": [{"text": "x", "verdict": "hallucinated", "explanation": "y"}],
        "consistency_violations": [],
    })
    assert res.status_code == 200
    assert res.json() == {"corrected_report": "Findings: clear.", "changes_made": []}


def test_location_check_is_separate_from_the_verdict(fake_llm, api):
    fake_llm.queue({"locations": [
        {"text": "Heart is enlarged.", "location_status": "not_applicable"},
        {"text": "Right lower lobe opacity.", "location_status": "Incorrect", "observed_region": "left lower lobe",
         "explanation": "It is on the left."},
        "junk",
    ]})
    res = api.post("/hallucination/locations", json={
        "image_url": IMAGE,
        "claims": [
            {"text": "Right lower lobe opacity.", "anatomical_region": "right lower lobe"},
            {"text": "Heart is enlarged.", "anatomical_region": "heart"},
            {"text": "Never answered.", "anatomical_region": "hilum"},
        ],
    })
    assert res.status_code == 200
    first, second, third = res.json()["results"]
    assert first["status"] == "incorrect" and first["observed_region"] == "left lower lobe"
    assert second["status"] is None and third["status"] is None


def test_provider_key_header_is_used_for_that_request_only(fake_llm, api, monkeypatch):
    from routers import llm_client

    used = []

    def fake_client_for_key(key):
        used.append(key)
        return llm_client.client

    monkeypatch.setattr(llm_client, "_client_for_key", fake_client_for_key)
    fake_llm.queue({"claims": []}, {"claims": []})
    api.post("/claims/extract", json={"report_text": "x"}, headers={"X-Provider-Key": "sk-or-abc"})
    api.post("/claims/extract", json={"report_text": "x"})
    assert used == ["sk-or-abc"]
