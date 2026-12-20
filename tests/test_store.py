import json

import pytest

from blueprint.pairing import Pairing, pairing_id
from blueprint.store import Store

SID = "A1B2C3D4-0000-4000-8000-000000000001"
PID = pairing_id("PHONE-1")


class Clock:
    def __init__(self):
        self.now = 1_000_000.0

    def __call__(self):
        return self.now


@pytest.fixture
def clock():
    return Clock()


class Console:
    """Collects what the receiver prints; the last line carries the current code."""

    def __init__(self):
        self.lines = []

    def __call__(self, line):
        self.lines.append(line)

    @property
    def code(self):
        return self.lines[-1].split("code: ")[1].split()[0]


@pytest.fixture
def console():
    return Console()


def make_store(tmp_path, clock, console, **kw):
    return Store(Pairing(tmp_path, announce=console, clock=clock), clock=clock, **kw)


def pair(store, console, device="PHONE-1", code=None):
    store.pairing.status()      # an unpaired receiver opens its window lazily
    body = {"code": code or console.code, "deviceId": device, "deviceName": f"{device} name"}
    return store.handle("POST", "/v1/pair", None, json.dumps(body).encode())


@pytest.fixture
def store(tmp_path, clock, console):
    s = make_store(tmp_path, clock, console, idle_seconds=300)
    global AUTH
    AUTH = "Bearer " + pair(s, console).payload["token"]
    return s


AUTH = ""


def post(store, path, body, auth=None):
    return store.handle("POST", path, auth or AUTH, json.dumps(body).encode())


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
    assert result.status == 200
    assert result.payload["protocol"] == 1
    assert result.payload["receiverId"] == store.pairing.receiver_id


# ---- pairing ----

def test_unpaired_receiver_rejects_everything_but_pairing(tmp_path, clock, console):
    s = make_store(tmp_path, clock, console)
    assert s.handle("GET", "/v1/ping", "Bearer x", b"").status == 401
    assert s.feed[-1]["note"] == "rejected: not paired"
    result = pair(s, console)
    assert result.status == 200
    assert set(result.payload) == {"token", "receiverId", "receiverName", "protocol"}
    assert s.handle("GET", "/v1/ping", "Bearer " + result.payload["token"], b"").status == 200


def test_code_is_forgiving_about_typing(tmp_path, clock, console):
    s = make_store(tmp_path, clock, console)
    s.pairing.status()
    code = console.code.replace("-", "").lower().replace("0", "o").replace("1", "l")
    assert pair(s, console, code=" " + code[:4] + " - " + code[4:]).status == 200


def test_wrong_codes_lock_the_window(tmp_path, clock, console):
    s = make_store(tmp_path, clock, console)
    s.pairing.status()
    good = console.code
    for _ in range(5):
        assert pair(s, console, code="ZZZZ-ZZZZ").status == 401
    assert pair(s, console, code=good).status == 429
    assert "ZZZZ" not in json.dumps(list(s.feed)) and good not in json.dumps(list(s.feed))


def test_code_expires_and_unpaired_receiver_gets_a_new_one(tmp_path, clock, console):
    s = make_store(tmp_path, clock, console)
    s.pairing.status()
    old = console.code
    clock.now += 601
    assert pair(s, console, code=old).status == 401     # a fresh window with a new code
    assert console.code != old
    assert pair(s, console).status == 200


def test_code_is_single_use_and_paired_receiver_has_no_window(store, console):
    used = console.code
    assert pair(store, console, device="PHONE-2", code=used).status == 403
    assert store.pairing_status()["window"] == "closed"


def pair_second(store, console, device="PHONE-2", **extra):
    """Operator starts with --pair; a second app pairs. Returns its Authorization header."""
    store.pairing.open_window()
    body = {"code": console.code, "deviceId": device, "deviceName": f"{device} name", **extra}
    result = store.handle("POST", "/v1/pair", None, json.dumps(body).encode())
    assert result.status == 200
    return "Bearer " + result.payload["token"]


