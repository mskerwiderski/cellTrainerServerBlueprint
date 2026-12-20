"""Receiver state for the cellTrainer Live Protocol v1 (see PROTOCOL.md).

Pure logic without HTTP: `Store.handle` takes method, path, Authorization
header and body bytes and returns a status plus a JSON payload. The HTTP
server only maps requests onto it, and the tests drive it directly. Who may
send is decided by the pairing (pairing.py); every session belongs to the
pairing that started it, and the viewer shows each pairing on its own page.

Everything lives in memory. A restart loses the history, but a running
session carries on: the app gets a 404 for its next request, re-announces
the session and keeps streaming (protocol section "Responses").
"""
from __future__ import annotations

import bisect
import json
import queue
import re
import threading
import time
from collections import deque
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Callable

from .pairing import Pairing, display_name, pairing_id

PROTOCOL_VERSION = 1

# An app's standby (Live switched on, no session yet) ends after this without a refresh;
# the app refreshes it every 60 s (PROTOCOL.md, "POST /v1/standby").
STANDBY_SECONDS = 180

# Every sample key protocol v1 defines. Anything else is reported in the feed
# (and otherwise ignored, as the protocol asks receivers to do).
KNOWN_SAMPLE_KEYS = {
    "t", "elapsed", "active", "dist",
    "speed", "elev", "incline", "hr", "power", "cadence", "stride",
    "kcal", "fatKcal", "carbKcal",
    "dfa", "dfaArtifacts", "rmssd", "sdnn", "ectopic", "rr",
    "smo2", "o2hb", "hhb",
    "coreTemp", "skinTemp", "hsi", "coreQuality",
    "roomTemp", "humidity", "glucose",
}

# Running totals: the latest value is the statistic.
CUMULATIVE_KEYS = ("dist", "elev", "kcal", "fatKcal", "carbKcal")

# Instantaneous values: average, minimum and maximum over the session.
AVERAGED_KEYS = (
    "speed", "incline", "hr", "power", "cadence", "stride",
    "dfa", "dfaArtifacts", "rmssd", "sdnn",
    "smo2", "o2hb", "hhb", "coreTemp", "skinTemp", "hsi",
    "roomTemp", "humidity", "glucose",
)

# Distribution bins (width per key) for the histogram cards.
HISTOGRAM_BINS = {"hr": 10, "power": 25}

# Labels of the seven zones a profile's six bounds make (PROTOCOL.md, "Profile").
ZONE_LABELS = {
    "garmin5": ["< Z1", "Z1", "Z2", "Z3", "Z4", "Z5", "> Max"],
    "icu7": ["Z1", "Z2", "Z3", "Z4", "Z5", "Z6", "Z7"],
}

SESSION_PATH = re.compile(r"/v1/sessions/([^/]+)/(samples|events|end)$")


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


@dataclass
class Result:
    status: int
    payload: dict


def _bounds(family: object) -> list[float] | None:
    """Six ascending numbers, or None if the profile does not carry this zone family."""
    bounds = family.get("bounds") if isinstance(family, dict) else None
    if not isinstance(bounds, list) or len(bounds) != 6:
        return None
    if not all(isinstance(b, (int, float)) and not isinstance(b, bool) and b > 0 for b in bounds):
        return None
    return sorted(bounds)


def zone_config(profile: dict | None, sport: str | None) -> dict[str, dict]:
    """Sample key -> zone bounds (ascending, in the sample's unit) and labels."""
    zones = (profile or {}).get("zones")
    if not isinstance(zones, dict):
        return {}
    out: dict[str, dict] = {}
    hr = zones.get("hr", {}).get(sport) if isinstance(zones.get("hr"), dict) else None
    if (bounds := _bounds(hr)) is not None:
        out["hr"] = {"bounds": bounds, "labels": ZONE_LABELS.get(hr.get("scheme"), ZONE_LABELS["icu7"])}
    if (bounds := _bounds(zones.get("power"))) is not None:
        out["power"] = {"bounds": bounds, "labels": ZONE_LABELS["icu7"]}
    if sport == "run" and (bounds := _bounds(zones.get("pace"))) is not None:
        out["speed"] = {"bounds": bounds, "labels": ZONE_LABELS["icu7"]}       # km/h
    if sport == "row" and (bounds := _bounds(zones.get("split"))) is not None:
        # s/500 m -> km/h, so that a faster split is a higher zone like everywhere else
        out["speed"] = {"bounds": sorted(1800 / b for b in bounds), "labels": ZONE_LABELS["icu7"]}
    return out


