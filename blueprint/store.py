"""Receiver state for the cellTrainer Live Protocol v1 (see PROTOCOL.md).

Pure logic without HTTP: `Store.handle` takes method, path, Authorization
header and body bytes and returns a status plus a JSON payload. The HTTP
server only maps requests onto it, and the tests drive it directly.

Everything lives in memory. A restart loses the history, but a running
session carries on: the app gets a 404 for its next request, re-announces
the session and keeps streaming (protocol section "Responses").
"""
from __future__ import annotations

import hmac
import json
import queue
import re
import threading
import time
from collections import deque
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Callable

PROTOCOL_VERSION = 1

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

SESSION_PATH = re.compile(r"/v1/sessions/([^/]+)/(samples|events|end)$")


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


@dataclass
class Result:
    status: int
    payload: dict


class Stats:
    """Incremental session statistics, updated once per received sample."""

    def __init__(self) -> None:
        self.values: dict[str, dict] = {}
        self.last: dict[str, float] = {}
        self.histograms: dict[str, dict[int, int]] = {k: {} for k in HISTOGRAM_BINS}
        self.ectopic = 0
        self.rr_count = 0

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
        return {"metrics": metrics, "totals": dict(self.last), "histograms": histograms,
                "ectopic": self.ectopic, "rrIntervals": self.rr_count}


class Session:
    def __init__(self, body: dict, now: float, max_samples: int) -> None:
        self.id = str(body["sessionId"])
        self.samples: deque[dict] = deque(maxlen=max_samples)
        self.events: deque[dict] = deque(maxlen=1000)
        self.laps: list[dict] = []
        self.stats = Stats()
        self.summary: dict | None = None
        self.dropped = 0
        self.ended = False
        self.paused = False
        self.step: dict | None = None
        self.last_seq = int(body["seq"])
        self.last_seen = now
        self.announce(body)

    def announce(self, body: dict) -> None:
        """Session start, also when the app re-announces after a 404."""
        self.started_at = body.get("startedAt")
        self.time_zone = body.get("timeZone")
        self.sport = body.get("sport")
        self.groups = list(body.get("groups") or [])
        self.workout = body.get("workout")
        self.app = body.get("app") or {}

    def state(self, now: float, idle_seconds: float) -> str:
        if self.ended:
            return "ended"
        if now - self.last_seen > idle_seconds:
            return "silent"   # app killed, phone asleep, network gone
        return "paused" if self.paused else "live"

    def meta(self, now: float, idle_seconds: float) -> dict:
        last = self.samples[-1] if self.samples else {}
        return {
            "id": self.id, "startedAt": self.started_at, "timeZone": self.time_zone,
            "sport": self.sport, "groups": self.groups, "workout": self.workout, "app": self.app,
            "state": self.state(now, idle_seconds), "step": self.step,
            "elapsed": last.get("elapsed", 0), "active": last.get("active", 0), "dist": last.get("dist", 0),
            "samples": len(self.samples), "dropped": self.dropped, "lastSeq": self.last_seq,
            "idleFor": round(now - self.last_seen, 1), "summary": self.summary,
        }