def test_second_app_is_added_and_both_stay_paired(store, console):
    second = pair_second(store, console, userName="Yvonne")
    assert store.handle("GET", "/v1/ping", AUTH, b"").status == 200
    assert store.handle("GET", "/v1/ping", second, b"").status == 200
    pairings = store.pairing_status()["pairings"]
    assert [p["name"] for p in pairings] == ["PHONE-1 name", "Yvonne"]   # userName wins over deviceName
    assert pairings[1]["id"] == pairing_id("PHONE-2")
    assert store.pairing_status()["window"] == "closed"                   # the code was used


def test_pairing_again_replaces_only_that_app(store, console):
    second = pair_second(store, console)
    again = pair_second(store, console, device="PHONE-1")
    assert "replacing its earlier pairing" in store.feed[-1]["note"]
    assert store.handle("GET", "/v1/ping", AUTH, b"").status == 401      # old token of PHONE-1
    assert store.handle("GET", "/v1/ping", again, b"").status == 200
    assert store.handle("GET", "/v1/ping", second, b"").status == 200
    assert [p["id"] for p in store.pairing_status()["pairings"]] == [pairing_id("PHONE-2"), PID]


def test_sessions_are_separated_by_pairing(store, console):
    second = pair_second(store, console)
    start(store)
    assert post(store, f"/v1/sessions/{SID}/samples", {"seq": 1, "samples": [sample(1)]}, second).status == 404
    assert post(store, "/v1/sessions", {"seq": 0, "sessionId": SID, "sport": "ride"}, second).status == 200
    assert store.snapshot(PID, SID)["sport"] == "run"
    assert store.snapshot(pairing_id("PHONE-2"), SID)["sport"] == "ride"
    assert [s["sport"] for s in store.list_sessions(PID)] == ["run"]
    assert len(store.list_sessions()) == 2
    assert {r.get("pairing") for r in store.recent_feed(PID)} == {PID}


def test_unpair_ends_only_the_callers_pairing(store, console):
    second = pair_second(store, console)
    start(store)
    q = store.subscribe()
    assert store.handle("DELETE", "/v1/pair", AUTH, b"").status == 200
    assert store.handle("GET", "/v1/ping", AUTH, b"").status == 401
    assert store.handle("GET", "/v1/ping", second, b"").status == 200
    assert store.list_sessions() == []                                    # its page goes with it
    assert ("removed", {"pairing": PID, "id": SID}) in [q.get_nowait() for _ in range(q.qsize())]
    assert store.pairing_status()["window"] == "closed"                   # PHONE-2 is still paired


def test_unpair_last_app_opens_the_window(store):
    assert store.handle("DELETE", "/v1/pair", AUTH, b"").status == 200
    assert store.pairing_status()["paired"] is False
    assert store.pairing_status()["window"] == "open"


def test_single_pairing_state_is_migrated(tmp_path, clock, console):
    old = {"receiverId": "R1", "pairing": {"deviceId": "PHONE-1", "deviceName": "Old",
                                           "tokenSha256": "ab", "pairedAt": "2026-12-01T00:00:00Z"}}
    (tmp_path / "state.json").write_text(json.dumps(old))
    s = make_store(tmp_path, clock, console)
    assert s.pairing_status()["pairings"][0] == {"id": PID, "name": "Old", "deviceName": "Old",
                                                 "pairedAt": "2026-12-01T00:00:00Z"}
    saved = json.loads((tmp_path / "state.json").read_text())
    assert "pairing" not in saved and saved["pairings"][0]["pairingId"] == PID


def test_pairing_survives_restart(store, tmp_path, clock, console):
    again = make_store(tmp_path, clock, console)
    assert again.pairing.receiver_id == store.pairing.receiver_id
    assert again.handle("GET", "/v1/ping", AUTH, b"").status == 200
    saved = (tmp_path / "state.json").read_text()
    assert AUTH.split()[1] not in saved                   # only the hash is stored