class Stats:
    """Incremental session statistics, updated once per received sample."""

    def __init__(self) -> None:
        self.zones: dict[str, dict] = {}       # set from the profile, see zone_config
        self.zone_seconds: dict[str, list[int]] = {}
        self.values: dict[str, dict] = {}
        self.last: dict[str, float] = {}
        self.histograms: dict[str, dict[int, int]] = {k: {} for k in HISTOGRAM_BINS}
        self.ectopic = 0
        self.rr_count = 0

    def set_zones(self, config: dict[str, dict]) -> None:
        """Zones from the profile; samples before it arrived are not counted."""
        for key, z in config.items():
            if self.zones.get(key, {}).get("bounds") != z["bounds"]:
                self.zone_seconds[key] = [0] * 7
        self.zones = config

    def add(self, sample: dict) -> None:
        for key in CUMULATIVE_KEYS:
            value = sample.get(key)
            if isinstance(value, (int, float)):
                self.last[key] = value
        for key in AVERAGED_KEYS:
            value = sample.get(key)
            if not isinstance(value, (int, float)) or isinstance(value, bool):
                continue
            v = self.values.get(key)
            if v is None:
                self.values[key] = {"n": 1, "sum": value, "min": value, "max": value, "last": value}
            else:
                v["n"] += 1
                v["sum"] += value
                v["min"] = min(v["min"], value)
                v["max"] = max(v["max"], value)
                v["last"] = value
            width = HISTOGRAM_BINS.get(key)
            if width:
                low = int(value // width * width)
                self.histograms[key][low] = self.histograms[key].get(low, 0) + 1
        for key, z in self.zones.items():
            value = sample.get(key)
            if isinstance(value, (int, float)) and not isinstance(value, bool) and value > 0:
                # bounds are upper limits: a value equal to a bound is still in the lower zone
                self.zone_seconds[key][bisect.bisect_left(z["bounds"], value)] += 1
        if sample.get("ectopic") is True:
            self.ectopic += 1
        rr = sample.get("rr")
        if isinstance(rr, list):
            self.rr_count += len(rr)

    def to_dict(self) -> dict:
        metrics = {
            key: {"last": v["last"], "avg": v["sum"] / v["n"], "min": v["min"], "max": v["max"], "n": v["n"]}
            for key, v in self.values.items()
        }
        histograms = {
            key: [{"from": low, "to": low + HISTOGRAM_BINS[key], "seconds": n} for low, n in sorted(bins.items())]
            for key, bins in self.histograms.items() if bins
        }
        zones = {}
        for key, z in self.zones.items():
            edges = [None, *z["bounds"], None]
            zones[key] = [{"label": z["labels"][i], "from": edges[i], "to": edges[i + 1],
                           "seconds": self.zone_seconds[key][i]} for i in range(7)]
        return {"metrics": metrics, "totals": dict(self.last), "histograms": histograms, "zones": zones,
                "ectopic": self.ectopic, "rrIntervals": self.rr_count}


class Session:
    def __init__(self, body: dict, now: float, max_samples: int, device: dict) -> None:
        self.id = str(body["sessionId"])
        self.pairing_id = device["pairingId"]
        self.user = display_name(device)
        self.samples: deque[dict] = deque(maxlen=max_samples)
        self.events: deque[dict] = deque(maxlen=1000)
        self.laps: list[dict] = []
        self.summary: dict | None = None
        self.dropped = 0
        self.ended = False
        self.paused = False
        self.step: dict | None = None
        self.last_seq = int(body["seq"])
        self.last_seen = now
        self.profile: dict | None = None
        self.stats = Stats()
        self.announce(body)

    def announce(self, body: dict) -> None:
        """Session start, also when the app re-announces after a 404."""
        self.started_at = body.get("startedAt")
        self.time_zone = body.get("timeZone")
        self.sport = body.get("sport")
        self.groups = list(body.get("groups") or [])
        self.workout = body.get("workout")
        self.app = body.get("app") or {}
        if isinstance(body.get("profile"), dict):   # optional group "profile"
            self.profile = body["profile"]
        self.stats.set_zones(zone_config(self.profile, self.sport))

    def plan_step(self, index: object) -> dict:
        steps = self.workout.get("steps") if isinstance(self.workout, dict) else None
        if not isinstance(steps, list) or not isinstance(index, int) or not 0 <= index < len(steps):
            return {}
        return steps[index] if isinstance(steps[index], dict) else {}

    def state(self, now: float, idle_seconds: float) -> str:
        if self.ended:
            return "ended"
        if now - self.last_seen > idle_seconds:
            return "silent"   # app killed, phone asleep, network gone
        return "paused" if self.paused else "live"

    def meta(self, now: float, idle_seconds: float) -> dict:
        last = self.samples[-1] if self.samples else {}
        return {
            "id": self.id, "pairing": self.pairing_id, "user": self.user, "startedAt": self.started_at, "timeZone": self.time_zone,
            "sport": self.sport, "groups": self.groups, "workout": self.workout, "app": self.app,
            "profile": self.profile,
            "state": self.state(now, idle_seconds), "step": self.step,
            "elapsed": last.get("elapsed", 0), "active": last.get("active", 0), "dist": last.get("dist", 0),
            "samples": len(self.samples), "dropped": self.dropped, "lastSeq": self.last_seq,
            "idleFor": round(now - self.last_seen, 1), "summary": self.summary,
        }


class Store:
    """All sessions plus the request feed. Thread-safe; one instance per server.

    Sessions are keyed by (pairingId, sessionId): one pairing never sees or
    changes another's sessions. `max_sessions` applies per pairing.
    """

    def __init__(self, pairing: Pairing, *, max_sessions: int = 20, max_samples: int = 6 * 3600,
                 idle_seconds: float = 300, feed_size: int = 200,
                 clock: Callable[[], float] = time.time) -> None:
        self.pairing = pairing
        self.max_sessions = max_sessions
        self.max_samples = max_samples
        self.idle_seconds = idle_seconds
        self.clock = clock
        self.sessions: dict[tuple[str, str], Session] = {}
        self.feed: deque[dict] = deque(maxlen=feed_size)
        self.ready: dict[str, float] = {}      # pairingId -> time of the last standby
        self._lock = threading.Lock()
        self._listeners: list[queue.Queue] = []

    # ---- live updates for the viewer (server-sent events) ----

    def subscribe(self) -> queue.Queue:
        q: queue.Queue = queue.Queue(maxsize=500)
        with self._lock:
            self._listeners.append(q)
        return q

    def unsubscribe(self, q: queue.Queue) -> None:
        with self._lock:
            if q in self._listeners:
                self._listeners.remove(q)

    def _publish(self, event: str, data: dict) -> None:
        for q in list(self._listeners):
            try:
                q.put_nowait((event, data))
            except queue.Full:   # a stalled viewer must not hold up the receiver
                self._listeners.remove(q)

    # ---- protocol ----

    def handle(self, method: str, path: str, authorization: str | None, body: bytes) -> Result:
        with self._lock:
            result, record = self._handle(method, path, authorization, body)
            record.update({"t": utc_now_iso(), "method": method, "path": path, "status": result.status})
            self.feed.append(record)
            self._publish("feed", record)
            return result

    def reject(self, method: str, path: str, status: int, note: str) -> Result:
        """Requests the server refuses before reading them (body too large)."""
        with self._lock:
            record = {"t": utc_now_iso(), "method": method, "path": path, "status": status, "note": note}
            self.feed.append(record)
            self._publish("feed", record)
        return Result(status, {"error": note})

    def _handle(self, method: str, path: str, authorization: str | None,
                body: bytes) -> tuple[Result, dict]:
        if path.endswith("/v1/pair") and method == "POST":
            return self._pair(body)
        device = self.pairing.authorized(authorization)
        if device is None:
            note = "rejected: not paired" if not self.pairing.devices else "rejected: token of no paired device"
            return Result(401, {"error": "not paired"}), {"note": note}
        pid = device["pairingId"]

        if method == "GET" and path.endswith("/v1/ping"):
            return Result(200, {"protocol": PROTOCOL_VERSION, "receiverId": self.pairing.receiver_id,
                                "receiverName": self.pairing.name}), \
                {"kind": "ping", "pairing": pid, "note": "connection test"}
        if method == "DELETE" and path.endswith("/v1/pair"):
            note = self.pairing.unpair(device)
            self.ready.pop(pid, None)
            for key in [k for k in self.sessions if k[0] == pid]:   # unpaired: the page goes too
                del self.sessions[key]
                self._publish("removed", {"pairing": pid, "id": key[1]})
            self._publish("pairing", self._pairing_status())
            return Result(200, {}), {"kind": "unpair", "pairing": pid, "note": note}
        if method == "POST" and path.endswith("/v1/standby"):
            return self._standby(pid, body)
        if method != "POST":
            return Result(404, {"error": "not found"}), {"pairing": pid, "note": "unknown endpoint"}

        if path.endswith("/v1/sessions"):
            kind, session_id = "start", None
        elif m := SESSION_PATH.search(path):
            kind, session_id = m.group(2), m.group(1)
        else:
            return Result(404, {"error": "not found"}), {"pairing": pid, "note": "unknown endpoint"}

        try:
            payload = json.loads(body or b"null")
            seq = int(payload["seq"])
        except (ValueError, KeyError, TypeError):
            return Result(400, {"error": "invalid JSON or missing seq"}), \
                {"kind": kind, "pairing": pid, "note": "invalid body"}

        record: dict = {"kind": kind, "pairing": pid, "seq": seq, "body": _preview(kind, payload)}
        now = self.clock()

        if kind == "start":
            session_id = str(payload.get("sessionId") or "")
            if not session_id:
                record["note"] = "missing sessionId"
                return Result(400, {"error": "missing sessionId"}), record
        record["session"] = session_id
        session = self.sessions.get((pid, session_id))

        if session is None and kind != "start":
            record["note"] = "unknown session: the app will re-announce it"
            return Result(404, {"error": "unknown session"}), record

        if session is not None and seq <= session.last_seq:
            record["note"] = f"duplicate (seq {seq} already seen): retry, ignored"
            return Result(200, {"duplicate": True}), record

        gap = session is not None and seq > session.last_seq + 1
        if session is None:
            session = self._new_session(payload, now, device)
            if self.ready.pop(pid, None) is not None:   # the session takes over from the standby
                self._publish("pairing", self._pairing_status())
            record["note"] = f"new session, sport {session.sport}, groups {', '.join(session.groups)}"
            if session.profile:
                record["note"] += ", with profile"
        else:
            session.last_seq = seq
            session.last_seen = now
            record["note"] = getattr(self, f"_on_{kind}")(session, payload)
        if gap:
            record["note"] += f" — gap before seq {seq}"
        self._publish("session", session.meta(now, self.idle_seconds))
        return Result(200, {}), record

    def _pair(self, body: bytes) -> tuple[Result, dict]:
        try:
            payload = json.loads(body or b"null")
            if not isinstance(payload, dict):
                raise ValueError
        except ValueError:
            return Result(400, {"error": "invalid JSON"}), {"kind": "pair", "note": "invalid body"}
        outcome = self.pairing.pair(payload)
        # The feed shows who tried to pair, never the code or the token.
        preview = {k: payload.get(k) for k in ("deviceId", "deviceName", "userName", "app") if k in payload}
        record = {"kind": "pair", "body": preview, "note": outcome.note}
        if outcome.status == 200:
            record["pairing"] = pairing_id(str(payload["deviceId"]))
            self._publish("pairing", self._pairing_status())
        return Result(outcome.status, outcome.payload), record

    def _standby(self, pid: str, body: bytes) -> tuple[Result, dict]:
        try:
            payload = json.loads(body or b"null")
            ready = payload["ready"]
            if not isinstance(ready, bool):
                raise TypeError
        except (ValueError, KeyError, TypeError):
            return Result(400, {"error": "missing ready"}), {"kind": "standby", "pairing": pid, "note": "invalid body"}
        if ready:
            self.ready[pid] = self.clock()
        else:
            self.ready.pop(pid, None)
        self._publish("pairing", self._pairing_status())
        note = "ready: the next session will be streamed" if ready else "standby withdrawn"
        return Result(200, {}), {"kind": "standby", "pairing": pid, "body": payload, "note": note}

    def _pairing_status(self) -> dict:
        """Pairing status plus `readyFor` (seconds since the last standby) for apps in standby."""
        status, now = self.pairing.status(), self.clock()
        for p in status["pairings"]:
            since = self.ready.get(p["id"])
            if since is not None and now - since < STANDBY_SECONDS:
                p["readyFor"] = round(now - since, 1)
        return status

    def _new_session(self, payload: dict, now: float, device: dict) -> Session:
        session = Session(payload, now, self.max_samples, device)
        pid = session.pairing_id
        self.sessions[(pid, session.id)] = session
        own = [k for k in self.sessions if k[0] == pid]
        for key in own[:max(0, len(own) - self.max_sessions)]:
            del self.sessions[key]
            self._publish("removed", {"pairing": pid, "id": key[1]})
        return session

    def _on_start(self, session: Session, payload: dict) -> str:
        session.announce(payload)
        return "session re-announced"

    def _on_samples(self, session: Session, payload: dict) -> str:
        samples = [s for s in payload.get("samples") or [] if isinstance(s, dict)]
        for sample in samples:
            session.samples.append(sample)
            session.stats.add(sample)
        self._publish("samples", {"pairing": session.pairing_id, "id": session.id, "samples": samples,
                                  "stats": session.stats.to_dict()})
        unknown = sorted({k for s in samples for k in s} - KNOWN_SAMPLE_KEYS)
        note = f"{len(samples)} sample{'s' if len(samples) != 1 else ''}"
        return note + (f", unknown keys {unknown}" if unknown else "")

    def _on_events(self, session: Session, payload: dict) -> str:
        kind = payload.get("type")
        if kind == "pause":
            session.paused = True
        elif kind == "resume":
            session.paused = False
            session.ended = False   # a stopped session can be continued in the app
        elif kind == "step" and isinstance(payload.get("step"), dict):
            # With the step's details: a later `workout` event may replace the plan.
            session.step = {**session.plan_step(payload["step"].get("index")), **payload["step"]}
        elif kind == "workout" and isinstance(payload.get("workout"), dict):
            session.workout = payload["workout"]
        elif kind == "workoutEnd":
            session.step = None
        elif kind == "lap" and isinstance(payload.get("lap"), dict):
            session.laps.append(payload["lap"])
        event = {k: v for k, v in payload.items() if k != "seq"}
        if kind == "step" and session.step:
            event["step"] = session.step
        session.events.append(event)
        self._publish("event", {"pairing": session.pairing_id, "id": session.id, "event": event})
        return f"event {kind}"

    def _on_end(self, session: Session, payload: dict) -> str:
        session.ended = True
        session.paused = False
        session.summary = payload.get("summary")
        session.dropped = int(payload.get("droppedSamples") or 0)
        return f"session ended, {session.dropped} samples dropped by the app"

    # ---- viewer ----

    def list_sessions(self, pid: str | None = None) -> list[dict]:
        """Newest first; all pairings, or only `pid`'s."""
        with self._lock:
            now = self.clock()
            return [s.meta(now, self.idle_seconds) for s in reversed(self.sessions.values())
                    if pid is None or s.pairing_id == pid]

    def snapshot(self, pid: str, session_id: str) -> dict | None:
        with self._lock:
            s = self.sessions.get((pid, session_id))
            if s is None:
                return None
            return {**s.meta(self.clock(), self.idle_seconds), "samples": list(s.samples),
                    "events": list(s.events), "laps": s.laps, "stats": s.stats.to_dict()}

    def pairing_status(self) -> dict:
        with self._lock:
            return self._pairing_status()

    def recent_feed(self, pid: str | None = None) -> list[dict]:
        with self._lock:
            return [r for r in self.feed if pid is None or r.get("pairing") == pid]


def _preview(kind: str, payload: dict) -> dict:
    """A small copy of the body for the feed: batches are cut to the last sample."""
    if kind == "samples" and isinstance(payload.get("samples"), list):
        samples = payload["samples"]
        return {"seq": payload.get("seq"), "samples": f"[{len(samples)} samples]",
                "lastSample": samples[-1] if samples else None}
    return payload
