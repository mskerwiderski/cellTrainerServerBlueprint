"""Pairing: which apps may stream to this receiver (PROTOCOL.md, "Pairing").

The operator opens a pairing window; the receiver prints a one-time code to
its console. The app sends that code to `POST /v1/pair` and gets a random
token back, which it sends as `Authorization: Bearer` from then on.

Each app (one `deviceId`: one user profile on one device) has a pairing of
its own, so two people sharing an iPad can both stream here. Pairing again
with the same `deviceId` replaces only that app's pairing; the old token
then gets 401.

In LAN mode with TLS the receiver's certificate is self-signed; the code
then carries 12 more characters, a prefix of the certificate's SHA-256,
which the app checks before it trusts the connection. The receiver only
checks the first 8 (the secret); the rest is public anyway.

The receiver keeps only the SHA-256 of each token. Pairings and receiver ID
live in `<state_dir>/state.json` and survive a restart.
"""
from __future__ import annotations

import hashlib
import hmac
import json
import os
import secrets
import time
import uuid
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Callable
from urllib.parse import quote, urlencode

# Crockford base32: no I, L, O, U, so codes read aloud and typed without mix-ups.
ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"
CODE_LENGTH = 8                 # 40 bits
FINGERPRINT_LENGTH = 12         # 60 bits of the certificate hash, LAN mode with TLS only
WINDOW_SECONDS = 600            # a code is valid for ten minutes
MAX_ATTEMPTS = 5                # wrong codes per window, then the window locks


def new_code() -> str:
    return "".join(secrets.choice(ALPHABET) for _ in range(CODE_LENGTH))


def normalize(code: str) -> str:
    """Accept what people type: lower case, dashes, spaces, O for 0, I/L for 1."""
    code = code.upper().replace("-", "").replace(" ", "")
    return code.translate(str.maketrans("OIL", "011"))


def display(code: str) -> str:
    return "-".join(code[i:i + 4] for i in range(0, len(code), 4))


def fingerprint_code(sha256_hex: str) -> str:
    """The first 60 bits of the certificate hash in the code alphabet, most significant first."""
    bits = int(sha256_hex[:16], 16) >> 4          # 64 bits → 60
    return "".join(ALPHABET[(bits >> (5 * i)) & 31] for i in reversed(range(FINGERPRINT_LENGTH)))


def pairing_link(base_url: str, code: str, name: str) -> str:
    """What the QR code holds: opens cellTrainer's pairing sheet with everything filled in."""
    query = urlencode({"url": base_url, "code": code, "name": name}, quote_via=quote)
    return f"celltrainer://live/pair?{query}"


