/* cellTrainer Live viewer: initial state from /api/*, live updates over
   server-sent events (/api/stream). Plain JavaScript, no dependencies.

   Two modes, chosen by the address: "/" is the overview (one card per paired
   user, all requests), "/u/<pairingId>" is one user's page with only that
   user's sessions and requests. */
"use strict";

const SCOPE = (location.pathname.match(/^\/u\/([0-9a-f]{12})\/?$/) || [])[1] || null;
const QUERY = SCOPE ? `?pairing=${SCOPE}` : "";

// Sample keys shown as tiles, charts and statistics rows (protocol v1 units).
const METRICS = [
  { key: "hr", label: "Heart rate", unit: "bpm", d: 0, tile: true, chart: "hr" },
  { key: "speed", label: "Speed", unit: "km/h", d: 1, tile: true, chart: "speed" },
  { key: "power", label: "Power", unit: "W", d: 0, tile: true, chart: "power" },
  { key: "cadence", label: "Cadence", unit: "spm", d: 0, tile: true, chart: "cadence" },
  { key: "stride", label: "Stride length", unit: "cm", d: 0, tile: true },
  { key: "incline", label: "Incline", unit: "%", d: 1, tile: true },
  { key: "dfa", label: "DFA α1", unit: "", d: 2, tile: true, chart: "hrv" },
  { key: "dfaArtifacts", label: "DFA artifacts", unit: "%", d: 1 },
  { key: "rmssd", label: "RMSSD", unit: "ms", d: 1, tile: true, chart: "hrv" },
  { key: "sdnn", label: "SDNN", unit: "ms", d: 1 },
  { key: "smo2", label: "SmO₂", unit: "%", d: 1, tile: true, chart: "smo2" },
  { key: "o2hb", label: "O₂Hb", unit: "µM", d: 2 },
  { key: "hhb", label: "HHb", unit: "µM", d: 2 },
  { key: "coreTemp", label: "Core temperature", unit: "°C", d: 2, tile: true, chart: "temp" },
  { key: "skinTemp", label: "Skin temperature", unit: "°C", d: 2 },
  { key: "hsi", label: "Heat strain index", unit: "", d: 1, tile: true },
  { key: "roomTemp", label: "Room temperature", unit: "°C", d: 1, tile: true },
  { key: "humidity", label: "Humidity", unit: "%", d: 0 },
  { key: "glucose", label: "Glucose", unit: "mg/dL", d: 0, tile: true, chart: "glucose" },
];
const CADENCE_UNIT = { run: "spm", ride: "rpm", row: "spm" };
const SPORT = { run: "Run", ride: "Ride", row: "Row" };
const GAP_SECONDS = 5;   // a longer jump in `elapsed` breaks the chart line

const app = {
  idle: 300,              // seconds of silence before a session counts as silent
  sessions: new Map(),    // id -> meta, newest last
  seenAt: new Map(),      // id -> Date.now() of the last data for that session
  current: null,          // selected session id
  follow: true,           // jump to new sessions until the user picks one by hand
  data: null,             // { samples, events, laps, stats } of the selected session
  feed: [],
  feedKeys: new Set(),
  loading: false,
  buffer: [],             // SSE messages that arrive while a snapshot loads
  charts: new Map(),      // key -> { el, canvas, now }
  renderQueued: false,
  scrolled: false,        // initial jump to the #anchor done
  pairing: null,          // /api/pairing: who may send (never the code)
  user: null,             // on a user's page: that pairing from app.pairing.pairings
};

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const metric = (key) => METRICS.find((m) => m.key === key);

// ---------- formatting ----------

function dur(sec) {
  sec = Math.max(0, Math.round(sec || 0));
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  const mm = String(m).padStart(h ? 2 : 1, "0"), ss = String(s).padStart(2, "0");
  return h ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}
function num(v, d = 0) {
  return typeof v === "number" && isFinite(v) ? v.toFixed(d) : "–";
}
function pace(kmh) {
  return kmh > 0.5 ? `${dur(3600 / kmh)} /km` : "–";
}
function clock(iso) {
  const t = iso ? new Date(iso) : null;
  return t && !isNaN(t) ? t.toLocaleTimeString([], { hour12: false }) : "–";
}
function day(iso) {
  const t = iso ? new Date(iso) : null;
  return t && !isNaN(t) ? t.toLocaleDateString() : "–";
}
function unitOf(m, meta) {
  return m.key === "cadence" ? CADENCE_UNIT[meta?.sport] || "spm" : m.unit;
}
function shortPath(path) {
  return path.replace(/\/sessions\/([^/]{9,})/, (_, id) => `/sessions/${id.slice(0, 8)}…`);
}

