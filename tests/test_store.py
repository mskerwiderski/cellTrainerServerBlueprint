import json

import pytest

from blueprint.store import Store

TOKEN = "secret"
AUTH = f"Bearer {TOKEN}"
SID = "A1B2C3D4-0000-4000-8000-000000000001"


class Clock:
    def __init__(self):
        self.now = 1_000_000.0

    def __call__(self):
        return self.now


@pytest.fixture
def clock():
    return Clock()


@pytest.fixture
def store(clock):
    return Store(TOKEN, clock=clock, idle_seconds=300)


def post(store, path, body, auth=AUTH):
    return store.handle("POST", path, auth, json.dumps(body).encode())


def start(store, seq=0, sid=SID, **extra):
    body = {"seq": seq, "sessionId": sid, "startedAt": "2026-12-07T18:00:00.000Z",
            "timeZone": "Europe/Berlin", "sport": "run", "groups": ["core", "heartRate"], **extra}
    return post(store, "/v1/sessions", body)


def sample(elapsed, **values):
    return {"t": f"2026-12-07T18:00:{elapsed:02d}.000Z", "elapsed": elapsed, "active": elapsed,
            "dist": elapsed / 100, **values}


def test_token_is_required(store):
    assert store.handle("GET", "/v1/ping", None, b"").status == 401
    assert store.handle("GET", "/v1/ping", "Bearer wrong", b"").status == 401
    assert store.feed[-1]["note"].startswith("rejected")


def test_ping(store):
    result = store.handle("GET", "/v1/ping", AUTH, b"")
    assert (result.status, result.payload) == (200, {"protocol": 1})


def test_base_path_prefix_is_allowed(store):
    """The app's base URL may carry a path, e.g. https://host/live."""
    assert store.handle("GET", "/live/v1/ping", AUTH, b"").status == 200
    assert post(store, "/live/v1/sessions", {"seq": 0, "sessionId": SID}).status == 200


def test_samples_build_statistics(store):
    start(store)
    result = post(store, f"/v1/sessions/{SID}/samples",
                  {"seq": 1, "samples": [sample(1, hr=120, kcal=1.0), sample(2, hr=140, kcal=2.5)]})
    assert result.status == 200
    snap = store.snapshot(SID)
    assert len(snap["samples"]) == 2
    hr = snap["stats"]["metrics"]["hr"]
    assert (hr["last"], hr["avg"], hr["min"], hr["max"], hr["n"]) == (140, 130, 120, 140, 2)
    assert snap["stats"]["totals"]["kcal"] == 2.5
    assert snap["stats"]["histograms"]["hr"] == [{"from": 120, "to": 130, "seconds": 1},
                                                 {"from": 140, "to": 150, "seconds": 1}]


def test_duplicate_seq_is_acknowledged_but_ignored(store):
    start(store)
    body = {"seq": 1, "samples": [sample(1, hr=120)]}
    assert post(store, f"/v1/sessions/{SID}/samples", body).status == 200
    retry = post(store, f"/v1/sessions/{SID}/samples", body)
    assert (retry.status, retry.payload) == (200, {"duplicate": True})
    assert len(store.snapshot(SID)["samples"]) == 1


def test_gap_is_accepted_and_noted(store):
    start(store)
    assert post(store, f"/v1/sessions/{SID}/samples", {"seq": 5, "samples": [sample(1)]}).status == 200
    assert "gap before seq 5" in store.feed[-1]["note"]


def test_unknown_session_gets_404(store):
    result = post(store, f"/v1/sessions/{SID}/samples", {"seq": 3, "samples": []})
    assert result.status == 404


def test_reannounce_after_restart_continues_the_session(store):
    """A restarted receiver answers 404; the app re-announces with a higher seq."""
    assert post(store, f"/v1/sessions/{SID}/samples", {"seq": 40, "samples": [sample(40)]}).status == 404
    assert start(store, seq=41).status == 200
    assert post(store, f"/v1/sessions/{SID}/samples", {"seq": 42, "samples": [sample(40)]}).status == 200
    assert store.snapshot(SID)["lastSeq"] == 42


