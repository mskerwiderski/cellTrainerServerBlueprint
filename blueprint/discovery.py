"""Bonjour announcement (PROTOCOL.md, "Discovery"), optional.

With PUBLIC_URL set, or in LAN mode, the receiver announces itself as
`_ctlive._tcp` so the app lists it on the local network and the user does not
type the URL. The TXT record carries that URL; the announced host and port
are not used. `tls` tells the app what to expect in LAN mode: `pinned` (a
self-signed certificate, the long pairing code) or `none` (plain http).

Standard library only: the system's own tool does the announcing — `dns-sd`
on macOS, `avahi-publish-service` on Linux with Avahi. Without either, the
URL is typed into the app as before.
"""
from __future__ import annotations

import shutil
import subprocess
from collections.abc import Callable
from urllib.parse import urlsplit

SERVICE = "_ctlive._tcp"


def valid_url(url: str) -> bool:
    """https anywhere; plain http only for a .local name (LAN mode), as the app accepts it."""
    parts = urlsplit(url)
    if not parts.hostname:
        return False
    return parts.scheme == "https" or (parts.scheme == "http" and parts.hostname.endswith(".local"))


def txt(receiver_id: str, url: str, tls: str | None = None) -> list[str]:
    record = ["v=1", f"id={receiver_id}", f"url={url.rstrip('/')}"]
    return record + [f"tls={tls}"] if tls else record


def command(name: str, port: int, receiver_id: str, url: str,
            which: Callable[[str], str | None] = shutil.which,
            tls: str | None = None) -> list[str] | None:
    """The announcing command line, or None when no tool is installed."""
    record = txt(receiver_id, url, tls)
    if which("dns-sd"):
        return ["dns-sd", "-R", name, SERVICE, "local", str(port), *record]
    if which("avahi-publish-service"):
        return ["avahi-publish-service", name, SERVICE, str(port), *record]
    return None


def announce(name: str, port: int, receiver_id: str, url: str,
             log: Callable[[str], None] = print,
             which: Callable[[str], str | None] = shutil.which,
             tls: str | None = None) -> subprocess.Popen | None:
    """Starts the announcement; it lasts until the returned process ends."""
    if not valid_url(url):
        log(f"PUBLIC_URL must be https://, or http:// on a .local name; not announcing: {url}")
        return None
    cmd = command(name, port, receiver_id, url, which, tls)
    if cmd is None:
        log("No dns-sd or avahi-publish-service: not announced on the local network; "
            "enter the URL in the app")
        return None
    proc = subprocess.Popen(cmd, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    log(f'Announced on the local network as "{name}" ({url.rstrip("/")})')
    return proc