// ---------- session state ----------

function meta() {
  return app.sessions.get(app.current);
}

/** live / paused / silent / ended, with "silent" re-evaluated every second. */
function stateOf(m) {
  if (!m) return "ended";
  if (m.state === "ended") return "ended";
  const quiet = (Date.now() - (app.seenAt.get(m.id) || 0)) / 1000;
  if (quiet > app.idle) return "silent";
  return m.state === "silent" ? "live" : m.state;
}

function putSession(m, fresh) {
  app.sessions.delete(m.id);          // re-insert: the map stays ordered by activity
  app.sessions.set(m.id, m);
  app.seenAt.set(m.id, fresh ? Date.now() : Date.now() - (m.idleFor || 0) * 1000);
}

function newestId(pairing) {
  let id = null;
  for (const m of app.sessions.values()) {
    if (pairing && m.pairing !== pairing) continue;
    if (!id || (m.startedAt || "") >= (app.sessions.get(id).startedAt || "")) id = m.id;
  }
  return id;
}

async function getJSON(url) {
  const r = await fetch(url, { cache: "no-store" });
  if (!r.ok) throw new Error(`${url}: ${r.status}`);
  return r.json();
}

/** Full (re)load: after the event stream (re)connects nothing may be missing. */
async function loadAll() {
  app.loading = true;
  try {
    const [list, feed, pairing] = await Promise.all(
      [getJSON(`/api/sessions${QUERY}`), getJSON(`/api/feed${QUERY}`), getJSON("/api/pairing")]);
    app.idle = list.idleSeconds || app.idle;
    app.pairing = pairing;
    renderPairing();
    app.sessions.clear();
    for (const m of list.sessions.slice().reverse()) putSession(m, false);
    app.feed = [];
    app.feedKeys.clear();
    for (const rec of feed.feed) addFeed(rec);
    if (SCOPE && (!app.current || !app.sessions.has(app.current) || app.follow)) app.current = newestId();
    await loadSnapshot();
  } finally {
    app.loading = false;
  }
  const pending = app.buffer.splice(0);
  for (const [type, data] of pending) handle(type, data);
  renderFeed();
  if (!SCOPE) renderUsers();
  renderPicker();
  scheduleRender();
}

async function loadSnapshot() {
  app.data = null;
  if (!SCOPE || !app.current) return;
  try {
    const snap = await getJSON(`/api/sessions/${SCOPE}/${encodeURIComponent(app.current)}`);
    const { samples, events, laps, stats, ...rest } = snap;
    putSession({ ...rest, samples: samples.length }, false);
    app.data = { samples, events, laps, stats };
  } catch {
    app.current = null;
  }
}

async function select(id, byHand) {
  if (byHand) app.follow = id === newestId();
  app.current = id;
  app.loading = true;
  try {
    await loadSnapshot();
  } finally {
    app.loading = false;
  }
  for (const [type, data] of app.buffer.splice(0)) handle(type, data);
  renderPicker();
  scheduleRender();
}

// ---------- live updates ----------

function connect() {
  const es = new EventSource("/api/stream");
  const conn = $("conn");
  es.onopen = () => {
    conn.textContent = "receiving updates";
    conn.className = "conn ok";
    loadAll().catch(() => {});
  };
  es.onerror = () => {
    conn.textContent = "reconnecting…";
    conn.className = "conn bad";
  };
  for (const type of ["feed", "session", "samples", "event", "removed", "pairing"]) {
    es.addEventListener(type, (e) => {
      const data = JSON.parse(e.data);
      if (app.loading) app.buffer.push([type, data]);
      else handle(type, data);
    });
  }
}

