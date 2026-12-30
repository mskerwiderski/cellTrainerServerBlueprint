# cellTrainer Server Blueprint

A reference receiver for the **cellTrainer Live Protocol v1** ([PROTOCOL.md](PROTOCOL.md)), with a
small live viewer. cellTrainer is an iOS/iPadOS/macOS training app for treadmills, bikes and
rowers; it can stream a running session to a server the user runs. This repository shows what arrives there and what a receiver has to do with it.

It is a **demo and a starting point**, not a product: sessions live in memory and the viewer has
no login. Several apps can be paired, for example two people sharing an iPad, and each gets a page
of its own.

![The dashboard in the third of five rounds](docs/screenshot.jpg)

## What the viewer shows

The start page lists the **paired users** with their latest session. A name opens that user's
**dashboard** (`/u/<pairingId>`). It is made to be read from across the room and always fits the
screen completely, without scrolling: TV, laptop, tablet, phone.

- **At the top**, with a workout: how long it still goes, how much of it is done, which of the
  steps is on (warm-up and rest count too), next to the session's time and distance.
- **One sentence** says how it is going: on target or not, heart rate against the last interval,
  how far it fell in the recovery. It follows fixed rules in `dash.js`.
- **Three numbers**: pace, power or split against the target of the current step (without a
  workout, against the session average) with its zone, heart rate, and what is left of the step.
- **The session as a landscape**: what is done, coloured by training zone, and the steps still
  to come, with heart rate and SmO₂ (10 s average) on the same time axis. Point at it for the values. Seconds that
  never arrived stay a hatched hole.
- **Whole rounds on top of each other**, heart rate, with a band that shows the steps of a round in their
  zone colours. Rounds are found by length and target, not by the names of the steps. Without rounds: the
  intervals that ask for the same (a pyramid). Below, the **steps** around the running one with length,
  target, result and heart rate; one that was broken off and started again counts once, a skipped one stays
  in the list, faint. One long block or no workout: kilometres or splits.
- **Body and technique**, time in zones and totals, as far as the app streams them: DFA α1 with its range,
  SmO₂ with its trend, core temperature with its heat level.

Once a user switches Live on in the app, before Start, their page and the start page say
*connected — waiting for the session to start* instead of the last session.

Colour means the training zone (in the bottom row also the range of a value; the red dot says live): pace zones for a run, power zones for a ride,
power or split zones for rowing, heart rate zones only when the app sent none of these. A pause, the end and a lost signal (no data for
15 seconds) are said in words. The page speaks German or English, by the browser's language.

Behind it, for developers, `/u/<pairingId>/details` and `/requests`:

- **Statistics** — current, average, minimum and maximum per metric (pace derived for runs),
  totals (distance, climb, energy and its fat/carb split, RR intervals, ectopic beats), time in
  the athlete's heart-rate, power and pace (or split) zones when the app sent its profile (else in
  fixed ranges), the profile itself, laps, events, and the summary the app sends with `/end`.
- **Requests** — every request the app sent, newest first, with `seq`, status and what the
  receiver made of it (duplicate, gap, unknown keys, re-announce …). Click a row for the body.

Updates reach the browser over server-sent events; nothing polls.

## Quick start

Python 3.10 or newer, no dependencies:

```bash
python3 -m blueprint
```

It prints a **pairing code** (`Pairing code: K7QD-9M2X`, valid ten minutes) and keeps printing a
new one while no app is paired. Open <http://127.0.0.1:8000>. Without the app at hand, let the
simulator pair with that code and stream a made-up interval run (ten simulated seconds per real
second):

```bash
python3 tools/simulate.py --url http://127.0.0.1:8000 --code K7QD-9M2X --speedup 10
```

It prints a token for the next runs (`--token …`), so it doesn't need a new code each time.
`tools/simulate.py --help` lists more options (`--user` for the name on its page, `--sport ride`,
`--minutes`, `--groups speed,heartRate` for an app that streams less, `--no-workout`,
`--no-pause`, `--no-profile`). The simulator is also a client-side example of the protocol: pairing, `seq`
across all requests, the same body on a retry, the whole session again after `404`, half the batch after
`413`.

### Pairing

