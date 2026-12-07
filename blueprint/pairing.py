"""Pairing: exactly one app may stream to this receiver (PROTOCOL.md, "Pairing").

The operator opens a pairing window; the receiver prints a one-time code to
its console. The app sends that code to `POST /v1/pair` and gets a random
token back, which it sends as `Authorization: Bearer` from then on. A new
pairing replaces the old one, so the previously paired app gets 401.

The receiver keeps only the SHA-256 of the token. Pairing and receiver ID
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

# Crockford base32: no I, L, O, U, so codes read aloud and typed without mix-ups.
ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"
CODE_LENGTH = 8                 # 40 bits
WINDOW_SECONDS = 600            # a code is valid for ten minutes
MAX_ATTEMPTS = 5                # wrong codes per window, then the window locks


def new_code() -> str:
    return "".join(secrets.choice(ALPHABET) for _ in range(CODE_LENGTH))


def normalize(code: str) -> str:
    """Accept what people type: lower case, dashes, spaces, O for 0, I/L for 1."""
    code = code.upper().replace("-", "").replace(" ", "")
    return code.translate(str.maketrans("OIL", "011"))


def display(code: str) -> str:
    return f"{code[:4]}-{code[4:]}"


def _iso(epoch: float) -> str:
    return datetime.fromtimestamp(epoch, timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")


def token_hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


@dataclass
class Outcome:
    status: int
    payload: dict
    note: str


class Pairing:
    """The one paired device plus the pairing window. Not thread-safe; the Store locks."""

    def __init__(self, state_dir: Path, *, name: str = "cellTrainer Server Blueprint",
                 announce: Callable[[str], None] = print,
                 clock: Callable[[], float] | None = None) -> None:
        self.path = Path(state_dir) / "state.json"
        self.name = name
        self.announce = announce
        self.clock = clock or time.time
        state = self._load()
        self.receiver_id: str = state.get("receiverId") or str(uuid.uuid4())
        self.device: dict | None = state.get("pairing")
        self.code: str | None = None
        self.expires = 0.0
        self.failures = 0
        if not state.get("receiverId"):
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
        tmp.write_text(json.dumps({"receiverId": self.receiver_id, "pairing": self.device}, indent=2))
        os.chmod(tmp, 0o600)
        os.replace(tmp, self.path)   # never a half-written file

    # ---- pairing window ----

    def open_window(self) -> None:
        self.code = new_code()
        self.expires = self.clock() + WINDOW_SECONDS
        self.failures = 0
        minutes = WINDOW_SECONDS // 60
        self.announce(f"Pairing code: {display(self.code)}  (valid {minutes} minutes; "
                      f"enter it in cellTrainer under Settings → Platforms → Live Streaming)")

    def _window_state(self) -> str:
        """open, locked (too many wrong codes), or closed."""
        now = self.clock()
        if self.code and now >= self.expires:
            self.code = None
        if self.code is None and self.device is None:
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
        if not hmac.compare_digest(normalize(code).encode(), self.code.encode()):
            self.failures += 1
            left = MAX_ATTEMPTS - self.failures
            return Outcome(401, {"error": "wrong or expired code"},
                           f"wrong pairing code ({left} attempt{'s' if left != 1 else ''} left)")
        token = secrets.token_urlsafe(32)
        replaced = self.device
        self.device = {
            "deviceId": device_id,
            "deviceName": str(body.get("deviceName") or "cellTrainer"),
            "tokenSha256": token_hash(token),
            "pairedAt": _iso(self.clock()),
        }
        self.code = None
        self._save()
        note = f"paired with {self.device['deviceName']}"
        if replaced:
            note += f", replacing {replaced.get('deviceName')}"
        return Outcome(200, {"token": token, "receiverId": self.receiver_id, "receiverName": self.name,
                             "protocol": 1}, note)

    def unpair(self) -> str:
        name = (self.device or {}).get("deviceName")
        self.device = None
        self._save()
        self._window_state()          # unpaired again: a fresh code for the console
        return f"unpaired {name}"

    def authorized(self, authorization: str | None) -> bool:
        if not self.device or not authorization or not authorization.startswith("Bearer "):
            return False
        presented = token_hash(authorization[len("Bearer "):])
        return hmac.compare_digest(presented, self.device["tokenSha256"])   # constant time

    def status(self) -> dict:
        """For the viewer. Never contains the code or the token hash."""
        state = self._window_state()
        return {
            "receiverId": self.receiver_id,
            "receiverName": self.name,
            "paired": self.device is not None,
            "deviceName": (self.device or {}).get("deviceName"),
            "pairedAt": (self.device or {}).get("pairedAt"),
            "window": state,
            "windowExpires": _iso(self.expires) if state != "closed" else None,
        }