function handle(type, data) {
  if (SCOPE && type !== "pairing" && data.pairing !== SCOPE) return;   // another user's
  if (!SCOPE) return handleOverview(type, data);
  switch (type) {
    case "feed":
      if (addFeed(data)) renderFeedRow(data, true);
      return;
    case "session": {
      const known = app.sessions.has(data.id);
      putSession(data, true);
      if (!known && app.follow && data.id !== app.current) {
        select(data.id, false);
        return;
      }
      renderPicker();
      if (data.id === app.current) scheduleRender();
      return;
    }
    case "samples": {
      app.seenAt.set(data.id, Date.now());
      if (data.id !== app.current || !app.data) return;
      const samples = app.data.samples;
      const last = samples.length ? samples[samples.length - 1].elapsed : -1;
      for (const s of data.samples) if (s.elapsed > last) samples.push(s);
      app.data.stats = data.stats;
      scheduleRender();
      return;
    }
    case "event": {
      if (data.id !== app.current || !app.data) return;
      const ev = data.event;
      const seen = app.data.events.some((e) => e.t === ev.t && e.type === ev.type);
      if (seen) return;
      app.data.events.push(ev);
      if (ev.type === "lap" && ev.lap) app.data.laps.push(ev.lap);
      scheduleRender();
      return;
    }
    case "pairing":
      app.pairing = data;
      renderPairing();
      return;
    case "removed":
      app.sessions.delete(data.id);
      if (data.id === app.current) select(newestId(), false);
      else renderPicker();
      return;
  }
}

/** The overview keeps every session's metadata, for the latest one per user. */
function handleOverview(type, data) {
  switch (type) {
    case "feed":
      if (addFeed(data)) renderFeedRow(data, true);
      return;
    case "session":
      putSession(data, true);
      break;
    case "samples":
      app.seenAt.set(data.id, Date.now());
      break;
    case "pairing":
      app.pairing = data;
      renderPairing();
      return;
    case "removed":
      app.sessions.delete(data.id);
      break;
    default:
      return;
  }
  renderUsers();
}

function addFeed(rec) {
  const key = `${rec.t}|${rec.method}|${rec.path}|${rec.status}`;
  if (app.feedKeys.has(key)) return false;
  app.feedKeys.add(key);
  app.feed.unshift(rec);   // newest first (/api/feed comes oldest first)
  if (app.feed.length > 200) app.feed.length = 200;
  return true;
}

// ---------- rendering ----------

function scheduleRender() {
  if (app.renderQueued) return;
  app.renderQueued = true;
  requestAnimationFrame(() => {
    app.renderQueued = false;
    render();
  });
}

function render() {
  const m = meta();
  $("empty").hidden = !!m;
  $("session").hidden = !m;
  $("stats").hidden = !m || !app.data;
  if (!m || !app.data) return;
  renderStatus(m);
  renderTiles(m);
  renderCharts(m);
  renderStats(m);
  if (!app.scrolled && location.hash) {   // the anchor target was hidden when the page loaded
    app.scrolled = true;
    document.querySelector(location.hash)?.scrollIntoView();
  }
}

function renderPairing() {
  const p = app.pairing;
  if (!p) return;
  if (SCOPE) return renderUserHeader(p);
  const el = $("pairing-all");
  const n = p.pairings.length;
  const paired = n ? `${n} app${n === 1 ? "" : "s"} paired` : `<span class="warn-text">No app paired</span>`;
  if (p.window === "locked") {
    el.innerHTML = `${paired} · <span class="error">pairing locked after too many wrong codes until ` +
      `${esc(clock(p.windowExpires))}</span>`;
  } else if (p.window === "open") {
    el.innerHTML = `${paired} · pairing window open until ${esc(clock(p.windowExpires))}: ` +
      `the code in the server console pairs ${n ? "another" : "an"} app`;
  } else {
    el.innerHTML = `${paired} · to pair another app, start the server with <code>--pair</code> (or <code>PAIR=1</code>)`;
  }
  renderUsers();
}

function renderUserHeader(p) {
  app.user = p.pairings.find((u) => u.id === SCOPE) || null;
  const u = app.user;
  $("live-title").textContent = u ? u.name : "Live session";
  document.title = u ? `${u.name} · cellTrainer Live` : "cellTrainer Live";
  $("pairing").innerHTML = u
    ? `${esc(u.deviceName || "")} · paired since ${esc(day(u.pairedAt))} · <a href="/">all users</a>`
    : `<span class="warn-text">This app is not paired (any more).</span> <a href="/">All users</a>`;
}