class Store:
    """All sessions plus the request feed. Thread-safe; one instance per server."""

    def __init__(self, token: str, *, max_sessions: int = 20, max_samples: int = 6 * 3600,
                 idle_seconds: float = 300, feed_size: int = 200,
                 clock: Callable[[], float] = time.time) -> None:
        if not token:
            raise ValueError("a token is required")
        self.token = token
        self.max_sessions = max_sessions
        self.max_samples = max_samples
        self.idle_seconds = idle_seconds
        self.clock = clock
        self.sessions: dict[str, Session] = {}
        self.feed: deque[dict] = deque(maxlen=feed_size)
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
        expected = f"Bearer {self.token}".encode()
        if not hmac.compare_digest((authorization or "").encode(), expected):   # constant time
            return Result(401, {"error": "bad token"}), {"note": "rejected: wrong or missing token"}

        if method == "GET" and path.endswith("/v1/ping"):
            return Result(200, {"protocol": PROTOCOL_VERSION}), {"kind": "ping", "note": "connection test"}
        if method != "POST":
            return Result(404, {"error": "not found"}), {"note": "unknown endpoint"}

        if path.endswith("/v1/sessions"):
            kind, session_id = "start", None
        elif m := SESSION_PATH.search(path):
            kind, session_id = m.group(2), m.group(1)
        else:
            return Result(404, {"error": "not found"}), {"note": "unknown endpoint"}

        try:
            payload = json.loads(body or b"null")
            seq = int(payload["seq"])
        except (ValueError, KeyError, TypeError):
            return Result(400, {"error": "invalid JSON or missing seq"}), {"kind": kind, "note": "invalid body"}

        record: dict = {"kind": kind, "seq": seq, "body": _preview(kind, payload)}
        now = self.clock()

        if kind == "start":
            session_id = str(payload.get("sessionId") or "")
            if not session_id:
                record["note"] = "missing sessionId"
                return Result(400, {"error": "missing sessionId"}), record
        record["session"] = session_id
        session = self.sessions.get(session_id)

        if session is None and kind != "start":
            record["note"] = "unknown session: the app will re-announce it"
            return Result(404, {"error": "unknown session"}), record

        if session is not None and seq <= session.last_seq:
            record["note"] = f"duplicate (seq {seq} already seen): retry, ignored"
            return Result(200, {"duplicate": True}), record

        gap = session is not None and seq > session.last_seq + 1
        if session is None:
            session = self._new_session(payload, now)
            record["note"] = f"new session, sport {session.sport}, groups {', '.join(session.groups)}"
        else:
            session.last_seq = seq
            session.last_seen = now
            record["note"] = getattr(self, f"_on_{kind}")(session, payload)
        if gap:
            record["note"] += f" — gap before seq {seq}"
        self._publish("session", session.meta(now, self.idle_seconds))
        return Result(200, {}), record

    def _new_session(self, payload: dict, now: float) -> Session:
        session = Session(payload, now, self.max_samples)
        self.sessions[session.id] = session
        while len(self.sessions) > self.max_sessions:
            oldest = next(iter(self.sessions))
            del self.sessions[oldest]
            self._publish("removed", {"id": oldest})
        return session

    def _on_start(self, session: Session, payload: dict) -> str:
        session.announce(payload)
        return "session re-announced"

    def _on_samples(self, session: Session, payload: dict) -> str:
        samples = [s for s in payload.get("samples") or [] if isinstance(s, dict)]
        for sample in samples:
            session.samples.append(sample)
            session.stats.add(sample)
        self._publish("samples", {"id": session.id, "samples": samples, "stats": session.stats.to_dict()})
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
            session.step = payload["step"]
        elif kind == "lap" and isinstance(payload.get("lap"), dict):
            session.laps.append(payload["lap"])
        event = {k: v for k, v in payload.items() if k != "seq"}
        session.events.append(event)
        self._publish("event", {"id": session.id, "event": event})
        return f"event {kind}"

    def _on_end(self, session: Session, payload: dict) -> str:
        session.ended = True
        session.paused = False
        session.summary = payload.get("summary")
        session.dropped = int(payload.get("droppedSamples") or 0)
        return f"session ended, {session.dropped} samples dropped by the app"

    # ---- viewer ----

    def list_sessions(self) -> list[dict]:
        with self._lock:
            now = self.clock()
            return [s.meta(now, self.idle_seconds) for s in reversed(self.sessions.values())]

    def snapshot(self, session_id: str) -> dict | None:
        with self._lock:
            s = self.sessions.get(session_id)
            if s is None:
                return None
            return {**s.meta(self.clock(), self.idle_seconds), "samples": list(s.samples),
                    "events": list(s.events), "laps": s.laps, "stats": s.stats.to_dict()}

    def recent_feed(self) -> list[dict]:
        with self._lock:
            return list(self.feed)


def _preview(kind: str, payload: dict) -> dict:
    """A small copy of the body for the feed: batches are cut to the last sample."""
    if kind == "samples" and isinstance(payload.get("samples"), list):
        samples = payload["samples"]
        return {"seq": payload.get("seq"), "samples": f"[{len(samples)} samples]",
                "lastSample": samples[-1] if samples else None}
    return payload
