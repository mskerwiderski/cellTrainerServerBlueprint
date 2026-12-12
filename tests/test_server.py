import http.client
import json
import threading

import pytest

from blueprint import __version__
from blueprint.pairing import Pairing, pairing_id
from blueprint.server import make_server
from blueprint.store import Store

SID = "SESSION-1"
PID = pairing_id("D1")
TOKEN = ""


@pytest.fixture
def server(tmp_path):
    lines = []
    pairing = Pairing(tmp_path, announce=lines.append)
    pairing.status()
    srv = make_server(Store(pairing), "127.0.0.1", 0)
    thread = threading.Thread(target=srv.serve_forever, daemon=True)
    thread.start()
    srv.code = lines[-1].split("code: ")[1].split()[0]
    yield srv
    srv.shutdown()
    srv.server_close()


@pytest.fixture
def paired(server):
    global TOKEN
    status, raw = request(server, "POST", "/v1/pair", {"code": server.code, "deviceId": "D1"}, token=None)
    assert status == 200
    TOKEN = json.loads(raw)["token"]
    return server


def request(server, method, path, body=None, token="paired", headers=None):
    conn = http.client.HTTPConnection("127.0.0.1", server.server_address[1], timeout=5)
    token = TOKEN if token == "paired" else token
    h = {"Authorization": f"Bearer {token}"} if token else {}
    data = json.dumps(body).encode() if body is not None else None
    if data is not None:
        h["Content-Type"] = "application/json"
    h.update(headers or {})
    conn.request(method, path, body=data, headers=h)
    resp = conn.getresponse()
    raw = resp.read()
    conn.close()
    return resp.status, raw


def test_ping_and_token(paired):
    status, raw = request(paired, "GET", "/v1/ping")
    assert status == 200 and json.loads(raw)["protocol"] == 1
    assert request(paired, "GET", "/v1/ping", token=None)[0] == 401


def test_pairing_api_and_unpair(paired):
    status, raw = request(paired, "GET", "/api/pairing", token=None)
    assert status == 200 and json.loads(raw)["paired"] is True
    assert request(paired, "DELETE", "/v1/pair")[0] == 200
    assert request(paired, "GET", "/v1/ping")[0] == 401
    assert json.loads(request(paired, "GET", "/api/pairing", token=None)[1])["paired"] is False


def test_session_flow_and_viewer_api(paired):
    server = paired
    assert request(server, "POST", "/v1/sessions", {"seq": 0, "sessionId": SID, "sport": "run"})[0] == 200
    samples = {"seq": 1, "samples": [{"t": "x", "elapsed": 1, "active": 1, "dist": 0.01, "hr": 120}]}
    assert request(server, "POST", f"/v1/sessions/{SID}/samples", samples)[0] == 200

    status, raw = request(server, "GET", "/api/sessions", token=None)
    listing = json.loads(raw)
    assert status == 200 and listing["sessions"][0]["id"] == SID

    assert listing["sessions"][0]["pairing"] == PID
    other = json.loads(request(server, "GET", "/api/sessions?pairing=000000000000", token=None)[1])
    assert other["sessions"] == []

    status, raw = request(server, "GET", f"/api/sessions/{PID}/{SID}", token=None)
    assert status == 200 and json.loads(raw)["stats"]["metrics"]["hr"]["last"] == 120
    assert request(server, "GET", f"/api/sessions/{PID}/nope", token=None)[0] == 404
    assert request(server, "GET", f"/api/sessions/{SID}", token=None)[0] == 404

    feed = json.loads(request(server, "GET", f"/api/feed?pairing={PID}", token=None)[1])["feed"]
    assert [r["kind"] for r in feed] == ["pair", "start", "samples"]


def test_oversized_body_gets_413(paired):
    server = paired
    conn = http.client.HTTPConnection("127.0.0.1", server.server_address[1], timeout=5)
    conn.putrequest("POST", f"/v1/sessions/{SID}/samples")
    conn.putheader("Authorization", f"Bearer {TOKEN}")
    conn.putheader("Content-Length", str(5_000_000))
    conn.endheaders()
    resp = conn.getresponse()
    assert resp.status == 413
    conn.close()


def test_pages_and_static_files(server):
    status, raw = request(server, "GET", "/", token=None)
    assert status == 200
    assert f"v{__version__}".encode() in raw and b"{{version}}" not in raw
    for path in ("/live.js", "/dash.js", "/dash.css", "/details.js", "/details.css", "/ui/tokens.css", "/site.webmanifest", "/icon-192.png"):
        assert request(server, "GET", path, token=None)[0] == 200, path
    assert request(server, "GET", "/healthz", token=None)[0] == 200
    assert request(server, "GET", "/u/0123456789ab", token=None)[0] == 200      # a user's page
    assert b"dash.js" in raw
    for path in ("/requests", "/u/0123456789ab/details"):                        # the technical pages
        status, raw = request(server, "GET", path, token=None)
        assert status == 200 and b"details.js" in raw and b"{{version}}" not in raw, path
    assert request(server, "GET", "/u/nope", token=None)[0] == 404
    assert request(server, "GET", "/u/nope/details", token=None)[0] == 404
    assert request(server, "GET", "/nope", token=None)[0] == 404
    assert request(server, "GET", "/../server.py", token=None)[0] == 404


def test_event_stream_delivers_updates(paired):
    server = paired
    conn = http.client.HTTPConnection("127.0.0.1", server.server_address[1], timeout=5)
    conn.request("GET", "/api/stream")
    resp = conn.getresponse()
    assert resp.getheader("Content-Type") == "text/event-stream"
    assert resp.fp.readline() == b"retry: 3000\n"
    resp.fp.readline()
    request(server, "GET", "/v1/ping")
    assert resp.fp.readline() == b"event: feed\n"
    data = json.loads(resp.fp.readline().removeprefix(b"data: "))
    assert data["kind"] == "ping" and data["status"] == 200
    conn.close()
