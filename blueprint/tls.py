"""A self-signed certificate for LAN mode (PROTOCOL.md, "Transport").

On the local network there is no certificate from a public CA. The receiver
makes its own once and keeps it in `<state_dir>/tls/`, so the apps that
pinned it stay paired across restarts. The pairing code carries a prefix of
its SHA-256 (pairing.fingerprint_code), which is how the app knows it talks
to this receiver and not to another device on the network.

The key is made by the `openssl` command (macOS, and Debian's ca-certificates
pull it in, so also python:*-slim); the standard library cannot make one.
"""
from __future__ import annotations

import hashlib
import os
import shutil
import ssl
import subprocess
from pathlib import Path

DAYS = 3650


def ensure_certificate(state_dir: Path, hostname: str) -> tuple[Path, Path]:
    """The certificate and key files, created on first use."""
    folder = Path(state_dir) / "tls"
    cert, key = folder / "cert.pem", folder / "key.pem"
    if cert.exists() and key.exists():
        return cert, key
    if not shutil.which("openssl"):
        raise RuntimeError("LAN=tls needs the openssl command to create a certificate")
    folder.mkdir(parents=True, exist_ok=True)
    subprocess.run(
        ["openssl", "req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:P-256",
         "-nodes", "-keyout", str(key), "-out", str(cert), "-days", str(DAYS),
         "-subj", f"/CN={hostname}",
         "-addext", f"subjectAltName=DNS:{hostname},DNS:localhost"],
        check=True, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
    os.chmod(key, 0o600)
    return cert, key


def fingerprint(cert: Path) -> str:
    """SHA-256 of the certificate (DER), hex, as the app computes it."""
    der = ssl.PEM_cert_to_DER_cert(Path(cert).read_text())
    return hashlib.sha256(der).hexdigest()


def server_context(cert: Path, key: Path) -> ssl.SSLContext:
    ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    ctx.minimum_version = ssl.TLSVersion.TLSv1_2
    ctx.load_cert_chain(cert, key)
    return ctx