function renderUsers() {
  const list = app.pairing?.pairings || [];
  $("users-empty").hidden = list.length > 0;
  const html = list.map((u) => {
    const m = app.sessions.get(newestId(u.id));
    const st = m ? stateOf(m) : null;
    const what = m
      ? [SPORT[m.sport] || m.sport || "Session", m.workout?.name, `started ${clock(m.startedAt)}`, dur(m.elapsed)]
        .filter(Boolean).map(esc).join(" · ")
      : "No session yet";
    return `<a class="card" href="/u/${esc(u.id)}">` +
      `<div class="user-head"><strong>${esc(u.name)}</strong>` +
      (st ? `<span class="state ${st}"><span class="dot"></span>${st}</span>` : "") + `</div>` +
      `<div class="muted small">${what}</div>` +
      `<div class="muted small">${esc(u.deviceName || "")} · paired ${esc(day(u.pairedAt))}</div></a>`;
  }).join("");
  const el = $("user-cards");
  if (html !== el.dataset.html) {
    el.innerHTML = html;
    el.dataset.html = html;
  }
}

function renderPicker() {
  const sel = $("session-picker");
  const items = [...app.sessions.values()].reverse();
  sel.hidden = items.length < 2;
  const html = items.map((m) => {
    const name = m.workout?.name ? ` · ${m.workout.name}` : "";
    return `<option value="${esc(m.id)}"${m.id === app.current ? " selected" : ""}>` +
      `${esc(clock(m.startedAt))} · ${esc(SPORT[m.sport] || m.sport || "Session")}${esc(name)} · ${stateOf(m)}</option>`;
  }).join("");
  if (html !== sel.dataset.html) {   // rebuilding closes an open dropdown, so only on change
    sel.innerHTML = html;
    sel.dataset.html = html;
  }
}

function renderStatus(m) {
  const st = stateOf(m);
  $("state").className = `state ${st}`;
  $("state-text").textContent = st;
  $("title").textContent = [athlete(m.profile), SPORT[m.sport] || m.sport || "Session", m.workout?.name]
    .filter(Boolean).join(" · ");
  const step = $("step");
  const steps = m.workout?.steps?.length;
  step.hidden = !m.step || st === "ended";
  if (m.step) step.textContent = `Step ${m.step.index + 1}${steps ? ` of ${steps}` : ""} · ${m.step.label || ""}`;
  const quiet = Math.round((Date.now() - (app.seenAt.get(m.id) || 0)) / 1000);
  const bits = [
    `Started ${clock(m.startedAt)}${m.timeZone ? ` (${esc(m.timeZone)})` : ""}`,
    `last data ${quiet < 2 ? "just now" : `${dur(quiet)} ago`}`,
    `seq ${m.lastSeq}`,
    `${m.samples} samples`,
    m.dropped ? `<span class="error">${m.dropped} dropped by the app</span>` : null,
    m.app?.version ? `app ${esc(m.app.version)}${m.app.build ? ` (${esc(m.app.build)})` : ""}` : null,
    `groups: ${esc((m.groups || []).join(", ") || "core")}`,
  ];
  $("meta").innerHTML = bits.filter(Boolean).join(" · ");
}

function tile(label, value, unit, sub, accent) {
  return `<div class="tile${accent ? " accent" : ""}"><div class="label">${esc(label)}</div>` +
    `<div class="value">${value}<span class="unit">${esc(unit || "")}</span></div>` +
    `<div class="sub">${sub || "&nbsp;"}</div></div>`;
}

function renderTiles(m) {
  const last = app.data.samples[app.data.samples.length - 1] || {};
  const { metrics, totals } = app.data.stats;
  const out = [
    tile("Active time", dur(last.active ?? m.active), "", `elapsed ${dur(last.elapsed ?? m.elapsed)}`, true),
    tile("Distance", num(last.dist ?? m.dist, 2), "km", totals.elev != null ? `${num(totals.elev, 0)} m climbed` : ""),
  ];
  if (totals.kcal != null) {
    const split = totals.fatKcal != null ? `fat ${num(totals.fatKcal)} · carbs ${num(totals.carbKcal)}` : "";
    out.push(tile("Energy", num(totals.kcal), "kcal", split));
  }
  for (const def of METRICS) {
    const s = metrics[def.key];
    if (!def.tile || !s) continue;
    const now = last[def.key];
    const stale = typeof now !== "number";
    let sub = `avg ${num(s.avg, def.d)} · max ${num(s.max, def.d)}`;
    if (def.key === "speed" && m.sport === "run") sub = `pace ${pace(stale ? s.last : now)}`;
    if (stale) sub = `last reading · ${sub}`;
    out.push(tile(def.label, num(stale ? s.last : now, def.d), unitOf(def, m), sub));
  }
  $("tiles").innerHTML = out.join("");
}

