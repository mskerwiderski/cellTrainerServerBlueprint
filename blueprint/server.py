"""HTTP server: the protocol endpoints (paired app) and the live viewer (no login).

Standard library only. Configuration through the environment:

    STATE_DIR      where the pairings are kept, default ./state
    RECEIVER_NAME  name the app shows for this receiver
    PUBLIC_URL     optional https address the app uses; with it, the receiver
                   announces itself on the local network (Bonjour)
    LAN            `tls` or `http`: serve the local network directly, without a
                   TLS front. `tls` uses a self-signed certificate (the pairing
                   code then carries its fingerprint), `http` sends in clear
                   text. Binds 0.0.0.0 and announces https|http://<host>.local:PORT
    LAN_HOST       the .local name for LAN mode, default this machine's
    HOST           bind address, default 127.0.0.1 (0.0.0.0 in LAN mode)
    PORT           default 8000
    LOG_DIR        optional: append every accepted request body to
                   <LOG_DIR>/<sessionId>.jsonl, to see exactly what arrived

`--pair` (or PAIR=1) opens a pairing window even when apps are already
paired, to add another one; an unpaired receiver always has one. The code
appears in this console only, also as a QR code the phone's camera reads
when the receiver knows its URL (LAN mode or PUBLIC_URL).

The viewer's start page lists the paired users; each has a dashboard at
/u/<pairingId>. Statistics and the request log are at /u/<pairingId>/details,
the requests of all users at /requests.

The viewer is deliberately unauthenticated (this is a demo). Whoever reaches
it sees the streamed health data, so keep it on a private network.
"""
from __future__ import annotations

import argparse
import json
import mimetypes
import os
import queue
import re
import signal
import socket
import ssl
import subprocess
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from importlib import resources
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

from . import __version__, qr, tls
from .discovery import announce
from .pairing import Pairing, display_name
from .store import Store

MAX_BODY = 1_000_000          # bytes; larger batches get 413 and the app halves them
KEEPALIVE_SECONDS = 15
WEB = resources.files(__package__) / "web"
STATIC = {"/live.js", "/dash.css", "/dash.js", "/details.css", "/details.js", "/favicon.svg", "/apple-touch-icon.png", "/icon-192.png",
          "/icon-512.png", "/site.webmanifest", "/ui/tokens.css", "/ui/components.css"}
USER_PAGE = re.compile(r"/u/[0-9a-f]{12}/?")
DETAILS_PAGE = re.compile(r"/requests|/u/[0-9a-f]{12}/details")
SNAPSHOT = re.compile(r"/api/sessions/([0-9a-f]{12})/([^/]+)")


class Handler(BaseHTTPRequestHandler):
    store: Store
    log_dir: Path | None = None
    protocol_version = "HTTP/1.1"
    server_version = f"cellTrainerServerBlueprint/{__version__}"

    def log_message(self, fmt, *args):  # the request feed is the log
        pass

    # ---- plumbing ----

    def send_json(self, status: int, payload) -> None:
        data = json.dumps(payload).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(data)

    def send_file(self, name: str) -> None:
        path = WEB.joinpath(name.lstrip("/"))
        data = path.read_bytes()
        if name.endswith(".html"):
            data = data.replace(b"{{version}}", __version__.encode())
        ctype = mimetypes.guess_type(name)[0] or "application/octet-stream"
        if name.endswith(".webmanifest"):
            ctype = "application/manifest+json"
        self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-cache")
        self.end_headers()
        self.wfile.write(data)

    def protocol(self, method: str) -> None:
        length = int(self.headers.get("Content-Length") or 0)
        if length > MAX_BODY:
            # Answer without reading the body, then drop the connection.
            self.close_connection = True
            result = self.store.reject(method, self.path, 413, f"body of {length} bytes too large")
            return self.send_json(result.status, result.payload)
        body = self.rfile.read(length) if length else b""
        result = self.store.handle(method, self.path, self.headers.get("Authorization"), body)
        logged = method == "POST" and not self.path.endswith("/v1/pair")   # never log codes
        if self.log_dir and result.status == 200 and logged and not result.payload.get("duplicate"):
            self.write_log(body)
        self.send_json(result.status, result.payload)

    def write_log(self, body: bytes) -> None:
        try:
            payload = json.loads(body)
        except ValueError:
            return
        session = payload.get("sessionId") or self.path.split("/")[-2]
        with open(self.log_dir / f"{session}.jsonl", "a") as f:
            f.write(json.dumps({"path": self.path, **payload}) + "\n")

    # ---- routes ----

    def do_POST(self):
        if "/v1/" in self.path:
            return self.protocol("POST")
        self.send_json(404, {"error": "not found"})

    def do_DELETE(self):
        if "/v1/" in self.path:
            return self.protocol("DELETE")
        self.send_json(404, {"error": "not found"})

    def do_GET(self):
        url = urlsplit(self.path)
        path = url.path
        pid = (parse_qs(url.query).get("pairing") or [None])[0]
        if "/v1/" in path:
            return self.protocol("GET")
        if path == "/" or USER_PAGE.fullmatch(path):
            return self.send_file("/index.html")
        if DETAILS_PAGE.fullmatch(path):
            return self.send_file("/details.html")
        if path in STATIC:
            return self.send_file(path)
        if path == "/healthz":
            return self.send_json(200, {"ok": True, "version": __version__})
        if path == "/api/sessions":
            return self.send_json(200, {"idleSeconds": self.store.idle_seconds,
                                        "sessions": self.store.list_sessions(pid)})
        if m := SNAPSHOT.fullmatch(path):
            snapshot = self.store.snapshot(m.group(1), m.group(2))
            return self.send_json(200 if snapshot else 404, snapshot or {"error": "unknown session"})
        if path == "/api/pairing":
            return self.send_json(200, self.store.pairing_status())
        if path == "/api/feed":
            return self.send_json(200, {"feed": self.store.recent_feed(pid)})
        if path == "/api/stream":
            return self.stream()
        self.send_json(404, {"error": "not found"})

    def stream(self) -> None:
        """Server-sent events: feed, session, samples, event, removed, pairing."""
        q = self.store.subscribe()
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Accel-Buffering", "no")
        self.end_headers()
        self.close_connection = True
        try:
            self.wfile.write(b"retry: 3000\n\n")
            self.wfile.flush()
            while True:
                try:
                    event, data = q.get(timeout=KEEPALIVE_SECONDS)
                    chunk = f"event: {event}\ndata: {json.dumps(data)}\n\n"
                except queue.Empty:
                    chunk = ": keepalive\n\n"
                self.wfile.write(chunk.encode())
                self.wfile.flush()
        except (BrokenPipeError, ConnectionResetError, TimeoutError):
            pass
        finally:
            self.store.unsubscribe(q)


