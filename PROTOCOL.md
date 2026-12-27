# cellTrainer Live Protocol — v1

How cellTrainer streams a running session to a server the user configured. A receiver can be
built from this document alone. Reference receiver: this repository (`blueprint/`).

Status: a copy of `docs/live-protocol.md` in the cellTrainer repository, which stays
authoritative. Implemented in the app and in this receiver, including **pairing**, the
**`profile` group** and **several pairings per receiver** (all 2026-12-07), and receivers **on
the local network** (pinned self-signed certificate or plain `http`) with pairing by **QR code**
(2026-12-08), and **workout targets**, plan changes and the end of a workout (2026-12-12), and **standby** while the app waits for the session
to start (2026-12-20).

## Transport

- The user enters the receiver's **base URL** in the app and **pairs** with it (see
  [Pairing](#pairing)). Endpoints are appended to the base URL, so a receiver can live under a
  path prefix (`https://host/some/prefix` → `https://host/some/prefix/v1/sessions`).
- Three ways to connect:

  | Mode | Base URL | Trust | Pairing code |
  |---|---|---|---|
  | Public | `https://…` | certificate from a public CA, checked by the system (ATS) | 8 characters |
  | Local network, encrypted | `https://<host>.local:<port>` | self-signed certificate, **pinned** at pairing | 20 characters (8 + 12 fingerprint) |
  | Local network, unencrypted | `http://<host>.local:<port>` | none | 8 characters |

- `http://` is accepted **only for hosts on the local network**: names ending in `.local`,
  single-label names, private (`10/8`, `172.16/12`, `192.168/16`) and link-local (`169.254/16`)
  IPv4 addresses, link-local and unique-local IPv6 addresses. The app rejects `http://` for any
  other host. Over `http://` the token and all data travel in clear text over the local network;
  the app says so wherever such a pairing appears.
- **Pinning:** with a 20-character code the app accepts the receiver's certificate only if the
  first 60 bits of the SHA-256 of its DER encoding, in the code alphabet, equal the last 12
  characters of the code. On success it stores the full SHA-256 with the pairing and from then on
  accepts exactly that certificate, never system trust. A receiver that changes its certificate
  must be paired again; the app reports "certificate changed". With an 8-character code the app
  uses system trust, so a self-signed certificate fails ("not trusted").
- Every request except `POST /v1/pair` carries `Authorization: Bearer <token>`, with the token
  the receiver handed out at pairing.
- Request bodies are JSON (`Content-Type: application/json`, UTF-8). Response bodies are
  ignored by the app except where stated.
- The app sends **one request at a time per session** and waits for its answer before the next.
  Requests therefore arrive in order.
- Samples are recorded once per second and sent at once; what is recorded while a request is
  under way leaves with the next one. The app keeps
  **everything of the running session** in memory. After an outage of any length it sends what is
  missing, in order, in requests of **at most 120 samples**; events keep their place between them.

## Sequence numbers and idempotency

Every request body of a session carries `seq`, an integer that starts at `0` (session start) and
grows by 1 per request — across all request types of that session.

- A request whose `seq` the server has already seen is a **retry**: answer `2xx` and ignore it.
- A gap (`seq` > last + 1) can only mean the server lost state; accept it and continue.
- `POST /v1/sessions` may arrive again for the same `sessionId` (after a `404`). Treat it as
  idempotent. `seq` goes on counting, so after a `404` the first request is not `0`.

## Responses the app understands

| Status | App behaviour |
|---|---|
| `2xx` | delivered, continue |
| `401`, `403` | not paired (any more): stop streaming for this session, show "pair again" |
| `404` on a session URL | the receiver lost the session: send **all of it again**, from `POST /v1/sessions` on, with every sample, step and lap so far. A `404` right after a session start is retried with backoff |
| `413` | split the batch in half and retry |
| `429`, `5xx`, network error | keep everything, retry with exponential backoff (1 s, at most 10 s), honour `Retry-After` |
| anything else `4xx` | drop that request, continue with the next |

## Pairing

Only app instances the receiver's operator paired may send, each with a token of its own. A
static token cannot guarantee that (it can be typed into any number of devices), so the receiver
hands out tokens only through pairing. An **app instance** is one user profile on one device
(`deviceId`): two people sharing an iPad, each with a cellTrainer user of their own, are two app
instances and pair separately.

1. The receiver's operator opens a **pairing window**. The receiver shows a one-time **code** only
   where the operator is: its console, its own screen. Never on an unauthenticated web page and
   never in a response. An unpaired receiver keeps a window open.
2. The user enters the code in the app (`K7QD-9M2X`; case, dashes and spaces don't matter, `O`
   counts as `0`, `I` and `L` as `1`). The app sends it to `POST /v1/pair`.
3. The receiver answers with a fresh random token and closes the window. It stores only a hash of
   the token.
4. A receiver may keep **one or several** pairings; that is its choice. The reference receiver
   keeps several, adds one per pairing window and shows each on a page of its own. A receiver
   that keeps only one replaces it on every new pairing.
5. Pairing again with the **same `deviceId`** replaces that instance's pairing, never another's.
   A replaced token gets `401`; the app then asks the user to pair again.
6. Sessions belong to the pairing that started them. Requests with one token never reach or
   change another pairing's sessions.
7. Unpairing works from either side: `DELETE /v1/pair` ends the calling app's pairing only.

The code: 8 characters of Crockford base32 (`0-9`, `A-Z` without `I L O U`), 40 bits, used once,
valid for 10 minutes; after 5 wrong codes the window locks until it expires.

A receiver with a **self-signed certificate** shows a **20-character code**
(`K7QD-9M2X-H3TA-W8RN-C4FZ`): the 8 secret characters, then 12 characters of its certificate's
fingerprint (see [Transport](#transport)). The fingerprint part is not secret; it lets the app
check the certificate before it sends anything. The app sends only the first 8 characters in
`POST /v1/pair`; a receiver should also accept the full 20 and compare only the first 8.

### Pairing link (QR code)

Next to the typed code a receiver may show a **QR code** of the pairing link

```
celltrainer://live/pair?url=<base URL>&code=<code>&name=<receiver name>
```

with all three values percent-encoded and the code without dashes. Scanned with the system Camera
of the iPad that runs cellTrainer, the link opens the app with a confirmation sheet
(receiver name, address, encrypted or not, the profile it pairs). The app pairs only after the
user taps **Pair**; a link alone never pairs. The same rules apply as for typed input (`http://`
only on the local network, code length). The link carries the one-time code, so a receiver shows
it only where it shows the code.

## Discovery (optional)

On the local network a receiver may announce itself with Bonjour (DNS-SD), so the user picks it
from a list instead of typing the URL. Typing the URL always works; discovery only fills it in.

- Service type **`_ctlive._tcp`**, instance name = the receiver's display name.
- TXT record:

  | Key | Value |
  |---|---|
  | `v` | protocol version, `1` |
  | `id` | `receiverId` (as in `/v1/ping`) |
  | `url` | the receiver's base URL, as the user would type it |
  | `tls` | optional: `pinned` (self-signed certificate, 20-character code) or `none` (`http://`); absent = public CA |

- The app lists only announcements with `v=1` and a `url` it accepts (see
  [Transport](#transport)), shows name, host and the `tls` mode, and on selection puts `url` into
  the URL field. With `tls=pinned` it asks for the long code. Pairing then proceeds as above.
- The announced host and port are not used for server receivers: the base URL may be a
  different name (a reverse proxy, `tailscale serve`) than the machine that announces it.
- Bonjour stays within the local network. Receivers on another network (a VPS, a tailnet
  reached from outside) are entered by URL.
- An announcement proves nothing: any device on the network can announce any name. The code read
  off the receiver's own console or screen is what ties the pairing to the right receiver.

## Endpoints

### `POST /v1/pair` — pairing (no `Authorization`)

```json
{ "code": "K7QD9M2X", "deviceId": "3E0C…", "deviceName": "Michael (iPad)", "userName": "Michael",
  "app": { "version": "2.4", "build": "130" } }
```

`deviceId` identifies the app instance (one per device and user profile); `deviceName` names the
instance. `userName` (optional) is the cellTrainer user's profile name, for a receiver that shows
one page per user; when it is missing, `deviceName` stands in.

| Status | Meaning |
|---|---|
| `200` | paired: `{"token": "…", "receiverId": "<uuid>", "receiverName": "…", "protocol": 1}` |
| `400` | `code` or `deviceId` missing |
| `401` | wrong or expired code |
| `403` | no pairing window open |
| `429` | window locked after too many wrong codes |

The app keeps `token` and `receiverId` and sends the token as `Authorization: Bearer <token>`.

### `DELETE /v1/pair` — unpair

With the token. The receiver forgets this app's pairing, and may drop its sessions. Other
pairings stay. A receiver left without any pairing opens a new window.

### `GET /v1/ping`

Connection test. Must check the token. Answer `200` with
`{"protocol": 1, "receiverId": "<uuid>", "receiverName": "…"}`. The app checks that
`receiverId` is the one it paired with.

The app calls it from the settings screen ("Test") and every time the user switches streaming
on. Streaming is switched on per session: the switch turns itself off when a session ends and
after the app starts, and turns on only after a successful ping. A `401` here tells the app that
the receiver no longer knows this pairing; the app forgets it and asks the user to pair again.

### `POST /v1/standby` — ready for the next session (optional)

```json
{ "ready": true }
```

The user switched Live on in the app (after a successful ping) and has not started the session
yet. A receiver may say so, e.g. "Mia is connected — waiting for the session to start".
`{"ready": false}` withdraws it: the user switched Live off again, unpaired, or another user
profile took over.

- No `seq`: not part of a session. The app ignores the answer, so a receiver without this
  endpoint answers `404` and loses nothing.
- The app repeats `ready: true` every 60 s while it waits, in the foreground only. A receiver
  forgets a standby after **180 s** without one (app killed, in the background, network gone),
  when that pairing starts a session, and on unpair.
- `200` on success, `400` without a boolean `ready`, `401` as everywhere.

### `POST /v1/sessions` — session start

```json
{
  "seq": 0,
  "sessionId": "8F1C2E7A-4B0D-4C67-9E3B-2D7F0A1B9C55",
  "startedAt": "2026-12-07T17:30:00.000Z",
  "timeZone": "Europe/Berlin",
  "sport": "run",
  "groups": ["core", "speed", "incline", "heartRate", "power", "cadence", "hrv"],
  "workout": { "name": "5x1k", "steps": [ { "label": "Warm Up", "type": "warmup", "duration": 600 }, ... ] },
  "app": { "version": "2.4", "build": "123" },
  "profile": { "username": "michael", "weight": 74.5, "maxHr": 186, "zones": { ... } }
}
```

- `sport`: `run`, `ride` or `row`.
- `groups`: the sample groups the user enabled (see below). Lets a viewer lay out its tiles
  before the first sample.
- `workout`: present only when a structured workout is loaded; see [Workout](#workout).
- `profile`: present only when the group `profile` is enabled; see [Profile](#profile). Sent with
  every session start, including the one after a `404`.

### `POST /v1/sessions/{sessionId}/samples`

```json
{
  "seq": 17,
  "samples": [
    { "t": "2026-12-07T17:31:04.000Z", "elapsed": 64, "active": 64, "dist": 0.181,
      "speed": 10.2, "elev": 0.4, "incline": 1.0, "hr": 142, "power": 251,
      "cadence": 172, "stride": 98, "dfa": 0.92, "dfaArtifacts": 1.5 }
  ]
}
```

One object per recorded second, oldest first. Keys of disabled groups are never present.

### `POST /v1/sessions/{sessionId}/events`

```json
{ "seq": 18, "t": "2026-12-07T17:35:00.000Z", "type": "lap", "lap": { ... } }
```

| `type` | Extra fields |
|---|---|
| `pause` | — |
| `resume` | — |
| `step` | `step`: `{ "index": 2, "label": "Interval" }` — workout step started, the first one included (group `workout`). Sent again with the same `index` when the user starts the running step over (since build 197), and with an earlier one when they go back: every `step` begins a new attempt |
| `workout` | `workout`: the whole plan again, as in the session start, because it changed: a step was extended, or a workout was loaded into the running session (group `workout`). `index` in later `step` events refers to this plan |
| `workoutEnd` | — the last step is over or the workout was cancelled; the session goes on without a plan (group `workout`) |
| `lap` | `lap`: lap summary, keys below (group `workout`) |

Lap summary keys: `index` (1-based), `label`, `start`, `end` (active seconds), `startDist`,
`endDist` (km), `avgSpeed`, `maxSpeed` (km/h), `avgHr` (bpm), `avgPower` (W), `avgCadence`,
`kcal`, `elev` (m).

### `POST /v1/sessions/{sessionId}/end`

```json
{
  "seq": 912, "t": "2026-12-07T18:20:11.000Z",
  "summary": { "elapsed": 3011, "active": 2950, "dist": 8.42, "elev": 12.0, "kcal": 612,
               "avgHr": 151, "avgPower": 248, "avgSpeed": 10.3 },
  "droppedSamples": 0
}
```

Sent when the session stops. `droppedSamples` is always `0` since build 193; older builds kept only
~5 minutes during an outage and counted the samples they lost. A receiver should show such a hole
as a hole, not as a line.

A receiver must also cope with sessions that never end (app
killed, phone out of battery) — e.g. treat a session as ended after some minutes of silence.

A stopped session can be continued in the app. Then a `resume` event and further samples
follow the `/end` under the same `sessionId`; the receiver reopens the session, and a later
`/end` closes it again.

## Sample keys

Units are cellTrainer's **internal** units (those of `SessionDataPoint`), not FIT units. In
particular: cadence is **steps per minute** for running (both feet), **rpm** for riding,
**strokes per minute** for rowing; stride is **cm per single step**.

A key whose value is "not available" (the sensor is missing or has no reading yet) is omitted.
Values that are legitimately zero (standing still, coasting) are sent as `0`.

| Group | Key | Unit / meaning | Omitted when |
|---|---|---|---|
| `core` (always) | `t` | sample time, ISO 8601 UTC | — |
| | `elapsed` | s since start, pauses included | — |
| | `active` | s of active (unpaused) time | — |
| | `dist` | km, cumulative | — |
| `speed` | `speed` | km/h | — |
| | `elev` | m climbed, cumulative | — |
| `incline` | `incline` | % (not in the FIT file) | — |
| `heartRate` | `hr` | bpm | 0 |
| `power` | `power` | W | — |
| `cadence` | `cadence` | see above | — |
| | `stride` | cm per single step | 0 |
| `energy` | `kcal` | kcal, cumulative | — |
| | `fatKcal`, `carbKcal` | kcal, cumulative | 0 |
| `hrv` | `dfa` | DFA α1 | 0 |
| | `dfaArtifacts` | % artifacts in the DFA window | `dfa` omitted |
| | `rmssd`, `sdnn` | ms | 0 |
| | `ectopic` | `true` if an ectopic beat was detected in this second | no event |
| `rr` | `rr` | array of RR intervals in **1/1024 s** received in this second | empty |
| `muscleOxygen` | `smo2` | % | 0 |
| | `o2hb`, `hhb` | µM | `smo2` omitted |
| `coreTemp` | `coreTemp`, `skinTemp` | °C | 0 |
| | `hsi` | heat strain index, a.u. | −1 |
| | `coreQuality` | 0 invalid … 4 excellent | 255 |
| `roomClimate` | `roomTemp` | °C | 0 |
| | `humidity` | % | 0 |
| `glucose` | `glucose` | mg/dL (lags minutes, changes ~1/min) | 0 |
| `workout` | — | no sample keys; drives the `step` and `lap` events | — |
| `profile` | — | no sample keys; adds `profile` to the session start | — |

Receivers must ignore unknown keys and unknown event types: later protocol versions add fields
without bumping `v1`. A breaking change gets a new path prefix (`/v2/`).

## Workout

The plan, sent with the session start and again in a `workout` event when it changes (group
`workout`): `{"name": "5x1k", "steps": [...]}`. Every key of a step except `label` is optional;
app builds before 135 send only `label` and `duration`.

```json
{ "label": "Interval", "type": "interval", "duration": 240, "distance": 1000,
  "target": { "speed": 15.0, "incline": 1.0 } }
```

| Key | Meaning |
|---|---|
| `label` | the app's name for the step, English |
| `type` | `warmup`, `interval`, `recovery`, `cooldown`, `active`, `rest` |
| `duration` | s; an estimate when `distance` is present; absent for open-ended steps |
| `distance` | m; present when the step ends by distance, not by time |
| `target` | what the workout asks for; absent when it sets no target |

Keys of `target`, in the units of the matching sample keys:

| Key | Meaning |
|---|---|
| `speed`, `power`, `incline` | target, or where a ramp starts |
| `speedEnd`, `powerEnd`, `inclineEnd` | where a ramp ends; absent for a constant target |
| `cadenceMin`, `cadenceMax` | range; equal for a fixed value |

Targets are those of the plan, including an intensity the user set before the start. Changes the
user makes by hand during a step (faster, slower) are visible in the samples only.

## Profile

The athlete profile as the app has it, sent once per session start (group `profile`). Every key
is optional: a value the user never set is omitted.

| Key | Unit / meaning |
|---|---|
| `username` | the app's user profile name |
| `firstName`, `lastName` | text |
| `sex` | `male`, `female`, `diverse` |
| `birthDate` | `YYYY-MM-DD` |
| `weight` | kg |
| `height` | cm |
| `maxHr`, `restingHr` | bpm |
| `maxHrSource`, `restingHrSource` | `manual`, `intervals.icu`, `garmin`, `default` (estimated) |
| `source` | where the profile was imported from: `manual`, `intervals.icu`, `garmin` |
| `zones` | see below |

`zones` holds one entry per zone family. Each family has **six bounds, which make seven zones**:
`bounds[0]` is the upper limit of Z1, `bounds[5]` the upper limit of Z6, Z7 is everything above.
A value equal to a bound belongs to the lower zone. Bounds are absolute values in the unit of the
matching sample key, so a receiver compares samples with them directly.

| Family | Shape | Unit |
|---|---|---|
| `hr` | per sport: `{"run": {...}, "ride": {...}, "row": {...}}`, each `{"lthr": 168, "scheme": "icu7", "bounds": [6]}` | bpm |
| `pace` | `{"threshold": 12.0, "bounds": [6]}` — threshold pace and zones of runs | km/h (compare with `speed`) |
| `power` | `{"threshold": 250, "bounds": [6]}` — FTP and zones | W |
| `split` | `{"threshold": 120, "bounds": [6]}` — threshold split and zones of rows | s per 500 m |

- `split` is the one family where **lower is harder**: its bounds are in descending order (Z1 is
  the slowest split). Convert with `speed = 1800 / split` to compare with `speed`.
- `scheme` names the labels of the seven HR zones: `icu7` = Z1…Z7, `garmin5` = below Z1,
  Z1…Z5, above max.

## Never transmitted

Tokens and credentials of other integrations, AI coach output, second-sensor comparison values,
and app settings that are not athlete data.