// ---------- charts ----------

function renderCharts(m) {
  const host = $("charts");
  const present = METRICS.filter((d) => d.chart && app.data.stats.metrics[d.key]);
  const wanted = new Set(present.map((d) => d.key));
  for (const [key, c] of app.charts) {
    if (!wanted.has(key)) { c.el.remove(); app.charts.delete(key); }
  }
  for (const def of present) {
    let c = app.charts.get(def.key);
    if (!c) {
      const el = document.createElement("div");
      el.className = "chart";
      el.innerHTML = `<div class="chart-head"><span class="name">${esc(def.label)}</span><span class="now"></span></div><canvas></canvas>`;
      host.appendChild(el);
      c = { el, canvas: el.querySelector("canvas"), now: el.querySelector(".now") };
      app.charts.set(def.key, c);
    }
    const s = app.data.stats.metrics[def.key];
    c.now.textContent = `${num(s.last, def.d)} ${unitOf(def, m)} · avg ${num(s.avg, def.d)}`;
    drawChart(c.canvas, def, m);
  }
}

/** Pause intervals in `elapsed` seconds, from the pause/resume events. */
function pauses(m) {
  const t0 = Date.parse(m.startedAt);
  if (isNaN(t0)) return [];
  const out = [];
  let from = null;
  for (const e of app.data.events) {
    const at = (Date.parse(e.t) - t0) / 1000;
    if (e.type === "pause") from = at;
    if (e.type === "resume" && from != null) { out.push([from, at]); from = null; }
  }
  if (from != null) out.push([from, Infinity]);
  return out;
}

function drawChart(canvas, def, m) {
  const css = getComputedStyle(document.documentElement);
  const color = css.getPropertyValue(`--chart-${def.chart}`).trim() || css.getPropertyValue("--accent").trim();
  const grid = css.getPropertyValue("--chart-grid").trim();
  const muted = css.getPropertyValue("--faint").trim();
  const shade = css.getPropertyValue("--hover-soft").trim();
  const dpr = window.devicePixelRatio || 1;
  const w = canvas.clientWidth, h = canvas.clientHeight;
  if (!w || !h) return;
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
  }
  const ctx = canvas.getContext("2d");
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  ctx.font = "10px " + css.getPropertyValue("--font");

  const samples = app.data.samples;
  const pts = [];
  for (const s of samples) if (typeof s[def.key] === "number") pts.push([s.elapsed, s[def.key]]);
  if (pts.length < 2) {
    ctx.fillStyle = muted;
    ctx.fillText("waiting for data…", 8, h / 2);
    return;
  }
  const x0 = samples[0].elapsed, x1 = Math.max(samples[samples.length - 1].elapsed, x0 + 60);
  let lo = Infinity, hi = -Infinity;
  for (const [, v] of pts) { if (v < lo) lo = v; if (v > hi) hi = v; }
  const pad = (hi - lo) * 0.1 || Math.max(Math.abs(hi) * 0.05, 1);
  lo -= pad; hi += pad;
  const L = 38, R = 6, T = 6, B = 16, pw = w - L - R, ph = h - T - B;
  const X = (x) => L + ((x - x0) / (x1 - x0)) * pw;
  const Y = (v) => T + (1 - (v - lo) / (hi - lo)) * ph;

  ctx.fillStyle = shade;
  for (const [a, b] of pauses(m)) {
    const xa = Math.max(L, X(a)), xb = Math.min(L + pw, X(Math.min(b, x1)));
    if (xb > xa) ctx.fillRect(xa, T, xb - xa, ph);
  }

  ctx.strokeStyle = grid;
  ctx.fillStyle = muted;
  ctx.lineWidth = 1;
  ctx.textAlign = "right";
  ctx.textBaseline = "middle";
  for (let i = 0; i <= 3; i++) {
    const v = lo + ((hi - lo) * i) / 3, y = Math.round(Y(v)) + 0.5;
    ctx.beginPath(); ctx.moveTo(L, y); ctx.lineTo(L + pw, y); ctx.stroke();
    ctx.fillText(num(v, def.d > 1 ? def.d : def.d === 1 ? 1 : 0), L - 5, y);
  }
  ctx.textBaseline = "alphabetic";
  ctx.textAlign = "left";
  ctx.fillText(dur(x0), L, h - 3);
  ctx.textAlign = "right";
  ctx.fillText(dur(x1), L + pw, h - 3);

  // At most ~2 points per pixel column; longer sessions are thinned out.
  const stepN = Math.max(1, Math.floor(pts.length / (pw * 2)));
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.6;
  ctx.lineJoin = "round";
  ctx.beginPath();
  let prev = null;
  for (let i = 0; i < pts.length; i += stepN) {
    const [x, v] = pts[i];
    if (prev == null || x - prev > GAP_SECONDS * stepN) ctx.moveTo(X(x), Y(v));
    else ctx.lineTo(X(x), Y(v));
    prev = x;
  }
  ctx.stroke();
}