def test_invalid_body(store):
    assert store.handle("POST", "/v1/sessions", AUTH, b"{not json").status == 400
    assert post(store, "/v1/sessions", {"sessionId": SID}).status == 400        # no seq
    assert post(store, "/v1/sessions", {"seq": 0}).status == 400                # no sessionId


def test_unknown_keys_are_ignored_and_reported(store):
    start(store)
    post(store, f"/v1/sessions/{SID}/samples", {"seq": 1, "samples": [sample(1, hr=100, futureKey=1)]})
    assert "unknown keys ['futureKey']" in store.feed[-1]["note"]


def test_events_pause_resume_step_lap(store):
    start(store)
    path = f"/v1/sessions/{SID}/events"
    post(store, path, {"seq": 1, "t": "x", "type": "step", "step": {"index": 0, "label": "Warm-up"}})
    post(store, path, {"seq": 2, "t": "x", "type": "pause"})
    assert store.list_sessions()[0]["state"] == "paused"
    post(store, path, {"seq": 3, "t": "x", "type": "resume"})
    post(store, path, {"seq": 4, "t": "x", "type": "lap", "lap": {"index": 1, "label": "Warm-up"}})
    snap = store.snapshot(SID)
    assert snap["state"] == "live"
    assert snap["step"] == {"index": 0, "label": "Warm-up"}
    assert snap["laps"] == [{"index": 1, "label": "Warm-up"}]
    assert [e["type"] for e in snap["events"]] == ["step", "pause", "resume", "lap"]


def test_end_and_reopen(store):
    start(store)
    post(store, f"/v1/sessions/{SID}/end",
         {"seq": 1, "t": "x", "summary": {"dist": 8.4}, "droppedSamples": 3})
    meta = store.list_sessions()[0]
    assert (meta["state"], meta["summary"], meta["dropped"]) == ("ended", {"dist": 8.4}, 3)
    post(store, f"/v1/sessions/{SID}/events", {"seq": 2, "t": "x", "type": "resume"})
    assert store.list_sessions()[0]["state"] == "live"


def test_silent_after_idle(store, clock):
    start(store)
    clock.now += 301
    assert store.list_sessions()[0]["state"] == "silent"


def test_oldest_session_is_evicted(clock):
    store = Store(TOKEN, clock=clock, max_sessions=2)
    q = store.subscribe()
    for i in range(3):
        start(store, sid=f"S{i}")
    assert [s["id"] for s in store.list_sessions()] == ["S2", "S1"]
    events = []
    while not q.empty():
        events.append(q.get_nowait())
    assert ("removed", {"id": "S0"}) in events


def test_sample_buffer_is_bounded(clock):
    store = Store(TOKEN, clock=clock, max_samples=3)
    start(store)
    post(store, f"/v1/sessions/{SID}/samples", {"seq": 1, "samples": [sample(i, hr=100) for i in range(5)]})
    snap = store.snapshot(SID)
    assert [s["elapsed"] for s in snap["samples"]] == [2, 3, 4]
    assert snap["stats"]["metrics"]["hr"]["n"] == 5   # statistics cover the whole session


def test_feed_preview_shortens_batches(store):
    start(store)
    post(store, f"/v1/sessions/{SID}/samples", {"seq": 1, "samples": [sample(1), sample(2)]})
    body = store.feed[-1]["body"]
    assert body["samples"] == "[2 samples]"
    assert body["lastSample"]["elapsed"] == 2


def test_reject_records_oversized_request(store):
    result = store.reject("POST", f"/v1/sessions/{SID}/samples", 413, "too large")
    assert result.status == 413
    assert store.feed[-1]["status"] == 413


def test_publishes_live_updates(store):
    q = store.subscribe()
    start(store)
    post(store, f"/v1/sessions/{SID}/samples", {"seq": 1, "samples": [sample(1, hr=90)]})
    kinds = []
    while not q.empty():
        kinds.append(q.get_nowait()[0])
    assert kinds == ["session", "feed", "samples", "session", "feed"]
    store.unsubscribe(q)
    assert not store._listeners


def test_token_must_not_be_empty():
    with pytest.raises(ValueError):
        Store("")
