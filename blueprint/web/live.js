/* The viewer's data layer, shared by the dashboard (dash.js) and the details
   page (details.js): initial state from /api/*, live updates over server-sent
   events (/api/stream). Plain JavaScript, no dependencies.

   The address decides the scope: "/" and "/requests" see every paired user,
   "/u/<pairingId>" and "/u/<pairingId>/details" only that user's sessions. */
"use strict";

const SCOPE = (location.pathname.match(/^\/u\/([0-9a-f]{12})(\/|$)/) || [])[1] || null;
const QUERY = SCOPE ? `?pairing=${SCOPE}` : "";
const SPORT = { run: "Run", ride: "Ride", row: "Row" };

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
  pairing: null,          // /api/pairing: who may send (never the code)
  readyAt: new Map(),     // pairingId -> Date.now() of its app's last standby (Live on, no session yet)
  on: {                   // what the page does when something changed
    pairing() {},
    sessions() {},        // the list of sessions or their metadata
    data() {},            // the selected session
    feed() {},            // the whole request feed
    request() {},         // one more request
    connection() {},      // true / false
  },
};

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

function athlete(p) {
  if (!p) return "";
  return [p.firstName, p.lastName].filter(Boolean).join(" ") || p.username || "";
}

// ---------- session state ----------

const STANDBY = 180;      // seconds a standby lasts without a refresh (PROTOCOL.md, "POST /v1/standby")

function setPairing(p) {
  app.pairing = p;
  app.readyAt = new Map(p.pairings.filter((u) => u.readyFor != null).map((u) => [u.id, Date.now() - u.readyFor * 1000]));
  app.on.pairing();
}

/** The user's app has Live switched on and has not started its session yet. */
function isReady(pairing) {
  const at = app.readyAt.get(pairing);
  return at != null && (Date.now() - at) / 1000 < STANDBY;
}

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
    setPairing(pairing);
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
  app.on.feed();
  app.on.sessions();
  app.on.data();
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
  app.on.sessions();
  app.on.data();
}

// ---------- live updates ----------

function connect() {
  const es = new EventSource("/api/stream");
  es.onopen = () => {
    app.on.connection(true);
    loadAll().catch(() => {});
  };
  es.onerror = () => {
    app.on.connection(false);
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
      if (addFeed(data)) app.on.request(data);
      return;
    case "session": {
      const known = app.sessions.has(data.id);
      putSession(data, true);
      if (!known && app.follow && data.id !== app.current) {
        select(data.id, false);
        return;
      }
      app.on.sessions();
      if (data.id === app.current) app.on.data();
      return;
    }
    case "samples": {
      app.seenAt.set(data.id, Date.now());
      if (data.id !== app.current || !app.data) return;
      const samples = app.data.samples;
      const last = samples.length ? samples[samples.length - 1].elapsed : -1;
      for (const s of data.samples) if (s.elapsed > last) samples.push(s);
      app.data.stats = data.stats;
      app.on.data();
      return;
    }
    case "event": {
      if (data.id !== app.current || !app.data) return;
      const ev = data.event;
      const seen = app.data.events.some((e) => e.t === ev.t && e.type === ev.type);
      if (seen) return;
      app.data.events.push(ev);
      if (ev.type === "lap" && ev.lap) app.data.laps.push(ev.lap);
      app.on.data();
      return;
    }
    case "pairing":
      setPairing(data);
      return;
    case "removed":
      app.sessions.delete(data.id);
      if (data.id === app.current) select(newestId(), false);
      else app.on.sessions();
      return;
  }
}

/** The overview keeps every session's metadata, for the latest one per user. */
function handleOverview(type, data) {
  switch (type) {
    case "feed":
      if (addFeed(data)) app.on.request(data);
      return;
    case "session":
      putSession(data, true);
      break;
    case "samples":
      app.seenAt.set(data.id, Date.now());
      break;
    case "pairing":
      setPairing(data);
      return;
    case "removed":
      app.sessions.delete(data.id);
      break;
    default:
      return;
  }
  app.on.sessions();
}

function addFeed(rec) {
  const key = `${rec.t}|${rec.method}|${rec.path}|${rec.status}`;
  if (app.feedKeys.has(key)) return false;
  app.feedKeys.add(key);
  app.feed.unshift(rec);   // newest first (/api/feed comes oldest first)
  if (app.feed.length > 200) app.feed.length = 200;
  return true;
}