// ---------- statistics ----------

function renderStats(m) {
  const { metrics, totals, histograms, ectopic, rrIntervals } = app.data.stats;
  const rows = [];
  for (const def of METRICS) {
    const s = metrics[def.key];
    if (!s) continue;
    const u = unitOf(def, m);
    rows.push(`<tr><td>${esc(def.label)}${u ? ` <span class="faint">${esc(u)}</span>` : ""}</td>` +
      `<td class="num">${num(s.last, def.d)}</td><td class="num">${num(s.avg, def.d)}</td>` +
      `<td class="num">${num(s.min, def.d)}</td><td class="num">${num(s.max, def.d)}</td><td class="num">${s.n}</td></tr>`);
    if (def.key === "speed" && m.sport === "run") {
      rows.push(`<tr><td>Pace <span class="faint">/km</span></td><td class="num">${pace(s.last).replace(" /km", "")}</td>` +
        `<td class="num">${pace(s.avg).replace(" /km", "")}</td><td class="num">${pace(s.min).replace(" /km", "")}</td>` +
        `<td class="num">${pace(s.max).replace(" /km", "")}</td><td class="num">${s.n}</td></tr>`);
    }
  }
  $("stats-table").tBodies[0].innerHTML = rows.join("") || `<tr><td colspan="6" class="muted">No samples yet.</td></tr>`;

  const kv = [
    ["Active time", dur(m.active)], ["Elapsed time", dur(m.elapsed)], ["Distance", `${num(m.dist, 2)} km`],
  ];
  if (totals.elev != null) kv.push(["Climbed", `${num(totals.elev, 0)} m`]);
  if (totals.kcal != null) kv.push(["Energy", `${num(totals.kcal)} kcal`]);
  if (totals.fatKcal != null) kv.push(["from fat / carbs", `${num(totals.fatKcal)} / ${num(totals.carbKcal)} kcal`]);
  if (rrIntervals) kv.push(["RR intervals received", rrIntervals]);
  if (metrics.dfa || metrics.rmssd || ectopic) kv.push(["Ectopic beats", ectopic]);
  $("totals").innerHTML = kv.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join("");

  renderProfile(m);
  const zones = Object.entries(app.data.stats.zones || {});
  if (zones.length) {
    $("hist-card").hidden = false;
    $("hist-title").textContent = "Time in zones";
    $("hist").innerHTML = zones.map(([key, z]) => zoneBars(key, z, m)).join("");
    return renderLapsEvents(m);
  }
  const hist = Object.entries(histograms || {});
  $("hist-title").textContent = "Time in range";
  $("hist-card").hidden = !hist.length;
  $("hist").innerHTML = hist.map(([key, bins]) => {
    const total = bins.reduce((a, b) => a + b.seconds, 0) || 1;
    const max = Math.max(...bins.map((b) => b.seconds));
    const unit = metric(key)?.unit || "";
    return `<div class="hist"><h4>${esc(metric(key)?.label || key)}</h4>` + bins.map((b) =>
      `<div class="bar"><span>${b.from}–${b.to} ${esc(unit)}</span>` +
      `<span class="track"><span class="fill ${esc(key)}" style="width:${(b.seconds / max) * 100}%; display:block"></span></span>` +
      `<span class="secs">${dur(b.seconds)} · ${Math.round((b.seconds / total) * 100)}%</span></div>`).join("") + "</div>";
  }).join("");
  renderLapsEvents(m);
}

