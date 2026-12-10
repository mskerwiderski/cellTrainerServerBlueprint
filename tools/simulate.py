#!/usr/bin/env python3
"""Stream a made-up cellTrainer session to a receiver, the way the app does.

For trying the viewer without a treadmill, and as a client-side example of
the protocol: one request at a time, `seq` across all requests, the same
`seq` and body on a retry, re-announce after 404, halve the batch on 413.

    python3 tools/simulate.py --url http://127.0.0.1:8000 --code K7QD-9M2X
    python3 tools/simulate.py --url ... --token TOKEN  # already paired (printed by --code)
    python3 tools/simulate.py ... --speedup 10        # ten simulated seconds per second
    python3 tools/simulate.py ... --minutes 5 --no-workout --no-profile
    python3 tools/simulate.py ... --code ... --user Alex  # the name on its page
    python3 tools/simulate.py --url https://mac.local:8000 --code K7QD-9M2X-H3TA-W8RN-C4FZ
                                                      # LAN=tls: the long code pins the certificate

With a long code (LAN=tls) the simulator checks the certificate's hash against
the code's fingerprint part, as the app does, and prints a --pin for later
runs with --token. (It reads the certificate in a separate connection first,
which is fine for a test tool; the app checks the very connection it uses.)

Pairing with --code adds the simulator as one more paired app (a user page of
its own); apps paired before stay paired.

Standard library only. The data are synthetic (an interval run with heart
rate following the load, and a made-up profile); they belong to nobody.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import math
import random
import ssl
import sys
import time
import urllib.error
import urllib.request
import uuid
from datetime import datetime, timedelta, timezone
from urllib.parse import urlsplit

STEPS = [("Warm-up", 300, 9.0), ("Interval", 180, 13.5), ("Recovery", 120, 8.5),
         ("Interval", 180, 13.5), ("Recovery", 120, 8.5), ("Interval", 180, 13.5),
         ("Recovery", 120, 8.5), ("Cool-down", 300, 8.0)]
PROFILE = {
    "username": "alex", "firstName": "Alex", "lastName": "Example", "sex": "diverse",
    "birthDate": "1985-06-15", "weight": 70.0, "height": 176,
    "maxHr": 188, "maxHrSource": "manual", "restingHr": 52, "restingHrSource": "manual", "source": "manual",
    "zones": {
        "hr": {"run": {"lthr": 168, "scheme": "icu7", "bounds": [109, 134, 150, 160, 166, 188]}},
        "pace": {"threshold": 13.0, "bounds": [9.75, 11.05, 11.96, 13.0, 13.78, 14.95]},
        "power": {"threshold": 280, "bounds": [154, 210, 252, 294, 336, 420]},
    },
}
GROUPS = ["core", "speed", "incline", "heartRate", "power", "cadence", "energy", "hrv", "rr",
          "muscleOxygen", "coreTemp", "roomClimate", "glucose", "workout", "profile"]


ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"   # as blueprint/pairing.py
CONTEXT: ssl.SSLContext | None = None            # set once a self-signed certificate is pinned


def normalize(code: str) -> str:
    return code.upper().replace("-", "").replace(" ", "").translate(str.maketrans("OIL", "011"))


def fingerprint_code(sha256_hex: str) -> str:
    bits = int(sha256_hex[:16], 16) >> 4
    return "".join(ALPHABET[(bits >> (5 * i)) & 31] for i in reversed(range(12)))


def pin_certificate(url: str, prefix: str | None = None, pin: str | None = None) -> str:
    """Trusts the receiver's self-signed certificate if its hash matches; returns the hash."""
    global CONTEXT
    parts = urlsplit(url)
    pem = ssl.get_server_certificate((parts.hostname, parts.port or 443))
    digest = hashlib.sha256(ssl.PEM_cert_to_DER_cert(pem)).hexdigest()
    if (prefix and fingerprint_code(digest) != prefix) or (pin and digest != pin.lower()):
        sys.exit("the receiver's certificate does not match the code: not this receiver")
    CONTEXT = ssl._create_unverified_context()   # the hash above is the trust
    return digest


