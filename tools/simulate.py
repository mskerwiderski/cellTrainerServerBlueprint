#!/usr/bin/env python3
"""Stream a made-up cellTrainer session to a receiver, the way the app does.

For trying the viewer without a treadmill, and as a client-side example of
the protocol: one request at a time, `seq` across all requests, the same
`seq` and body on a retry, halve the batch on 413, and the whole session
again after a 404 (the receiver forgot it).

    python3 tools/simulate.py --url http://127.0.0.1:8000 --code K7QD-9M2X
    python3 tools/simulate.py --url ... --token TOKEN  # already paired (printed by --code)
    python3 tools/simulate.py ... --speedup 10        # ten simulated seconds per second
    python3 tools/simulate.py ... --sport ride        # power targets instead of pace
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

TYPES = {"Warm Up": "warmup", "Interval": "interval", "Recovery": "recovery", "Cool Down": "cooldown"}
# label, seconds, target: km/h for the run, W for the ride
STEPS = {
    "run": [("Warm Up", 600, 10.0)] + [("Interval", 240, 13.5), ("Recovery", 120, 8.0)] * 4
           + [("Interval", 240, 13.5), ("Cool Down", 480, 9.0)],
    "ride": [("Warm Up", 600, 150)] + [("Interval", 480, 245), ("Recovery", 240, 125)] * 2
            + [("Interval", 480, 245), ("Cool Down", 480, 120)],
}
WORKOUT = {"run": "5 x 4 min threshold", "ride": "3 x 8 min threshold"}
PROFILE = {
    "username": "alex", "firstName": "Alex", "lastName": "Example", "sex": "diverse",
    "birthDate": "1985-06-15", "weight": 70.0, "height": 176,
    "maxHr": 188, "maxHrSource": "manual", "restingHr": 52, "restingHrSource": "manual", "source": "manual",
    "zones": {
        "hr": {"run": {"lthr": 168, "scheme": "icu7", "bounds": [142, 150, 158, 167, 171, 178]},
               "ride": {"lthr": 162, "scheme": "icu7", "bounds": [131, 144, 151, 161, 165, 172]}},
        "pace": {"threshold": 13.0, "bounds": [9.75, 11.05, 11.96, 13.0, 13.78, 14.95]},
        "power": {"threshold": 280, "bounds": [154, 210, 252, 294, 336, 420]},
    },
}
GROUPS = ["core", "speed", "incline", "heartRate", "power", "cadence", "energy", "hrv", "rr",
          "muscleOxygen", "coreTemp", "roomClimate", "glucose", "workout", "profile"]


KEYS = {"speed": "speed elev", "incline": "incline", "heartRate": "hr", "power": "power", "cadence": "cadence stride",
        "energy": "kcal fatKcal carbKcal", "hrv": "dfa dfaArtifacts rmssd sdnn ectopic", "rr": "rr",
        "muscleOxygen": "smo2 o2hb hhb", "coreTemp": "coreTemp skinTemp hsi coreQuality",
        "roomClimate": "roomTemp humidity", "glucose": "glucose"}
GROUP_OF = {key: group for group, keys in KEYS.items() for key in keys.split()}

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
    MAX_BATCH = 120

    def __init__(self, url: str, token: str) -> None:
        self.base = url.rstrip("/")
        self.token = token
        self.seq = 0
        self.log: list[tuple[str, dict]] = []   # the whole session, in order; samples one by one
        self.next = 0                           # the first entry the receiver does not have yet
        self.batch = self.MAX_BATCH

    def post(self, path: str, body: dict) -> None:
        """Queue one message and deliver everything that waits, in order."""
        if "samples" in body:
            self.log += [(path, {"samples": [sample]}) for sample in body["samples"]]
        else:
            self.log.append((path, body))
        while self.next < len(self.log):
            self._deliver()

    def _message(self) -> tuple[str, dict, int]:
        """The next request, and how many entries of the log it covers."""
        path, body = self.log[self.next]
        if "samples" not in body:
            return path, body, 1
        samples: list[dict] = []
        for other, more in self.log[self.next:self.next + self.batch]:
            if other != path or "samples" not in more:
                break
            samples += more["samples"]
        return path, {"samples": samples}, len(samples)

    def _deliver(self) -> None:
        """Send one request; retry with the same `seq` and body until there is an answer."""
        path, body, count = self._message()
        body = {**body, "seq": self.seq}
        self.seq += 1
        delay = 1.0
        while True:
            status = self._send(path, body)
            if 200 <= status < 300:
                self.next += count
                return
            if status in (401, 403):
                sys.exit(f"not paired ({status}): pair again with --code")
            if status == 404 and self.next > 0:
                print("  404: receiver lost the session, sending it again from the start")
                if self.next == 1:              # lost again right after the start: do not hammer
                    time.sleep(delay)
                self.next = 0
                return
            if status == 413 and count > 1:
                self.batch = max(1, count // 2)
                print(f"  413: at most {self.batch} samples per request")
                return
            if 400 <= status < 500 and status != 429:
                print(f"  {status}: dropped")
                self.next += count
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
    ride = args.sport == "ride"
    steps = STEPS[args.sport] if not args.no_workout else [("Free", int(args.minutes * 60), 170 if ride else 10.5)]
    if not args.no_workout and args.minutes:
        scale = args.minutes * 60 / sum(s[1] for s in steps)
        steps = [(label, max(10, int(d * scale)), v) for label, d, v in steps]
    total = sum(s[1] for s in steps)
    pause_at = total // 2 if args.pause else -1

    if args.pin:
        pin_certificate(args.url, pin=args.pin)
    client = Client(args.url, args.token or pair(args.url, args.code, args.user))
    session_id = str(uuid.uuid4()).upper()
    start = datetime.now(timezone.utc)
    start_body = {
        "sessionId": session_id, "startedAt": iso(start), "timeZone": "Europe/Berlin", "sport": args.sport,
        "groups": ["core"] + [g for g in GROUPS[1:] if (not args.groups or g in args.groups.split(","))
                              and not (g == "workout" and args.no_workout) and not (g == "incline" and ride)
                              and not (g == "profile" and not args.profile)],
        "app": {"version": "simulator", "build": "0"},
    }
    groups = start_body["groups"]
    if "profile" in groups:
        start_body["profile"] = PROFILE
    if not args.no_workout:
        start_body["workout"] = {"name": WORKOUT[args.sport], "steps": [
            {"label": label, "type": TYPES[label], "duration": seconds,
             "target": {"power": target} if ride else {"speed": target, "incline": 1.0}}
            for label, seconds, target in steps]}
    client.post("/v1/sessions", start_body)
    print(f"session {session_id} started, {total} s simulated, speedup {args.speedup}")

    hr, dist, elev, kcal, fat, carb = 95.0, 0.0, 0.0, 0.0, 0.0, 0.0
    core, smo2, glucose, level = 37.1, 68.0, 104.0, 0.0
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
        # The belt takes a few seconds to the new speed, legs a few more to the new power.
        # Intervals come out a little off the target, every one differently.
        wanted = target * (1 + [0, 0.012, 0, 0.007, -0.013][step_index // 2 % 5] if label == "Interval" else 1)
        reach = 12 if ride else 0.45
        level += max(-reach, min(reach, wanted - level))
        power = max(0.0, level + rnd.uniform(-9, 9)) if ride else level * 21 + rnd.uniform(-6, 6)
        speed = (level / 0.0049) ** (1 / 3) * 0.92 if ride else level
        effort = level / 18 if ride else level      # about the same scale for both
        incline = 1.0
        aim = 60 + effort * 7.9 + active / 60 * 0.15
        hr += (aim - hr) * (0.03 if aim > hr else 0.024) + rnd.uniform(-0.4, 0.4)
        dist += speed / 3600
        elev += 0 if ride else speed / 3600 * 1000 * incline / 100
        cad = (91 if effort > 10 else 86) + rnd.uniform(-1.5, 1.5) if ride else 150 + speed * 1.9 + rnd.uniform(-1, 1)
        kj = power / 1000
        kcal += kj / 0.24 / 4.184
        fat_share = max(0.05, min(0.7, 1.2 - hr / 170))
        fat += kj / 0.24 / 4.184 * fat_share
        carb += kj / 0.24 / 4.184 * (1 - fat_share)
        dfa = max(0.3, min(1.4, 1.6 - (hr - 90) / 80 + rnd.uniform(-0.05, 0.05)))
        rr_ms = 60000 / hr
        core += (37.1 + (hr - 95) / 60 - core) * 0.004
        smo2 += ((75 - (effort - 8) * 4.6) - smo2) * 0.05 + rnd.uniform(-0.4, 0.4)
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
        batch.append({k: v for k, v in sample.items() if GROUP_OF.get(k, "core") in groups})
        lap_dist += speed / 3600
        lap_hr += hr
        lap_n += 1

        step_left -= 1
        if step_left == 0 and not args.no_workout:
            lap = {"index": step_index + 1, "label": label, "start": lap_start, "end": active,
                   "startDist": round(dist - lap_dist, 3), "endDist": round(dist, 3),
                   "avgSpeed": round(lap_dist / max(1, lap_n) * 3600, 2), "maxSpeed": round(speed, 2),
                   "avgHr": int(lap_hr / max(1, lap_n)), "avgPower": int(power), "avgCadence": int(cad),
                   "kcal": round(kcal - lap_kcal, 1), "elev": round(elev, 1)}
            _flush(client, session_id, batch)
            client.post(f"/v1/sessions/{session_id}/events", {"t": iso(now), "type": "lap", "lap": lap})
            lap_start, lap_dist, lap_hr, lap_n, lap_kcal = active, 0.0, 0.0, 0, kcal
            step_index += 1
            if step_index < len(steps):
                step_left = steps[step_index][1]
                client.post(f"/v1/sessions/{session_id}/events",
                            {"t": iso(now), "type": "step", "step": {"index": step_index, "label": steps[step_index][0]}})
            else:
                client.post(f"/v1/sessions/{session_id}/events", {"t": iso(now), "type": "workoutEnd"})
        if len(batch) >= min(120, max(1, args.speedup)):   # one request a second, like the app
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
    ap.add_argument("--sport", choices=["run", "ride"], default="run", help="default: run")
    ap.add_argument("--groups", default="", help="comma-separated groups to send, e.g. speed,heartRate (default: all)")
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