function renderLapsEvents(m) {
  const laps = app.data.laps;
  $("laps-card").hidden = !laps.length;
  $("laps-table").tBodies[0].innerHTML = laps.map((l) =>
    `<tr><td>${l.index ?? ""}</td><td>${esc(l.label || "")}</td><td class="num">${dur((l.end ?? 0) - (l.start ?? 0))}</td>` +
    `<td class="num">${num((l.endDist ?? 0) - (l.startDist ?? 0), 2)} km</td><td class="num">${num(l.avgSpeed, 1)}</td>` +
    `<td class="num">${num(l.avgHr)}</td><td class="num">${num(l.avgPower)}</td><td class="num">${num(l.kcal)}</td></tr>`).join("");

  const t0 = Date.parse(m.startedAt);
  $("events").innerHTML = app.data.events.slice().reverse().map((e) => {
    const at = isNaN(t0) ? clock(e.t) : dur((Date.parse(e.t) - t0) / 1000);
    let what = e.type;
    if (e.type === "step" && e.step) what = `step ${e.step.index + 1}: ${e.step.label || ""}`;
    if (e.type === "lap" && e.lap) what = `lap ${e.lap.index}: ${e.lap.label || ""}`;
    return `<li><span class="when">${esc(at)}</span><span>${esc(what)}</span></li>`;
  }).join("") || `<li class="muted">No events yet.</li>`;

  const sum = m.summary;
  $("summary-card").hidden = !sum;
  if (sum) {
    $("summary").innerHTML = Object.entries(sum).map(([k, v]) =>
      `<dt>${esc(k)}</dt><dd>${esc(typeof v === "object" ? JSON.stringify(v) : v)}</dd>`).join("");
  }
}

// ---------- profile and zones ----------

function athlete(p) {
  if (!p) return "";
  return [p.firstName, p.lastName].filter(Boolean).join(" ") || p.username || "";
}

function split(kmh) {
  return kmh > 0.5 ? `${dur(1800 / kmh)} /500 m` : "–";
}

/** A zone edge in the unit people read: pace for runs, split for rows. */
function zoneEdge(key, v, m) {
  if (v == null) return "";
  if (key === "speed" && m.sport === "run") return pace(v).replace(" /km", "");
  if (key === "speed" && m.sport === "row") return split(v).replace(" /500 m", "");
  return num(v);
}

function zoneBars(key, zones, m) {
  const total = zones.reduce((a, z) => a + z.seconds, 0) || 1;
  const max = Math.max(1, ...zones.map((z) => z.seconds));
  const name = key === "hr" ? "Heart rate" : key === "power" ? "Power"
    : m.sport === "row" ? "Split" : "Pace";
  const unit = key === "hr" ? "bpm" : key === "power" ? "W" : m.sport === "row" ? "/500 m" : "/km";
  // Pace and split read the other way round: a lower number is a higher zone.
  const range = (z) => {
    const a = zoneEdge(key, z.from, m), b = zoneEdge(key, z.to, m);
    if (key === "speed") return !a ? `slower than ${b}` : !b ? `faster than ${a}` : `${a}–${b}`;
    return !a ? `≤ ${b}` : !b ? `> ${a}` : `${a}–${b}`;
  };
  return `<div class="hist"><h4>${esc(name)} <span class="faint">${esc(unit)}</span></h4>` + zones.map((z) =>
    `<div class="bar"><span>${esc(z.label)} <span class="faint">${esc(range(z))}</span></span>` +
    `<span class="track"><span class="fill ${esc(key)}" style="width:${(z.seconds / max) * 100}%; display:block"></span></span>` +
    `<span class="secs">${dur(z.seconds)} · ${Math.round((z.seconds / total) * 100)}%</span></div>`).join("") + "</div>";
}

const SEX = { male: "male", female: "female", diverse: "diverse" };

function age(birthDate, at) {
  const b = new Date(birthDate), t = at ? new Date(at) : new Date();
  if (isNaN(b) || isNaN(t)) return null;
  let a = t.getFullYear() - b.getFullYear();
  if (t.getMonth() < b.getMonth() || (t.getMonth() === b.getMonth() && t.getDate() < b.getDate())) a--;
  return a;
}