def iso(dt: datetime) -> str:
    return dt.isoformat(timespec="milliseconds").replace("+00:00", "Z")


class Client:
    def __init__(self, url: str, token: str) -> None:
        self.base = url.rstrip("/")
        self.token = token
        self.seq = 0
        self.start_body: dict = {}

    def post(self, path: str, body: dict) -> None:
        """Send one request; retry until delivered, like the app's queue."""
        body = {**body, "seq": self.seq}
        self.seq += 1
        delay = 1.0
        while True:
            status = self._send(path, body)
            if 200 <= status < 300:
                return
            if status in (401, 403):
                sys.exit(f"not paired ({status}): pair again with --code")
            if status == 404 and path != "/v1/sessions":
                print("  404: receiver lost the session, re-announcing")
                self.post("/v1/sessions", self.start_body)
                body["seq"] = self.seq   # the original request moves behind the re-announce
                self.seq += 1
                continue
            if status == 413 and len(body.get("samples", [])) > 1:
                half = len(body["samples"]) // 2
                first, rest = body["samples"][:half], body["samples"][half:]
                print(f"  413: splitting {len(body['samples'])} samples")
                self.seq -= 1
                self.post(path, {"samples": first})
                self.post(path, {"samples": rest})
                return
            if 400 <= status < 500 and status != 429:
                print(f"  {status}: dropped")
                return
            print(f"  {status or 'network error'}: retry in {delay:.0f} s")
            time.sleep(delay)
            delay = min(delay * 2, 30)

    def _send(self, path: str, body: dict) -> int:
        return request(self.base + path, body, self.token)[0]


def request(url: str, body: dict, token: str | None = None) -> tuple[int, dict]:
    headers = {"Content-Type": "application/json"}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    req = urllib.request.Request(url, data=json.dumps(body).encode(), method="POST", headers=headers)
    try:
        with urllib.request.urlopen(req, timeout=10, context=CONTEXT) as resp:
            return resp.status, json.loads(resp.read() or b"{}")
    except urllib.error.HTTPError as e:
        return e.code, {}
    except OSError:
        return 0, {}


def pair(url: str, code: str, user: str) -> str:
    """POST /v1/pair with the code from the receiver's console; returns the token."""
    code = normalize(code)
    pin = ""
    if len(code) == 20:
        pin = pin_certificate(url, prefix=code[8:])
    status, answer = request(url.rstrip("/") + "/v1/pair",
                             {"code": code[:8], "deviceId": str(uuid.uuid4()).upper(), "deviceName": "Simulator",
                              "userName": user, "app": {"version": "simulator", "build": "0"}})
    reasons = {401: "wrong or expired code", 403: "no pairing window open (start the receiver with --pair)",
               429: "locked after too many wrong codes", 0: "receiver not reachable"}
    if status != 200:
        sys.exit(f"pairing failed ({status}): {reasons.get(status, 'unexpected answer')}")
    again = f"--token {answer['token']}" + (f" --pin {pin}" if pin else "")
    print(f"paired with {answer.get('receiverName')}; next time: {again}")
    return answer["token"]