def _iso(epoch: float) -> str:
    return datetime.fromtimestamp(epoch, timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")


def token_hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def pairing_id(device_id: str) -> str:
    """Stable per app, so a user's page keeps its address when the app pairs again."""
    return hashlib.sha256(device_id.encode()).hexdigest()[:12]


def display_name(device: dict) -> str:
    return device.get("userName") or device.get("deviceName") or "cellTrainer"


@dataclass
class Outcome:
    status: int
    payload: dict
    note: str


class Pairing:
    """The paired apps plus the pairing window. Not thread-safe; the Store locks."""

    def __init__(self, state_dir: Path, *, name: str = "cellTrainer Server Blueprint",
                 announce: Callable[[str], None] = print,
                 clock: Callable[[], float] | None = None,
                 fingerprint: str | None = None, link_url: str | None = None,
                 render_qr: Callable[[str], str] | None = None) -> None:
        self.path = Path(state_dir) / "state.json"
        self.name = name
        # LAN mode with TLS: the code carries this prefix of the certificate hash.
        self.fingerprint = fingerprint_code(fingerprint) if fingerprint else ""
        self.link_url = link_url          # the base URL the app uses, for the QR code
        self.render_qr = render_qr
        self.announce = announce
        self.clock = clock or time.time
        state = self._load()
        self.receiver_id: str = state.get("receiverId") or str(uuid.uuid4())
        self.devices: list[dict] = list(state.get("pairings") or [])
        if isinstance(state.get("pairing"), dict):        # state.json before 0.4.0: one pairing
            self.devices.append(state["pairing"])
        for device in self.devices:
            device.setdefault("pairingId", pairing_id(device.get("deviceId", "")))
        self.code: str | None = None
        self.expires = 0.0
        self.failures = 0
        if not state.get("receiverId") or "pairing" in state:
            self._save()

    # ---- state file ----

    def _load(self) -> dict:
        try:
            return json.loads(self.path.read_text())
        except FileNotFoundError:
            return {}

    def _save(self) -> None:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        tmp = self.path.with_suffix(".tmp")
        tmp.write_text(json.dumps({"receiverId": self.receiver_id, "pairings": self.devices}, indent=2))
        os.chmod(tmp, 0o600)
        os.replace(tmp, self.path)   # never a half-written file

    # ---- pairing window ----

    def open_window(self) -> None:
        self.code = new_code()
        self.expires = self.clock() + WINDOW_SECONDS
        self.failures = 0
        minutes = WINDOW_SECONDS // 60
        full = self.code + self.fingerprint
        self.announce(f"Pairing code: {display(full)}  (valid {minutes} minutes; "
                      f"enter it in cellTrainer under Settings → Platforms → Live Streaming)")
        if self.link_url:
            link = pairing_link(self.link_url, full, self.name)
            if self.render_qr:
                self.announce("Or scan this with the camera of the iPhone or iPad that runs cellTrainer:")
                self.announce(self.render_qr(link))
            self.announce(f"Pairing link: {link}")

    def _window_state(self) -> str:
        """open, locked (too many wrong codes), or closed."""
        now = self.clock()
        if self.code and now >= self.expires:
            self.code = None
        if self.code is None and not self.devices:
            self.open_window()        # an unpaired receiver always has a window open
        if self.code is None:
            return "closed"
        return "locked" if self.failures >= MAX_ATTEMPTS else "open"

    # ---- protocol ----

    def pair(self, body: dict) -> Outcome:
        code = body.get("code")
        device_id = str(body.get("deviceId") or "")
        if not isinstance(code, str) or not device_id:
            return Outcome(400, {"error": "code and deviceId are required"}, "invalid pairing request")
        state = self._window_state()
        if state == "closed":
            return Outcome(403, {"error": "pairing is not open"},
                           "pairing attempt, but no pairing window is open (start with --pair)")
        if state == "locked":
            return Outcome(429, {"error": "too many wrong codes"},
                           "pairing attempt while locked after too many wrong codes")
        # Only the secret part counts; an app may send the whole code.
        if not hmac.compare_digest(normalize(code)[:CODE_LENGTH].encode(), self.code.encode()):
            self.failures += 1
            left = MAX_ATTEMPTS - self.failures
            return Outcome(401, {"error": "wrong or expired code"},
                           f"wrong pairing code ({left} attempt{'s' if left != 1 else ''} left)")
        token = secrets.token_urlsafe(32)
        replaced = next((d for d in self.devices if d.get("deviceId") == device_id), None)
        device = {
            "pairingId": pairing_id(device_id),
            "deviceId": device_id,
            "deviceName": str(body.get("deviceName") or "cellTrainer"),
            "tokenSha256": token_hash(token),
            "pairedAt": _iso(self.clock()),
        }
        if isinstance(body.get("userName"), str) and body["userName"].strip():
            device["userName"] = body["userName"].strip()[:60]
        self.devices = [d for d in self.devices if d is not replaced] + [device]
        self.code = None
        self._save()
        note = f"paired with {display_name(device)} ({device['deviceName']})"
        if replaced:
            note += ", replacing its earlier pairing"
        return Outcome(200, {"token": token, "receiverId": self.receiver_id, "receiverName": self.name,
                             "protocol": 1}, note)

    def unpair(self, device: dict) -> str:
        self.devices = [d for d in self.devices if d is not device]
        self._save()
        self._window_state()          # nobody paired any more: a fresh code for the console
        return f"unpaired {display_name(device)}"

    def authorized(self, authorization: str | None) -> dict | None:
        """The pairing the Bearer token belongs to, or None."""
        if not authorization or not authorization.startswith("Bearer "):
            return None
        presented = token_hash(authorization[len("Bearer "):])
        found = None
        for device in self.devices:   # constant time per pairing, and no early exit
            if hmac.compare_digest(presented, device["tokenSha256"]):
                found = device
        return found

    def find(self, pid: str) -> dict | None:
        return next((d for d in self.devices if d["pairingId"] == pid), None)

    def status(self) -> dict:
        """For the viewer. Never contains the code or the token hash."""
        state = self._window_state()
        return {
            "receiverId": self.receiver_id,
            "receiverName": self.name,
            "paired": bool(self.devices),
            "pairings": [{"id": d["pairingId"], "name": display_name(d), "deviceName": d.get("deviceName"),
                          "pairedAt": d.get("pairedAt")} for d in self.devices],
            "window": state,
            "windowExpires": _iso(self.expires) if state != "closed" else None,
        }