function renderProfile(m) {
  const p = m.profile;
  $("profile-card").hidden = !p;
  if (!p) return;
  const z = p.zones || {};
  const hr = z.hr?.[m.sport];
  const kv = [
    ["Name", athlete(p)], ["User", p.username], ["Sex", SEX[p.sex]],
    ["Born", p.birthDate ? `${p.birthDate} (age ${age(p.birthDate, m.startedAt)})` : null],
    ["Weight", p.weight != null ? `${num(p.weight, 1)} kg` : null],
    ["Height", p.height != null ? `${num(p.height)} cm` : null],
    ["Max HR", p.maxHr != null ? `${p.maxHr} bpm${p.maxHrSource ? ` (${p.maxHrSource})` : ""}` : null],
    ["Resting HR", p.restingHr != null ? `${p.restingHr} bpm${p.restingHrSource ? ` (${p.restingHrSource})` : ""}` : null],
    [`LTHR (${SPORT[m.sport] || m.sport})`, hr?.lthr != null ? `${hr.lthr} bpm` : null],
    ["Threshold pace", z.pace?.threshold ? `${pace(z.pace.threshold)}` : null],
    ["FTP", z.power?.threshold ? `${num(z.power.threshold)} W` : null],
    ["Threshold split", z.split?.threshold ? `${dur(z.split.threshold)} /500 m` : null],
    ["Imported from", p.source],
  ].filter(([, v]) => v != null && v !== "");
  $("profile").innerHTML = kv.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join("");
}

// ---------- request feed ----------

function statusClass(code) {
  if (code >= 200 && code < 300) return "ok";
  if (code === 404 || code === 413 || code === 429) return "warn";
  return "danger";
}

function feedRow(rec, fresh) {
  const tr = document.createElement("tr");
  tr.className = "req" + (fresh ? " fresh" : "");
  tr.innerHTML = `<td class="mono">${esc(clock(rec.t))}</td>` +
    `<td class="mono"><span class="full">${esc(rec.method)} ${esc(shortPath(rec.path || ""))}</span>` +
    `<span class="short">${esc(rec.kind || rec.path?.split("/").pop() || "")}</span></td>` +
    `<td class="num">${rec.seq ?? ""}</td>` +
    `<td><span class="badge ${statusClass(rec.status)}">${rec.status}</span></td>` +
    `<td class="note">${esc(rec.note || "")}</td>`;
  tr.addEventListener("click", () => {
    const next = tr.nextElementSibling;
    if (next && next.classList.contains("detail")) { next.remove(); return; }
    const d = document.createElement("tr");
    d.className = "detail";
    const body = `${rec.method} ${rec.path}\n\n` +
      (rec.body === undefined ? "(no body recorded)" : JSON.stringify(rec.body, null, 2));
    d.innerHTML = `<td colspan="5"><pre>${esc(body)}</pre></td>`;
    tr.after(d);
  });
  return tr;
}

function renderFeed() {
  const body = $("feed-table").tBodies[0];
  body.replaceChildren(...app.feed.map((r) => feedRow(r, false)));
  updateFeedMeta();
}

function renderFeedRow(rec, fresh) {
  const body = $("feed-table").tBodies[0];
  body.prepend(feedRow(rec, fresh));
  while (body.rows.length > 260) body.lastElementChild.remove();
  updateFeedMeta();
}

function updateFeedMeta() {
  $("feed-empty").hidden = app.feed.length > 0;
  const errors = app.feed.filter((r) => r.status >= 400).length;
  const badge = $("feed-count");
  badge.hidden = !errors;
  badge.textContent = errors;
  badge.className = "nav-count";
  badge.title = `${errors} request(s) answered with an error`;
}

// ---------- start ----------

$("session-picker").addEventListener("change", (e) => select(e.target.value, true));
window.addEventListener("resize", scheduleRender);
matchMedia("(prefers-color-scheme: dark)").addEventListener("change", scheduleRender);
setInterval(() => {
  if (!SCOPE) renderUsers();
  else if (meta()) { renderStatus(meta()); renderPicker(); }
}, 1000);
$("users").hidden = !!SCOPE;
$("live").hidden = !SCOPE;
for (const el of document.querySelectorAll("[data-mode]")) el.hidden = el.dataset.mode !== (SCOPE ? "user" : "overview");
connect();