def run(args: argparse.Namespace) -> None:
    rnd = random.Random(7)
    steps = STEPS if not args.no_workout else [("Run", args.minutes * 60, 10.5)]
    if not args.no_workout and args.minutes:
        scale = args.minutes * 60 / sum(s[1] for s in STEPS)
        steps = [(label, max(10, int(d * scale)), v) for label, d, v in STEPS]
    total = sum(s[1] for s in steps)
    pause_at = total // 2 if args.pause else -1

    if args.pin:
        pin_certificate(args.url, pin=args.pin)
    client = Client(args.url, args.token or pair(args.url, args.code, args.user))
    session_id = str(uuid.uuid4()).upper()
    start = datetime.now(timezone.utc)
    client.start_body = {
        "sessionId": session_id, "startedAt": iso(start), "timeZone": "Europe/Berlin", "sport": "run",
        "groups": [g for g in GROUPS if not (g == "workout" and args.no_workout)
                   and not (g == "profile" and not args.profile)],
        "app": {"version": "simulator", "build": "0"},
    }
    if args.profile:
        client.start_body["profile"] = PROFILE
    if not args.no_workout:
        client.start_body["workout"] = {"name": "4x3 min threshold",
                                        "steps": [{"label": s[0], "duration": s[1]} for s in steps]}
    client.post("/v1/sessions", client.start_body)
    print(f"session {session_id} started, {total} s simulated, speedup {args.speedup}")

    hr, dist, elev, kcal, fat, carb = 95.0, 0.0, 0.0, 0.0, 0.0, 0.0
    core, smo2, glucose = 37.1, 68.0, 104.0
    batch: list[dict] = []
    elapsed = active = 0
    step_index, step_left = 0, steps[0][1]
    lap_start, lap_dist, lap_hr, lap_n, lap_kcal = 0, 0.0, 0.0, 0, 0.0
    if not args.no_workout:
        client.post(f"/v1/sessions/{session_id}/events",
                    {"t": iso(start), "type": "step", "step": {"index": 0, "label": steps[0][0]}})
    paused_for = 0

    while active < total:
        wall = time.monotonic()
        elapsed += 1
        now = start + timedelta(seconds=elapsed)
        if active == pause_at and paused_for == 0:
            client.post(f"/v1/sessions/{session_id}/events", {"t": iso(now), "type": "pause"})
            paused_for = 1
        if 0 < paused_for <= 20:          # 20 s standing still, nothing recorded
            paused_for += 1
            if paused_for > 20:
                client.post(f"/v1/sessions/{session_id}/events", {"t": iso(now), "type": "resume"})
            _sleep(wall, args.speedup)
            continue

        active += 1
        label, _, target = steps[step_index]
        speed = target + rnd.uniform(-0.15, 0.15)
        incline = 1.0
        hr += ((60 + speed * 8.5) - hr) * 0.06 + rnd.uniform(-0.6, 0.6)
        dist += speed / 3600
        elev += speed / 3600 * 1000 * incline / 100
        power = speed * 21 + rnd.uniform(-6, 6)
        cad = 150 + speed * 2.2 + rnd.uniform(-1, 1)
        kj = power / 1000
        kcal += kj / 0.24 / 4.184
        fat_share = max(0.05, min(0.7, 1.2 - hr / 170))
        fat += kj / 0.24 / 4.184 * fat_share
        carb += kj / 0.24 / 4.184 * (1 - fat_share)
        dfa = max(0.3, min(1.4, 1.6 - (hr - 90) / 80 + rnd.uniform(-0.05, 0.05)))
        rr_ms = 60000 / hr
        core += (37.1 + (hr - 95) / 60 - core) * 0.004
        smo2 += ((75 - (speed - 8) * 6) - smo2) * 0.05 + rnd.uniform(-0.4, 0.4)
        glucose += math.sin(active / 300) * 0.05

        sample = {
            "t": iso(now), "elapsed": elapsed, "active": active, "dist": round(dist, 3),
            "speed": round(speed, 2), "elev": round(elev, 1), "incline": incline,
            "hr": int(hr), "power": int(power), "cadence": int(cad), "stride": int(speed / 3.6 / (cad / 60) * 100),
            "kcal": round(kcal, 1), "fatKcal": round(fat, 1), "carbKcal": round(carb, 1),
            "rmssd": round(max(3.0, 45 - (hr - 95) * 0.45 + rnd.uniform(-1.5, 1.5)), 1),
            "sdnn": round(max(4.0, 50 - (hr - 95) * 0.4 + rnd.uniform(-1.5, 1.5)), 1),
            "rr": [int(rr_ms * 1.024 + rnd.uniform(-8, 8)) for _ in range(max(1, round(hr / 60)))],
            "smo2": round(smo2, 1), "o2hb": round(smo2 * 0.6, 2), "hhb": round((100 - smo2) / 3, 2),
            "coreTemp": round(core, 2), "skinTemp": round(core - 3.1, 2), "hsi": round(max(0, (core - 37) * 4), 1),
            "coreQuality": 4, "roomTemp": 19.5, "humidity": 48.0, "glucose": int(glucose),
        }
        if active > 120:
            sample["dfa"] = round(dfa, 2)
            sample["dfaArtifacts"] = round(rnd.uniform(0, 3), 1)
        if active % 97 == 0:
            sample["ectopic"] = True
        batch.append(sample)
        lap_dist += speed / 3600
        lap_hr += hr
        lap_n += 1

        step_left -= 1
        if step_left == 0 and not args.no_workout:
            lap = {"index": step_index + 1, "label": label, "start": lap_start, "end": active,
                   "startDist": round(dist - lap_dist, 3), "endDist": round(dist, 3),
                   "avgSpeed": round(lap_dist / max(1, lap_n) * 3600, 2), "maxSpeed": round(target + 0.15, 2),
                   "avgHr": int(lap_hr / max(1, lap_n)), "avgPower": int(target * 21), "avgCadence": int(150 + target * 2.2),
                   "kcal": round(kcal - lap_kcal, 1), "elev": round(elev, 1)}
            _flush(client, session_id, batch)
            client.post(f"/v1/sessions/{session_id}/events", {"t": iso(now), "type": "lap", "lap": lap})
            lap_start, lap_dist, lap_hr, lap_n, lap_kcal = active, 0.0, 0.0, 0, kcal
            step_index += 1
            if step_index < len(steps):
                step_left = steps[step_index][1]
                client.post(f"/v1/sessions/{session_id}/events",
                            {"t": iso(now), "type": "step", "step": {"index": step_index, "label": steps[step_index][0]}})
        if len(batch) >= 2:
            _flush(client, session_id, batch)
        _sleep(wall, args.speedup)

    _flush(client, session_id, batch)
    client.post(f"/v1/sessions/{session_id}/end", {
        "t": iso(start + timedelta(seconds=elapsed)),
        "summary": {"elapsed": elapsed, "active": active, "dist": round(dist, 3), "elev": round(elev, 1),
                    "kcal": round(kcal, 1), "avgHr": int(hr), "avgSpeed": round(dist / active * 3600, 2)},
        "droppedSamples": 0,
    })
    print("session ended")