def test_status_never_reveals_the_code(tmp_path, clock, console):
    s = make_store(tmp_path, clock, console)
    status = s.pairing_status()
    assert status["paired"] is False and status["window"] == "open"
    assert console.code.replace("-", "") not in json.dumps(status).replace("-", "")


def test_base_path_prefix_is_allowed(store):
    """The app's base URL may carry a path, e.g. https://host/live."""
    assert store.handle("GET", "/live/v1/ping", AUTH, b"").status == 200
    assert post(store, "/live/v1/sessions", {"seq": 0, "sessionId": SID}).status == 200


def test_samples_build_statistics(store):
    start(store)
    result = post(store, f"/v1/sessions/{SID}/samples",
                  {"seq": 1, "samples": [sample(1, hr=120, kcal=1.0), sample(2, hr=140, kcal=2.5)]})
    assert result.status == 200
    snap = store.snapshot(PID, SID)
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
    assert len(store.snapshot(PID, SID)["samples"]) == 1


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
    assert store.snapshot(PID, SID)["lastSeq"] == 42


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
    snap = store.snapshot(PID, SID)
    assert snap["state"] == "live"
    assert snap["step"] == {"index": 0, "label": "Warm-up"}
    assert snap["laps"] == [{"index": 1, "label": "Warm-up"}]
    assert [e["type"] for e in snap["events"]] == ["step", "pause", "resume", "lap"]


PLAN = {"name": "2 x 4 min", "steps": [
    {"label": "Warm Up", "type": "warmup", "duration": 300, "target": {"speed": 10}},
    {"label": "Interval", "type": "interval", "duration": 240, "target": {"speed": 14}}]}


def test_step_gets_its_details_from_the_plan(store):
    start(store, workout=PLAN)
    path = f"/v1/sessions/{SID}/events"
    post(store, path, {"seq": 1, "t": "x", "type": "step", "step": {"index": 1, "label": "Interval"}})
    snap = store.snapshot(PID, SID)
    assert snap["step"] == {"index": 1, **PLAN["steps"][1]}
    assert snap["events"][-1]["step"]["target"] == {"speed": 14}

    # A step the plan does not have keeps what the event says.
    post(store, path, {"seq": 2, "t": "x", "type": "step", "step": {"index": 7, "label": "Run"}})
    assert store.snapshot(PID, SID)["step"] == {"index": 7, "label": "Run"}


def test_changed_plan_and_end_of_the_workout(store):
    start(store, workout=PLAN)
    path = f"/v1/sessions/{SID}/events"
    post(store, path, {"seq": 1, "t": "x", "type": "step", "step": {"index": 0, "label": "Warm Up"}})
    longer = {**PLAN, "steps": [{**PLAN["steps"][0], "duration": 420}, PLAN["steps"][1]]}
    post(store, path, {"seq": 2, "t": "x", "type": "workout", "workout": longer})
    assert store.snapshot(PID, SID)["workout"] == longer
    post(store, path, {"seq": 3, "t": "x", "type": "workoutEnd"})
    snap = store.snapshot(PID, SID)
    assert snap["step"] is None and snap["state"] == "live"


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


def test_oldest_session_is_evicted(tmp_path, clock, console):
    store = make_store(tmp_path, clock, console, max_sessions=2)
    global AUTH
    AUTH = "Bearer " + pair(store, console).payload["token"]
    q = store.subscribe()
    for i in range(3):
        start(store, sid=f"S{i}")
    assert [s["id"] for s in store.list_sessions()] == ["S2", "S1"]
    events = []
    while not q.empty():
        events.append(q.get_nowait())
    assert ("removed", {"pairing": PID, "id": "S0"}) in events