Each app pairs once ([PROTOCOL.md, "Pairing"](PROTOCOL.md#pairing)). In cellTrainer, an app is one
user profile on one device: two people sharing an iPad pair separately and stream to separate
pages. The code appears **only in the console**, never in the viewer, because the viewer has no
login. When the receiver knows the address the app uses (LAN mode or `PUBLIC_URL`), the console
also shows a **QR code**: scan it with the camera of the iPhone or iPad that runs cellTrainer, and
cellTrainer opens a pairing sheet with address and code filled in; one tap on **Pair**. Each
device scans for itself (the link opens on the device that scanned it). The pairings are kept in `state/state.json` (tokens as a hash only) and survive restarts.

- **Pair another app** (a second user, a new phone, the simulator): restart with
  `python3 -m blueprint --pair` and enter the new code. The apps paired before stay paired. An app
  that pairs again replaces only its own pairing; its page keeps its address.
- **Unpair** from the app: that removes its pairing and its sessions, nothing else. To remove all
  pairings, stop the receiver and delete `state/state.json`.
- Five wrong codes lock the window until it expires (ten minutes).
- A `state.json` of version 0.3 (one pairing) is converted on the first start.

### Docker

```bash
cp .env.example .env          # optional: a receiver name
docker compose up -d --build
docker compose logs blueprint # the pairing code
```

The container listens on `127.0.0.1:8000` of the host and keeps the pairings in the volume
`state`. For LAN mode set `LAN=tls` or `LAN=http` and `LAN_HOST=<host>.local` in `.env` and publish
the port on the LAN (`"8000:8000"` in `docker-compose.yml`); Bonjour usually does not reach out
of a container, so the app gets the address typed in (or from the QR code). To pair one more app: `PAIR=1 docker compose up -d --force-recreate`, then read the code
from the logs.

## Connecting cellTrainer

Three ways, by where the app and the receiver are:

| Mode | Start | The app uses | Pairing code |
|---|---|---|---|
| **LAN, encrypted** | `LAN=tls python3 -m blueprint` | `https://<host>.local:8000`, self-signed certificate, pinned | 20 characters |
| **LAN, not encrypted** | `LAN=http python3 -m blueprint` | `http://<host>.local:8000` | 8 characters |
| **Behind a TLS front** (Tailscale, proxy) | `python3 -m blueprint` | `https://…` with a public certificate | 8 characters |

### On the local network (no Tailscale, no proxy)

`LAN=tls` (or `--lan tls`) binds all interfaces, serves HTTPS with a **self-signed certificate**
it creates once in `state/tls/` (needs the `openssl` command), and announces
`https://<this Mac>.local:8000` via Bonjour. The pairing code then has 20 characters
(`K7QD-9M2X-H3TA-W8RN-C4FZ`): the first 8 are the secret, the last 12 a prefix of the
certificate's SHA-256. cellTrainer checks that prefix while pairing and from then on accepts only
that certificate, so another device on the network cannot pose as the receiver. Keep `state/tls/`:
a new certificate means pairing again. The browser warns once about the self-signed certificate
when you open the viewer.

`LAN=http` does the same without encryption: health data and the token travel **in clear text**
through your network, and the app says so. cellTrainer accepts `http://` only for `.local` names
and private IP addresses.

`LAN_HOST` overrides the `.local` name (default: this machine's Bonjour name). Tailscale works
alongside LAN mode with `tailscale serve --bg https+insecure://localhost:8000`.

### Behind a TLS front

Without `LAN`, the receiver listens on `127.0.0.1` in plain HTTP and needs a TLS front:

- **Tailscale**: `tailscale serve --bg 8000` publishes it as `https://<machine>.<tailnet>.ts.net`
  inside your tailnet. The iPhone or iPad needs to be in the tailnet too.
- **Reverse proxy** with a certificate, for example Caddy:

  ```
  live.example.org {
      reverse_proxy 127.0.0.1:8000
  }
  ```

Then in cellTrainer: **Settings → Platforms → Live Streaming** — enter the HTTPS address (or pick
the receiver from the list, see below), pair with the code from the console, switch streaming on (the app asks for consent once per receiver)
and choose which data groups to send, the profile among them. The next session streams.

**Found on the local network:** with `PUBLIC_URL` set to that HTTPS address, the receiver
announces itself via Bonjour (`_ctlive._tcp`, the URL in the TXT record) and the app lists it
under the URL field, so there is nothing to type but the code. It uses the system's own tool —
`dns-sd` on macOS, `avahi-publish-service` on Linux with Avahi — and works only while the phone
is on the same network. In Docker this usually does not work (no multicast into the container);
type the URL there.

```sh
PUBLIC_URL=https://<machine>.<tailnet>.ts.net RECEIVER_NAME="Blueprint on Mac" python3 -m blueprint
```

The app appends `/v1/...` to whatever base URL you enter, so the protocol endpoints also work
under a path prefix (`https://example.org/live`). The viewer, however, expects to sit at the root
of its host: behind a prefix, let the proxy strip it (Caddy: `handle_path /live/*`).

## Configuration

| Variable | Default | Meaning |
|---|---|---|
| `STATE_DIR` | `./state` (`/data` in Docker) | Where the pairings are kept |
| `RECEIVER_NAME` | `cellTrainer Server Blueprint` | The name the app shows for this receiver |
| `PUBLIC_URL` | unset | The HTTPS address the app uses. If set, the receiver announces it on the local network (Bonjour) and shows a pairing QR code. LAN mode sets it itself |
| `PAIR` | unset | `1`: open a pairing window at startup to add an app, like `--pair` |
| `LAN` | unset | `tls` or `http`: serve the local network directly (see "On the local network"); also `--lan` |
| `LAN_HOST` | this machine's Bonjour name | The `.local` name announced and put in the QR code in LAN mode |
| `HOST` | `127.0.0.1` (`0.0.0.0` in Docker and LAN mode) | Bind address |
| `PORT` | `8000` | Port |
| `LOG_DIR` | unset | If set, every accepted request body is appended to `<LOG_DIR>/<sessionId>.jsonl` |

## Security and privacy

- **The viewer has no login, on purpose.** Whoever can reach it sees the streamed data — heart
  rate, HRV, glucose and the like are health data, and the profile adds name, birth date, weight
  and zones. Keep it on a private network (tailnet, VPN,
  localhost, your home LAN). If you expose it publicly, put authentication in your proxy in front of everything
  except `/v1/*` (the app authenticates those requests with the token).
- Only paired apps can write, and each only to its own sessions. A token is random (256 bits),
  stored as a SHA-256 hash and compared in constant time. The pairing code is single-use, short-lived, rate-limited and only
  printed to the console; it is never logged, not even with `LOG_DIR`.
- **LAN modes:** `LAN=tls` encrypts and the app pins the certificate it learned from the code;
  the private key stays in `state/tls/key.pem` (mode 600). `LAN=http` encrypts nothing: anyone on
  the network can read the data and the token, and could stream in that app's name. Use it only
  on a network you trust.
- Session data stay in memory unless `LOG_DIR` is set; a restart forgets them (the pairings
  stay).
- The user pages are separate, but not private from each other: anyone who reaches the viewer
  sees every user. A real service needs authentication for the viewer, persistence and retention
  rules.

## How it works

| File | Role |
|---|---|
| [`blueprint/store.py`](blueprint/store.py) | The protocol, without HTTP: `seq` handling, sessions, statistics and zones, the request feed, live-update fan-out |
| [`blueprint/pairing.py`](blueprint/pairing.py) | The paired apps: pairing window and code, token check, state file |
| [`blueprint/discovery.py`](blueprint/discovery.py) | Bonjour announcement through `dns-sd` / `avahi-publish-service` |
| [`blueprint/tls.py`](blueprint/tls.py) | LAN mode: the self-signed certificate (via `openssl`), its fingerprint, the TLS context |
| [`blueprint/qr.py`](blueprint/qr.py) | The pairing QR code in the console ([`vendor/qrcodegen.py`](blueprint/vendor/qrcodegen.py), Project Nayuki, MIT) |
| [`blueprint/server.py`](blueprint/server.py) | HTTP server (standard library): protocol endpoints, viewer API, server-sent events |
| [`blueprint/web/`](blueprint/web) | The viewer, plain HTML, CSS and JavaScript: `live.js` loads the data, `dash.*` is the dashboard and the start page, `details.*` the technical pages |
| [`tools/simulate.py`](tools/simulate.py) | Synthetic session streamed like the app does |
| [`PROTOCOL.md`](PROTOCOL.md) | The protocol (copy of the spec in the cellTrainer repository) |

What the receiver does with the protocol's edge cases:

| Situation | Answer | Why |
|---|---|---|
| Not paired, or a token the app replaced by pairing again | `401` | The app stops streaming and asks to pair again |
| Wrong pairing code | `401`; after 5, `429` until the window expires | Guessing a 40-bit code online is hopeless |
| `seq` already seen | `200`, ignored | It is a retry of a request whose answer got lost |
| `seq` jumps ahead | `200`, noted | Only a receiver that lost state causes gaps; carry on |
| Unknown session (e.g. after a restart) | `404` | The app sends the whole session again and continues |
| Body over 1 MB | `413` | The app halves the batch |
| Unknown sample keys or event types | ignored, noted | Later protocol versions add fields without a new version |
| No request for 5 minutes | shown as *silent* | App killed or phone offline; a session may never send `/end` |
| `resume` after `/end` | session reopens | A stopped session can be continued in the app |
| `POST /v1/standby` | `200`; *connected* until the session starts, `ready: false`, or 180 s without a refresh | The app refreshes every 60 s while it waits; a killed app sends nothing |

Limits: at most 20 sessions per user (the oldest is dropped) and 6 hours of samples per session in
memory; statistics always cover the whole session.

## Development

```bash
python3 -m venv .venv && . .venv/bin/activate
pip install -e . pytest ruff
pytest -q
ruff check --select E9,F .
```

The dashboard has its own styles in `blueprint/web/dash.css`. The technical pages use a copy of a
shared design system (`blueprint/web/ui/`), with additions in `blueprint/web/details.css`. CI runs ruff and pytest on Python 3.10 and 3.12, builds
the image and scans for secrets.

## License

[MIT](LICENSE)
