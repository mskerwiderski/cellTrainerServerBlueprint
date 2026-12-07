# cellTrainer Server Blueprint

A reference receiver for the **cellTrainer Live Protocol v1** ([PROTOCOL.md](PROTOCOL.md)), with a
small live viewer. cellTrainer is an iOS/iPadOS/macOS training app for treadmills, bikes and
rowers; it can stream a running session to a server the user runs. This repository shows what arrives there and what a receiver has to do with it.

It is a **demo and a starting point**, not a product: everything lives in memory, there is one
token, and the viewer has no login.

![Live view](docs/screenshot.jpg)

## What the viewer shows

- **Live** — state of the session (live, paused, silent, ended), the current workout step, a
  tile per metric with its current value, and a chart per metric over the session; pauses are
  shaded.
- **Statistics** — current, average, minimum and maximum per metric (pace derived for runs),
  totals (distance, climb, energy and its fat/carb split, RR intervals, ectopic beats), time in
  heart-rate and power ranges, laps, events, and the summary the app sends with `/end`.
- **Requests** — every request the app sent, newest first, with `seq`, status and what the
  receiver made of it (duplicate, gap, unknown keys, re-announce …). Click a row for the body.

Updates reach the browser over server-sent events; nothing polls.

## Quick start

Python 3.10 or newer, no dependencies:

```bash
export LIVE_TOKEN=$(openssl rand -hex 24)
python3 -m blueprint
```

Open <http://127.0.0.1:8000>. Without the app at hand, stream a made-up interval run (ten
simulated seconds per real second):

```bash
python3 tools/simulate.py --url http://127.0.0.1:8000 --token "$LIVE_TOKEN" --speedup 10
```

`tools/simulate.py --help` lists more options (`--minutes`, `--no-workout`, `--no-pause`). The
simulator is also a client-side example of the protocol: `seq` across all requests, the same
body on a retry, re-announce after `404`, half the batch after `413`.

### Docker

```bash
cp .env.example .env          # put a token into LIVE_TOKEN
docker compose up -d --build
```

The container listens on `127.0.0.1:8000` of the host.

## Connecting cellTrainer

The app only talks **HTTPS** (App Transport Security), so the receiver needs a TLS front:

- **Tailscale**: `tailscale serve --bg 8000` publishes it as `https://<machine>.<tailnet>.ts.net`
  inside your tailnet. The iPhone or iPad needs to be in the tailnet too.
- **Reverse proxy** with a certificate, for example Caddy:

  ```
  live.example.org {
      reverse_proxy 127.0.0.1:8000
  }
  ```

Then in cellTrainer: **Settings → Platforms → Live Streaming** — enter the HTTPS address and the
token, tap **Test**, switch it on (the app asks for consent once per host) and choose which data
groups to send. The next session streams.

The app appends `/v1/...` to whatever base URL you enter, so the protocol endpoints also work
under a path prefix (`https://example.org/live`). The viewer, however, expects to sit at the root
of its host: behind a prefix, let the proxy strip it (Caddy: `handle_path /live/*`).

## Configuration

| Variable | Default | Meaning |
|---|---|---|
| `LIVE_TOKEN` | — (required) | The token the app sends as `Authorization: Bearer …` |
| `HOST` | `127.0.0.1` (`0.0.0.0` in Docker) | Bind address |
| `PORT` | `8000` | Port |
| `LOG_DIR` | unset | If set, every accepted request body is appended to `<LOG_DIR>/<sessionId>.jsonl` |

## Security and privacy

- **The viewer has no login, on purpose.** Whoever can reach it sees the streamed data — heart
  rate, HRV, glucose and the like are health data. Keep it on a private network (tailnet, VPN,
  localhost). If you expose it publicly, put authentication in your proxy in front of everything
  except `/v1/*` (the app authenticates those requests with the token).
- The token is compared in constant time. Use a long random one; anyone who knows it can write
  sessions into the receiver.
- Data stay in memory unless `LOG_DIR` is set; a restart forgets them.
- This is a single-user demo. A real service needs per-user tokens, persistence, retention
  rules and authentication for the viewer.

## How it works

| File | Role |
|---|---|
| [`blueprint/store.py`](blueprint/store.py) | The protocol, without HTTP: token check, `seq` handling, sessions, statistics, the request feed, live-update fan-out |
| [`blueprint/server.py`](blueprint/server.py) | HTTP server (standard library): protocol endpoints, viewer API, server-sent events |
| [`blueprint/web/`](blueprint/web) | The viewer: plain HTML, CSS and JavaScript, charts on `<canvas>` |
| [`tools/simulate.py`](tools/simulate.py) | Synthetic session streamed like the app does |
| [`PROTOCOL.md`](PROTOCOL.md) | The protocol (copy of the spec in the cellTrainer repository) |

What the receiver does with the protocol's edge cases:

| Situation | Answer | Why |
|---|---|---|
| Wrong or missing token | `401` | The app stops streaming and shows "token rejected" |
| `seq` already seen | `200`, ignored | It is a retry of a request whose answer got lost |
| `seq` jumps ahead | `200`, noted | Only a receiver that lost state causes gaps; carry on |
| Unknown session (e.g. after a restart) | `404` | The app re-announces the session and continues |
| Body over 1 MB | `413` | The app halves the batch |
| Unknown sample keys or event types | ignored, noted | Later protocol versions add fields without a new version |
| No request for 5 minutes | shown as *silent* | App killed or phone offline; a session may never send `/end` |
| `resume` after `/end` | session reopens | A stopped session can be continued in the app |

Limits: at most 20 sessions (the oldest is dropped) and 6 hours of samples per session in
memory; statistics always cover the whole session.

## Development

```bash
python3 -m venv .venv && . .venv/bin/activate
pip install -e . pytest ruff
pytest -q
ruff check --select E9,F .
```

The viewer's base styles (`blueprint/web/ui/`) are a copy of a shared design system; app-specific
styles go into `blueprint/web/app.css`. CI runs ruff and pytest on Python 3.10 and 3.12, builds
the image and scans for secrets.

## License

[MIT](LICENSE)