class Server(ThreadingHTTPServer):
    daemon_threads = True   # open event streams must not block shutdown

    def handle_error(self, request, client_address):
        # A browser that refuses the self-signed certificate, a client that hangs up mid-handshake:
        # not worth a traceback.
        if isinstance(sys.exc_info()[1], (ssl.SSLError, ConnectionResetError, BrokenPipeError, TimeoutError)):
            return
        super().handle_error(request, client_address)


def make_server(store: Store, host: str, port: int, log_dir: Path | None = None,
                context: ssl.SSLContext | None = None) -> Server:
    handler = type("BoundHandler", (Handler,), {"store": store, "log_dir": log_dir})
    server = Server((host, port), handler)
    if context:
        # The handshake runs in the request's thread, so a slow client does not hold up accept().
        server.socket = context.wrap_socket(server.socket, server_side=True, do_handshake_on_connect=False)
    return server


def local_hostname() -> str:
    """This machine's Bonjour name, e.g. MacBook-Pro-Michael.local."""
    try:
        name = subprocess.run(["scutil", "--get", "LocalHostName"], capture_output=True,
                              text=True, check=True).stdout.strip()
    except (OSError, subprocess.CalledProcessError):
        name = socket.gethostname().split(".")[0]
    return f"{name}.local"


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(prog="python3 -m blueprint", description="cellTrainer Live receiver and viewer")
    ap.add_argument("--pair", action="store_true",
                    help="open a pairing window to add another app; the paired ones stay paired")
    ap.add_argument("--lan", choices=("tls", "http"), default=os.environ.get("LAN") or None,
                    help="serve the local network directly: tls (self-signed, pinned) or http (clear text)")
    args = ap.parse_args(argv)
    if os.environ.get("LIVE_TOKEN"):
        print("LIVE_TOKEN is no longer used: the app pairs with a code from this console.", file=sys.stderr)
    if args.lan not in (None, "tls", "http"):
        ap.error(f"LAN must be tls or http, not {args.lan}")
    state_dir = Path(os.environ.get("STATE_DIR", "state"))
    port = int(os.environ.get("PORT", "8000"))
    host = os.environ.get("HOST", "0.0.0.0" if args.lan else "127.0.0.1")
    public_url = os.environ.get("PUBLIC_URL")
    context, cert_hash = None, None
    if args.lan:
        lan_host = os.environ.get("LAN_HOST") or local_hostname()
        scheme = "https" if args.lan == "tls" else "http"
        public_url = f"{scheme}://{lan_host}:{port}"
        if args.lan == "tls":
            cert, key = tls.ensure_certificate(state_dir, lan_host)
            context, cert_hash = tls.server_context(cert, key), tls.fingerprint(cert)
    pairing = Pairing(state_dir,
                      name=os.environ.get("RECEIVER_NAME") or "cellTrainer Server Blueprint",
                      announce=lambda line: print(line, flush=True),
                      fingerprint=cert_hash, link_url=public_url, render_qr=qr.render)
    log_dir = Path(os.environ["LOG_DIR"]) if os.environ.get("LOG_DIR") else None
    if log_dir:
        log_dir.mkdir(parents=True, exist_ok=True)
    server = make_server(Store(pairing), host, port, log_dir, context)
    print(f"cellTrainer Server Blueprint {__version__} on {'https' if context else 'http'}://{host}:{port}",
          flush=True)
    if args.lan == "tls":
        print(f"LAN mode, encrypted: {public_url} (self-signed certificate, SHA-256 {cert_hash})", flush=True)
    elif args.lan == "http":
        print(f"LAN mode, NOT encrypted: {public_url} — data and token travel in clear text "
              "over the local network", flush=True)
    for device in pairing.devices:
        print(f"Paired with {display_name(device)} ({device.get('deviceName')}) since {device.get('pairedAt')}",
              flush=True)
    if (args.pair or os.environ.get("PAIR", "").lower() in ("1", "true", "yes")) and pairing.devices:
        pairing.open_window()
    else:
        pairing.status()          # unpaired: opens the window and prints the code
    announcer = announce(pairing.name, port, pairing.receiver_id, public_url,
                         log=lambda line: print(line, flush=True),
                         tls={"tls": "pinned", "http": "none"}.get(args.lan or "")) if public_url else None
    # `kill` / `docker stop` send SIGTERM: leave through the finally below, so
    # the announcement does not outlive the receiver.
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(0))
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        if announcer:
            announcer.terminate()
    return 0