def _flush(client: Client, session_id: str, batch: list[dict]) -> None:
    if batch:
        client.post(f"/v1/sessions/{session_id}/samples", {"samples": list(batch)})
        batch.clear()


def _sleep(started: float, speedup: float) -> None:
    left = 1 / speedup - (time.monotonic() - started)
    if left > 0:
        time.sleep(left)


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--url", required=True, help="receiver base URL, e.g. http://127.0.0.1:8000")
    who = ap.add_mutually_exclusive_group(required=True)
    who.add_argument("--code", help="pairing code from the receiver's console: pair, then stream")
    ap.add_argument("--pin", help="with --token: SHA-256 of the receiver's self-signed certificate (LAN=tls)")
    who.add_argument("--token", help="token from an earlier pairing")
    ap.add_argument("--user", default="Simulator", help="user name sent with the pairing (default: Simulator)")
    ap.add_argument("--speedup", type=float, default=1.0, help="simulated seconds per real second")
    ap.add_argument("--minutes", type=float, default=0, help="stretch or shrink the workout to this length")
    ap.add_argument("--no-workout", action="store_true", help="free run without steps and laps")
    ap.add_argument("--no-pause", dest="pause", action="store_false", help="skip the pause in the middle")
    ap.add_argument("--no-profile", dest="profile", action="store_false", help="send no profile")
    args = ap.parse_args()
    if args.no_workout and not args.minutes:
        args.minutes = 20
    run(args)
    return 0


if __name__ == "__main__":
    sys.exit(main())
