"""LAN mode: certificate, pairing code with fingerprint, QR link, TLS server."""
import hashlib
import json
import shutil
import ssl
import threading
import urllib.request
from urllib.parse import parse_qs, urlsplit

import pytest

from blueprint import qr, tls
from blueprint.pairing import (
    ALPHABET,
    CODE_LENGTH,
    Pairing,
    display,
    fingerprint_code,
    pairing_link,
)
from blueprint.server import make_server
from blueprint.store import Store

HASH = "ab" * 32


def test_fingerprint_code_is_60_bits_in_the_code_alphabet():
    code = fingerprint_code(HASH)
    assert len(code) == 12 and set(code) <= set(ALPHABET)
    # most significant 60 bits of the hash, 5 bits per character
    assert int("".join(f"{ALPHABET.index(c):05b}" for c in code), 2) == int(HASH[:15], 16)


def test_display_groups_of_four():
    assert display("K7QD9M2X") == "K7QD-9M2X"
    assert display("K7QD9M2XH3TAW8RNC4FZ") == "K7QD-9M2X-H3TA-W8RN-C4FZ"


def test_long_code_pairs_with_its_secret_part(tmp_path):
    lines = []
    p = Pairing(tmp_path, announce=lines.append, fingerprint=HASH,
                link_url="https://mac.local:8000", render_qr=lambda text: "[QR]")
    p.status()                                   # unpaired: opens the window
    full = p.code + fingerprint_code(HASH)
    assert display(full) in lines[0]
    assert "[QR]" in lines and any(line.startswith("Pairing link: celltrainer://") for line in lines)
    out = p.pair({"code": display(full), "deviceId": "d1"})
    assert out.status == 200


def test_short_code_still_pairs_without_tls(tmp_path):
    lines = []
    p = Pairing(tmp_path, announce=lines.append)
    p.status()
    assert len(p.code) == CODE_LENGTH and len(lines) == 1   # no link known: no QR
    assert p.pair({"code": p.code, "deviceId": "d1"}).status == 200


def test_pairing_link():
    link = pairing_link("https://mac.local:8000", "K7QD9M2X", "Blueprint on Mac")
    parts = urlsplit(link)
    assert (parts.scheme, parts.netloc, parts.path) == ("celltrainer", "live", "/pair")
    assert parse_qs(parts.query) == {"url": ["https://mac.local:8000"], "code": ["K7QD9M2X"],
                                     "name": ["Blueprint on Mac"]}


def test_qr_render():
    text = qr.render("celltrainer://live/pair?code=K7QD9M2X")
    lines = text.splitlines()
    assert len(lines) > 10 and all(line.endswith("\x1b[0m") for line in lines)


needs_openssl = pytest.mark.skipif(not shutil.which("openssl"), reason="openssl not installed")


@needs_openssl
def test_certificate_is_made_once(tmp_path):
    cert, key = tls.ensure_certificate(tmp_path, "mac.local")
    first = tls.fingerprint(cert)
    assert len(first) == 64 and oct(key.stat().st_mode)[-3:] == "600"
    assert tls.fingerprint(tls.ensure_certificate(tmp_path, "mac.local")[0]) == first


@needs_openssl
def test_tls_server_answers_ping(tmp_path):
    cert, key = tls.ensure_certificate(tmp_path, "mac.local")
    pairing = Pairing(tmp_path, announce=lambda _: None, fingerprint=tls.fingerprint(cert))
    pairing.status()
    store = Store(pairing)
    token = store.pairing.pair({"code": pairing.code, "deviceId": "d1"}).payload["token"]
    server = make_server(store, "127.0.0.1", 0, context=tls.server_context(cert, key))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    try:
        client = ssl.create_default_context(cafile=str(cert))
        client.check_hostname = False
        request = urllib.request.Request(f"https://127.0.0.1:{server.server_address[1]}/v1/ping",
                                         headers={"Authorization": f"Bearer {token}"})
        with urllib.request.urlopen(request, context=client) as response:
            assert json.loads(response.read())["receiverId"] == pairing.receiver_id
        # what the app sees: the served certificate's hash starts with the code's fingerprint part
        pem = ssl.get_server_certificate(("127.0.0.1", server.server_address[1]))
        der = ssl.PEM_cert_to_DER_cert(pem)
        assert fingerprint_code(hashlib.sha256(der).hexdigest()) == pairing.fingerprint
    finally:
        server.shutdown()
        server.server_close()