def test_sample_buffer_is_bounded(tmp_path, clock, console):
    store = make_store(tmp_path, clock, console, max_samples=3)
    global AUTH
    AUTH = "Bearer " + pair(store, console).payload["token"]
    start(store)
    post(store, f"/v1/sessions/{SID}/samples", {"seq": 1, "samples": [sample(i, hr=100) for i in range(5)]})
    snap = store.snapshot(PID, SID)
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


# ---- profile ----

PROFILE = {
    "username": "alex", "weight": 70.0, "maxHr": 190,
    "zones": {
        "hr": {"run": {"lthr": 170, "scheme": "icu7", "bounds": [110, 136, 151, 161, 168, 190]}},
        "power": {"threshold": 250, "bounds": [137, 187, 225, 262, 300, 375]},
        "pace": {"threshold": 12.0, "bounds": [9.0, 10.2, 11.0, 12.0, 12.7, 13.8]},
    },
}


def test_profile_is_kept_and_drives_time_in_zones(store):
    start(store, profile=PROFILE)
    post(store, f"/v1/sessions/{SID}/samples", {"seq": 1, "samples": [
        sample(1, hr=110, speed=8.0), sample(2, hr=111, speed=12.5), sample(3, hr=200, power=0)]})
    snap = store.snapshot(PID, SID)
    assert snap["profile"]["username"] == "alex"
    assert "with profile" in store.feed[-2]["note"]
    hr = snap["stats"]["zones"]["hr"]
    assert [z["seconds"] for z in hr] == [1, 1, 0, 0, 0, 0, 1]     # 110 is still Z1, 200 above Z6
    assert hr[0] == {"label": "Z1", "from": None, "to": 110, "seconds": 1}
    assert [z["seconds"] for z in snap["stats"]["zones"]["speed"]] == [1, 0, 0, 0, 1, 0, 0]
    assert sum(z["seconds"] for z in snap["stats"]["zones"]["power"]) == 0   # 0 W is not counted


def test_reannounce_without_profile_keeps_it(store):
    start(store, profile=PROFILE)
    start(store, seq=1)
    assert store.snapshot(PID, SID)["profile"]["username"] == "alex"


def test_no_profile_no_zones(store):
    start(store)
    assert store.snapshot(PID, SID)["stats"]["zones"] == {}


def test_rowing_split_zones_count_faster_as_higher(store):
    profile = {"zones": {"split": {"threshold": 120, "bounds": [150, 140, 130, 125, 120, 115]}}}
    start(store, sport="row", profile=profile)
    # 1800 / 15 km/h = 120 s/500 m: exactly on a bound, so still the lower zone (Z5)
    post(store, f"/v1/sessions/{SID}/samples", {"seq": 1, "samples": [sample(1, speed=15.0), sample(2, speed=10.0)]})
    seconds = [z["seconds"] for z in store.snapshot(PID, SID)["stats"]["zones"]["speed"]]
    assert seconds == [1, 0, 0, 0, 1, 0, 0]


def test_standby_until_start_withdraw_or_silence(store, clock):
    def standby(ready, auth=None):
        return post(store, "/v1/standby", {"ready": ready}, auth)

    def ready_for():
        return next(p for p in store.pairing_status()["pairings"] if p["id"] == PID).get("readyFor")

    assert standby(True, "Bearer nope").status == 401
    assert standby("yes").status == 400
    q = store.subscribe()
    assert standby(True).status == 200
    assert ready_for() == 0
    assert ("pairing", store.pairing_status()) in [q.get_nowait() for _ in range(q.qsize())]
    assert standby(False).status == 200
    assert ready_for() is None
    assert standby(True).status == 200
    clock.now += 120
    assert standby(True).status == 200        # the app's refresh
    clock.now += 179
    assert ready_for() == 179
    clock.now += 1
    assert ready_for() is None                # app gone without a word
    assert standby(True).status == 200
    assert start(store).status == 200
    assert ready_for() is None                # the session took over
    assert standby(True).status == 200
    assert store.handle("DELETE", "/v1/pair", AUTH, b"").status == 200
    assert store.ready == {}
