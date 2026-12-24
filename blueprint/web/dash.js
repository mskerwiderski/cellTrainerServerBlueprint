/* The dashboard of one athlete ("/u/<pairingId>") and the start page ("/").
   live.js loads the data; everything here turns it into one screen that never
   scrolls. Needs nothing but protocol v1: a group that is not streamed leaves
   no gap, a session without a workout shows splits instead of intervals. */
"use strict";

// ---------------------------------------------------------------- language
const DE = (navigator.language || "en").toLowerCase().startsWith("de");
const LANG = DE ? "de" : "en";
const beats = (n) => `${n} ${n === 1 ? "beat" : "beats"}`;
const schlag = (n) => `${n} ${n === 1 ? "Schlag" : "Schläge"}`;
const T = DE ? {
  state: { live: "Live", paused: "Pause", lost: "Kein Signal", ended: "Beendet", ready: "Verbunden" },
  kind: { warmup: "Einlaufen", cooldown: "Auslaufen", recovery: "Erholung", rest: "Pause", active: "Belastung" },
  own: { ride: { warmup: "Einfahren", cooldown: "Ausfahren" }, row: { warmup: "Einrudern", cooldown: "Ausrudern" } },
  sport: { run: "Laufen", ride: "Rad", row: "Rudern" },
  hr: "Puls", pace: "Pace", power: "Leistung", kmh: "Geschwindigkeit", split: "Split",
  avg: (x) => `${x} im Schnitt`, tot: (x) => `${x} im Schnitt`, hrShort: "Puls", maxHr: "Höchster Puls", threshold: "Schwelle", target: "Ziel", average: "Schnitt",
  ofMax: (p) => `${p} % vom Maximum`, zone: (z) => z.replace(/^Z(\d)$/, "Zone $1"), exact: "genau getroffen",
  stopped: "steht", left: "noch", next: "Dann", at: "bei", last: "Letzter Abschnitt",
  interval: "Intervall", intervals: (n) => `${n} ${n === 1 ? "Intervall" : "Intervalle"}`, rep: (i, n) => `Intervall ${i} von ${n}`,
  part: { run: "Kilometer", ride: "Abschnitt", row: "Abschnitt" }, toGo: (x) => `Noch ${x}`,
  faster: "schneller", slower: "langsamer", more: "mehr", less: "weniger",
  above: "über dem Ziel", below: "unter dem Ziel", tooFast: "schneller als geplant", tooSlow: "langsamer als geplant",
  by: (v, x) => `${v} je ${x}`, overlaid: ", übereinandergelegt", toTarget: "zum Ziel", end: "Ende", after: "nach 1 min",
  running: "läuft", work: "Belastung", recovery: "Erholung", sincePart: "Zeit seit Beginn",
  zones: { hr: "Zeit in Herzfrequenzzonen", power: "Zeit in Leistungszonen", speed: "Zeit in Tempozonen" },
  climbed: "m bergauf", mark: "DFA α1, Marke", session: "Verlauf der Session", minutes: "min",
  m: { dfa: "DFA α1", smo2: "SmO₂", power: "Leistung", speed: "Tempo", cadence: "Kadenz", stride: "Schrittlänge",
    coreTemp: "Kerntemperatur", glucose: "Glukose", incline: "Steigung", rmssd: "RMSSD", hsi: "Hitzebelastung", roomTemp: "Raumtemperatur" },
  strokes: "Schlagzahl",
  say: {
    lost: (s) => `Seit ${s} keine Daten. Du siehst den letzten Stand.`,
    doneAll: (n, off, u) => `Alle ${n} Intervalle geschafft${off == null ? "" : `, höchstens ${off} ${u} neben dem Ziel`}.`,
    doneSome: (k, n) => `${k} von ${n} Intervallen geschafft.`,
    doneFree: (km, hr) => `${km} km geschafft${hr ? `, Puls im Schnitt ${hr}` : ""}.`,
    paused: (hr) => `Pause${hr ? `. Puls ${hr}` : ""}.`,
    split: (part, i, v) => `${part} ${i} in ${v}`,
    warm: (name, t) => `${name}. Noch ${t} bis zum ersten Intervall.`,
    recovering: (i, d) => `Erholung nach Intervall ${i}: Puls bisher ${schlag(d)} gefallen.`,
    recovered: (i, d, p) => `Puls nach Intervall ${i} in einer Minute um ${d} gefallen${p == null ? "" : `, davor um ${p}`}.`,
    starting: (name, goal) => `${name} läuft an${goal ? `. Ziel ${goal}` : ""}.`,
    onTarget: "im Ziel", off: (n, u, w) => `${u === "s/km" || u === "s" ? "läuft" : "liegt"} ${n} ${u} ${w}`,
    hr: (hr) => `, Puls bei ${hr}`,
    cmp: (d, what) => d > 1 ? `, Puls ${schlag(d)} höher als ${what}` : d < -1 ? `, Puls ${schlag(-d)} niedriger als ${what}` : `, Puls wie ${what}`,
    lastRep: "im letzten", part: (p, i) => `bei ${p} ${i}`,
    going: "Die Session läuft.",
  },
  start: {
    none: "Noch keine App gekoppelt. Öffne in cellTrainer „Einstellungen → Plattformen → Live-Streaming“ und kopple die App mit dem Code aus der Server-Konsole.",
    open: "Ein Kopplungsfenster ist offen. Der Code steht in der Server-Konsole.",
    locked: "Kopplung gesperrt: zu viele falsche Codes. In zehn Minuten geht es wieder.",
    pick: "Wen möchtest du sehen?", requests: "Alle Anfragen", details: "Details", noSession: "Noch keine Session", started: "Start",
  },
  ready: (n) => [`${n} ist verbunden`, "Warte auf den Start der Session …"],
  wait: (n) => [`Warte auf ${n}`, "Sobald die nächste Session mit eingeschaltetem Live-Streaming startet, erscheint sie hier von selbst."],
  gone: ["Diese App ist nicht gekoppelt", "Sie wurde entkoppelt oder neu gekoppelt."], overview: "Übersicht",
} : {
  state: { live: "Live", paused: "Paused", lost: "No signal", ended: "Ended", ready: "Connected" },
  kind: { warmup: "Warm-up", cooldown: "Cool-down", recovery: "Recovery", rest: "Rest", active: "Work" },
  own: {},
  sport: { run: "Run", ride: "Ride", row: "Row" },
  hr: "Heart rate", pace: "Pace", power: "Power", kmh: "Speed", split: "Split",
  avg: (x) => `Average ${x.toLowerCase()}`, tot: (x) => `${x} average`, hrShort: "HR", maxHr: "Highest heart rate", threshold: "Threshold", target: "Target", average: "Average",
  ofMax: (p) => `${p}% of maximum`, zone: (z) => z.replace(/^Z(\d)$/, "Zone $1"), exact: "spot on",
  stopped: "stopped", left: "left", next: "Then", at: "at", last: "Last step",
  interval: "Interval", intervals: (n) => `${n} ${n === 1 ? "interval" : "intervals"}`, rep: (i, n) => `Interval ${i} of ${n}`,
  part: { run: "Kilometre", ride: "Split", row: "Split" }, toGo: (x) => `${x} to go`,
  faster: "faster", slower: "slower", more: "more", less: "less",
  above: "above target", below: "below target", tooFast: "faster than planned", tooSlow: "slower than planned",
  by: (v, x) => `${v} by ${x.toLowerCase()}`, overlaid: ", overlaid", toTarget: "vs target", end: "End", after: "after 1 min",
  running: "running", work: "Work", recovery: "Recovery", sincePart: "Time since its start",
  zones: { hr: "Time in heart rate zones", power: "Time in power zones", speed: "Time in pace zones" },
  climbed: "m climbed", mark: "DFA α1, mark", session: "The session so far", minutes: "min",
  m: { dfa: "DFA α1", smo2: "SmO₂", power: "Power", speed: "Speed", cadence: "Cadence", stride: "Step length",
    coreTemp: "Core temp.", glucose: "Glucose", incline: "Incline", rmssd: "RMSSD", hsi: "Heat strain", roomTemp: "Room temp." },
  strokes: "Stroke rate",
  say: {
    lost: (s) => `No data for ${s}. You see the last state.`,
    doneAll: (n, off, u) => `All ${n} intervals done${off == null ? "" : `, at most ${off} ${u} off target`}.`,
    doneSome: (k, n) => `${k} of ${n} intervals done.`,
    doneFree: (km, hr) => `${km} km done${hr ? `, average heart rate ${hr}` : ""}.`,
    paused: (hr) => `Paused${hr ? `. Heart rate ${hr}` : ""}.`,
    split: (part, i, v) => `${part} ${i} in ${v}`,
    warm: (name, t) => `${name}. ${t} until the first interval.`,
    recovering: (i, d) => `Recovery after interval ${i}: heart rate down ${d} so far.`,
    recovered: (i, d, p) => `Heart rate fell by ${d} in the minute after interval ${i}${p == null ? "" : `, by ${p} the time before`}.`,
    starting: (name, goal) => `${name} starting${goal ? `. Target ${goal}` : ""}.`,
    onTarget: "on target", off: (n, u, w) => `is ${n} ${u} ${w}`,
    hr: (hr) => `, heart rate ${hr}`,
    cmp: (d, what) => d > 1 ? `, heart rate ${beats(d)} higher than ${what}` : d < -1 ? `, heart rate ${beats(-d)} lower than ${what}` : `, heart rate as ${what}`,
    lastRep: "in the last one", part: (p, i) => `in ${p.toLowerCase()} ${i}`,
    going: "The session is running.",
  },
  start: {
    none: "No app paired yet. In cellTrainer, open “Settings → Platforms → Live Streaming” and pair with the code from the server console.",
    open: "A pairing window is open. The code is in the server console.",
    locked: "Pairing is locked after too many wrong codes. Try again in ten minutes.",
    pick: "Who do you want to watch?", requests: "All requests", details: "Details", noSession: "No session yet", started: "Started",
  },
  ready: (n) => [`${n} is connected`, "Waiting for the session to start …"],
  wait: (n) => [`Waiting for ${n}`, "The next session with live streaming switched on appears here by itself."],
  gone: ["This app is not paired", "It was unpaired, or paired again."], overview: "Overview",
};
document.documentElement.lang = LANG;

// ---------------------------------------------------------------- formats
const q = (s) => document.querySelector(s);
const put = (el, html) => { if (el.dataset.html !== html) { el.innerHTML = html; el.dataset.html = html; } };
const isNum = (v) => typeof v === "number" && isFinite(v);
const fmt = (v, d = 0) => isNum(v) ? v.toLocaleString(LANG, { minimumFractionDigits: d, maximumFractionDigits: d, useGrouping: false }) : "–";
const clock = (s) => {
  s = Math.max(0, Math.round(s));
  const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), r = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${r}` : `${m}:${r}`;
};
const meters = (m) => m >= 1000 ? `${fmt(m / 1000, m % 1000 ? 1 : 0)} km` : `${fmt(Math.max(0, m))} m`;
const mean = (a, k) => { let s = 0, n = 0; for (const x of a) if (isNum(x[k])) { s += x[k]; n++; } return n ? s / n : null; };
const path = (pts) => pts.map((p, i) => `${i ? "L" : "M"}${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join("");

/* The leading value: what the plan sets a target for, else what the sport is
   steered by. `off` is the signed distance to a target in display units. */
const perKm = (key, unit, total) => ({
  key, unit, f: (v) => v > 0.5 ? clock(total / v) : "–",
  off: (v, g) => Math.round(total / v - total / g), word: (o) => o < 0 ? T.faster : T.slower, verdict: (o) => o < 0 ? T.tooFast : T.tooSlow,
  ticks: (total === 3600 ? [150, 180, 210, 240, 270, 300, 360, 450, 600, 900] : [80, 90, 100, 110, 120, 135, 150, 180, 240]).map((s) => total / s),
});
const plain = (key, unit, d, step) => ({
  key, unit, f: (v) => fmt(v, d), off: (v, g) => +(v - g).toFixed(d), word: (o) => o > 0 ? T.more : T.less, verdict: (o) => o > 0 ? T.above : T.below,
  ticks: Array.from({ length: 40 }, (_, i) => (i + 1) * step).reverse(),
});
function leadOf(sport, steps, has) {
  const speed = sport === "run" ? { ...perKm("speed", "/km", 3600), name: T.pace, tol: 2, du: "s/km" }
    : sport === "row" ? { ...perKm("speed", "/500 m", 1800), name: T.split, tol: 1, du: "s" }
      : { ...plain("speed", "km/h", 1, 5), name: T.kmh, tol: .3, du: "km/h" };
  const power = { ...plain("power", "W", 0, 50), name: T.power, tol: 5, du: "W" };
  const order = (sport === "run" ? [speed, power] : [power, speed]).filter((l) => has(l.key));
  return order.find((l) => steps.some((s) => isNum(s.target?.[l.key]))) || order[0]
    || (has("hr") ? { ...plain("hr", "bpm", 0, 20), name: T.hr, tol: 3, du: "bpm" } : speed);
}

// ---------------------------------------------------------------- the session as the page needs it
const LABEL = { "Warm Up": "warmup", "Cool Down": "cooldown", Interval: "interval", Recovery: "recovery", Rest: "rest", "Warm-up": "warmup", "Cool-down": "cooldown" };
const kindOf = (s) => s.type || LABEL[s.label] || "active";
const SIGNAL_SECONDS = 15;   // the app sends every second; longer silence is worth saying
let cursor = 0;              // active seconds on screen: after an outage the clock runs fast instead of jumping

/** First sample at or after the time `iso`. */
function indexAt(S, iso) {
  const t = Date.parse(iso) - 500;
  let a = 0, b = S.length;
  while (a < b) { const m = (a + b) >> 1; if (Date.parse(S[m].t) < t) a = m + 1; else b = m; }
  return a;
}
/** First sample at or after `active` seconds. */
function bisect(S, active) {
  let a = 0, b = S.length;
  while (a < b) { const m = (a + b) >> 1; if (S[m].active < active) a = m + 1; else b = m; }
  return a;
}

/** Only `core` is streamed: the pace follows from the distance, over 20 seconds. */
const withPace = (S) => S.map((s, i) => {
  const b = S[Math.max(0, i - 20)];
  return { ...s, speed: s.active > b.active ? (s.dist - b.dist) / (s.active - b.active) * 3600 : null };
});

function model(m) {
  const bare = !["speed", "power", "hr"].some((k) => app.data.stats.metrics[k]);
  const all = bare ? withPace(app.data.samples) : app.data.samples, S = all.slice(0, bisect(all, cursor + .001)), x = S[S.length - 1] || {};
  const n = x.active || 0, ended = stateOf(m) === "ended", plan = m.workout?.steps || [];
  const has = (k) => !!app.data.stats.metrics[k] || (bare && k === "speed"), quiet = (Date.now() - (app.seenAt.get(m.id) || 0)) / 1000;
  const state = ended ? "ended" : m.state === "paused" ? "paused" : quiet > SIGNAL_SECONDS ? "lost" : "live";

  // What was really done, step by step: jumps and repeats included.
  const done = [];
  let open = null;
  for (const e of app.data.events) {
    if (e.type !== "step" && e.type !== "workoutEnd" && e.type !== "workout") continue;
    if (e.type === "workout") {          // the running step was extended
      const s = open && e.workout?.steps?.[open.step.index];
      if (s) open.step = { ...open.step, ...s };
      continue;
    }
    const i = indexAt(all, e.t), at = i < all.length ? all[i].active - 1 : all.length ? all[all.length - 1].active : 0;
    if (at > n) break;                   // not on screen yet
    if (open) open.end = at;
    open = null;
    if (e.type === "step" && e.step) done.push(open = { step: e.step, start: Math.max(0, at), end: null });
  }
  const runs = done.filter((r) => r.end == null || r.end - r.start >= 5);
  const cur = ended ? null : open;
  if (ended && open) { open.end = n; open.cut = n - open.start < (open.step.duration || 0) * .9; }
  const ahead = ended ? [] : cur ? plan.slice(cur.step.index + 1) : done.length ? [] : plan;

  // Which steps are the work: intervals, or else repeated steady steps.
  const steps = [...runs.map((r) => r.step), ...ahead], count = (k) => steps.filter((s) => kindOf(s) === k).length;
  const planned = (k) => plan.filter((s) => kindOf(s) === k).length;
  const work = ["interval", "active"].find((k) => Math.max(count(k), planned(k)) >= 2) || null;
  const L = leadOf(m.sport, plan.length ? plan : steps, has);
  const reps = work ? [
    ...runs.filter((r) => kindOf(r.step) === work),
    ...ahead.filter((s) => kindOf(s) === work).map((step) => ({ step })),
  ].map((r, i) => rep(S, r, i, n, L)) : splits(S, m.sport, n, L);
  reps.forEach((r, i) => {
    if (r.run) r.run.rep = r;
    const next = work && reps[i + 1]?.run?.start;        // the curve ends where the next interval starts
    if (next == null || r.run?.end == null) return;
    r.all = r.all.filter((s) => s.active <= next);
    if (next - r.run.end < 60) r.rec = undefined;        // no full minute of recovery
  });

  const z = app.data.stats.zones || {}, zoneKey = zoneOrder(m.sport, L.key).find((k) => z[k] && has(k)) || null;
  return { m, S, x, n, ended, state, quiet, plan, runs, cur, ahead, work, reps, L, has, zones: z, zoneKey, total: work ? Math.max(reps.length, planned(work)) : 0 };
}

/** One interval: what was planned, what came out, and the recovery behind it. */
function rep(S, r, i, n, L) {
  const step = r.step, goal = step.target?.[L.key], end2 = step.target?.[L.key + "End"];
  const out = { i, goal: isNum(goal) && isNum(end2) ? (goal + end2) / 2 : goal, len: step.duration || 0, step, a: [], all: [], run: r };
  if (r.start == null) return out;
  const end = r.end ?? n, from = bisect(S, r.start + 1), to = bisect(S, end + 1);
  out.a = S.slice(from, to);
  out.all = S.slice(from, bisect(S, end + 121));
  out.open = r.end == null;
  const skip = Math.min(20, (end - r.start) * .1);      // the belt and the legs need a moment
  out.main = mean(out.a.filter((s) => s.active > r.start + skip), L.key);
  out.hr = mean(out.a, "hr");
  out.endHr = out.a[out.a.length - 1]?.hr;
  const later = S[bisect(S, end + 60)];
  if (!out.open && later && isNum(later.hr) && isNum(out.endHr)) out.rec = out.endHr - later.hr;
  return out;
}

/** Without intervals: kilometres (500 m rowing, 5 km riding). */
const PART = { run: 1, row: .5, ride: 5 };
function splits(S, sport, n, L) {
  const size = PART[sport] || 1, out = [];
  for (let from = 0, i = 0; from < S.length; i++) {
    let to = from;
    while (to < S.length && S[to].dist < (i + 1) * size) to++;
    const a = S.slice(from, to + 1), open = to >= S.length;
    out.push({ i, a, all: a, open, main: mean(a, L.key), hr: mean(a, "hr"), endHr: a[a.length - 1].hr, part: true });
    from = to + 1;
  }
  return out;
}

const nameOf = (s, M) => {
  const k = kindOf(s);
  if (k === M.work) return T.interval;
  if (k === "active" && !M.work) return T.sport[M.m.sport] || T.kind.active;
  return T.own[M.m.sport]?.[k] || T.kind[k] || (k === "interval" ? T.interval : s.label);
};
/** Target of a step for the leading value, `frac` of the way through a ramp. */
const goalAt = (s, L, frac = 0) => {
  const a = s.target?.[L.key], b = s.target?.[L.key + "End"];
  return isNum(a) ? a + (isNum(b) ? (b - a) * Math.min(1, Math.max(0, frac)) : 0) : null;
};
/** What is left of the running step: seconds (estimated for distance steps) and metres. */
function left(M) {
  const s = M.cur.step, into = M.n - M.cur.start;
  if (isNum(s.distance)) {
    const d0 = M.S[bisect(M.S, M.cur.start + 1)]?.dist ?? M.x.dist, rest = Math.max(0, s.distance - (M.x.dist - d0) * 1000);
    const v = M.x.speed > 1 ? M.x.speed : s.target?.speed || 10;
    return { into, meters: rest, seconds: rest / 1000 / v * 3600, frac: 1 - rest / s.distance };
  }
  return s.duration ? { into, seconds: Math.max(0, s.duration - into), frac: into / s.duration } : { into, seconds: 0, frac: null };
}

// ---------------------------------------------------------------- one sentence, by rules only
function say(M) {
  const { x, L, reps, cur, n } = M, tx = T.say, hrNow = isNum(x.hr) ? x.hr : null;
  const started = reps.filter((r) => r.a.length), done = started.filter((r) => !r.open && !r.run?.cut);
  const finished = () => {
    if (!M.work) return tx.doneFree(fmt(x.dist, 2), M.has("hr") ? fmt(mean(M.S, "hr")) : "");
    if (done.length < M.total) return tx.doneSome(done.length, M.total);
    const offs = done.filter((r) => isNum(r.goal) && isNum(r.main)).map((r) => Math.abs(L.off(r.main, r.goal)));
    return tx.doneAll(done.length, offs.length ? fmt(Math.max(...offs), L.key === "speed" && L.du === "km/h" ? 1 : 0) : null, L.du);
  };
  if (M.state === "lost") return tx.lost(M.quiet < 90 ? `${Math.round(M.quiet)} s` : `${Math.round(M.quiet / 60)} min`);
  if (M.ended) return finished();
  if (M.state === "paused") return tx.paused(hrNow);
  const compare = (r, p, into) => {
    const before = p && p.a[Math.min(into, p.a.length - 1)]?.hr;
    if (hrNow == null) return "";
    return p && isNum(before) ? tx.cmp(hrNow - before, tx.lastRep) : tx.hr(hrNow);
  };
  if (!cur) {
    if (M.runs.length && M.work) return finished();
    const a = M.work ? null : done[done.length - 1], b = done[done.length - 3];
    if (!a) return tx.going;
    const part = T.part[M.m.sport] || T.part.ride;
    const time = a.a[a.a.length - 1].active - a.a[0].active + 1;
    const cmp = b && isNum(a.hr) && isNum(b.hr) ? tx.cmp(Math.round(a.hr - b.hr), tx.part(part, b.i + 1)) : isNum(a.hr) ? tx.hr(fmt(a.hr)) : "";
    return `${tx.split(part, a.i + 1, clock(time))}${cmp}.`;
  }
  const s = cur.step, r = cur.rep, into = Math.round(n - cur.start), name = r ? `${T.interval} ${r.i + 1}` : nameOf(s, M);
  const after = started[started.length - 1];
  if (!r && after && kindOf(s) !== "cooldown" && M.ahead.some((y) => kindOf(y) === M.work)) {     // recovery
    const fell = isNum(after.endHr) && hrNow != null ? after.endHr - hrNow : null;
    if (fell != null && into < 60) return tx.recovering(after.i + 1, Math.max(0, fell));
    if (after.rec != null) return tx.recovered(after.i + 1, Math.round(after.rec), reps[after.i - 1]?.rec);
  }
  if (!r && M.work && !after) {                                                                    // before the first one
    let t = left(M).seconds;
    for (const y of M.ahead) { if (kindOf(y) === M.work) break; t += y.duration || 0; }
    return tx.warm(name, clock(t));
  }
  if (!r && M.work && kindOf(s) === "cooldown") return `${finished()} ${name}${hrNow == null ? "" : tx.hr(hrNow)}.`;
  const goal = goalAt(s, L, left(M).frac || 0);
  if (into < Math.min(30, (s.duration || 60) / 3)) return tx.starting(name, goal == null ? "" : `${L.f(goal)} ${L.unit}`);
  const v = r ? r.main : mean(M.S.slice(-30), L.key), ref = r && isNum(r.goal) && !isNum(s.target?.[L.key + "End"]) ? r.goal : goal;
  const hr = compare(r, r && reps[r.i - 1], into);
  if (ref == null || !isNum(v) || v <= 0) return isNum(v) && v > 0 ? `${name}: ${L.f(v)} ${L.unit}${hr}.` : `${name}${hr}.`;
  const o = L.off(v, ref);
  return `${name} ${Math.abs(o) <= Math.max(L.tol, L.key === "power" ? ref * .02 : 0) ? tx.onTarget : tx.off(fmt(Math.abs(o), L.du === "km/h" ? 1 : 0), L.du, L.verdict(o))}${hr}.`;
}

/** The sentence has a fixed space (one line, two on a phone): a longer one gets smaller, the layout does not jump. */
function fit(text) {
  const p = q("#say");
  const key = `${text}|${p.clientWidth}|${p.clientHeight}`;
  if (p.dataset.key === key) return;
  p.textContent = text;
  p.style.fontSize = "";
  for (let f = parseFloat(getComputedStyle(p).fontSize); f > 13 && (p.scrollWidth > p.clientWidth || p.scrollHeight > p.clientHeight + 1); f -= .5) p.style.fontSize = `${f - .5}px`;
  p.dataset.key = key;
}

// ---------------------------------------------------------------- zones
/** Which zones colour the session: pace when running, watts when riding, what leads the screen when
 *  rowing. Heart rate only without those. The power zones of a run are the bike's: never used there. */
const zoneOrder = (sport, lead) => sport === "run" ? ["speed", "hr"] : sport === "ride" ? ["power", "hr"]
  : lead === "power" ? ["power", "speed", "hr"] : ["speed", "power", "hr"];
/** "Zone 4" for the value on screen; "" where heart rate has its own card. */
const zoneNow = (M) => {
  const k = M.zoneKey, v = k === "power" ? mean(M.S.slice(-3), "power") : M.x[k];
  if (!k || (k === "hr" && M.L.key !== "hr") || M.state === "paused" || !isNum(v) || v <= .5) return "";
  return T.zone(M.zones[k][zoneIndex(M.zones[k], v)].label);
};
/** Seven segments with a marker at the value. */
const zoneMeter = (Z, v, top) => {
  const edge = [Z[0].to * .73, ...Z.slice(0, 6).map((z) => z.to), top], i = zoneIndex(Z, v);
  const pos = Math.max(0, Math.min(100, (v - edge[0]) / (edge[7] - edge[0]) * 100));
  return Z.map((z, k) => `<span style="flex:${Math.max(0, edge[k + 1] - edge[k])};background:${zoneColor(Z, k)};opacity:${k === i ? 1 : .3}"></span>`).join("") + `<b style="left:${pos.toFixed(1)}%"></b>`;
};
/** Index 0…6 of the value's zone; a value equal to a bound belongs to the lower one. */
const zoneIndex = (zones, v) => { const i = zones.findIndex((z) => z.to == null || v <= z.to); return i < 0 ? 6 : i; };
const zoneColor = (zones, i) => {
  const d = /^Z(\d)$/.exec(zones[i].label);
  return d ? `var(--z${d[1]})` : i ? "var(--z7)" : "var(--faint)";
};
const darkInk = (color) => /z[347]\)/.test(color);

// ---------------------------------------------------------------- the big numbers
function card(id, title, value, unit, meter, note) {
  put(q(`#${id} h2`), esc(title));
  put(q(`#${id} .big`), `${value}${unit ? `<small>${esc(unit)}</small>` : ""}`);
  const big = q(`#${id} .big`), key = `${big.textContent.length}|${big.clientWidth}|${id}`;
  if (big.dataset.key !== key) {
    big.dataset.key = key;
    big.style.fontSize = "";
    const k = big.clientWidth / big.scrollWidth;
    if (k < 1) big.style.fontSize = `${parseFloat(getComputedStyle(big).fontSize) * k * .98}px`;
  }
  put(q(`#${id} .meter`), meter || "");
  q(`#${id} .meter`).style.visibility = meter ? "" : "hidden";
  put(q(`#${id} .note`), note || "&nbsp;");
}
const bar = (frac) => `<span style="flex:${Math.min(1, Math.max(0, frac)).toFixed(4)};background:var(--ink)"></span><span style="flex:${(1 - Math.min(1, Math.max(0, frac))).toFixed(4)}"></span>`;
const pair = (a, b) => `<b>${esc(a)}</b> <span class="dim">${esc(b || "")}</span>`;

function leadCard(M) {
  const { L, x, S, cur } = M, all = mean(S, L.key);
  if (M.ended) return card("v1", T.avg(L.name), L.f(all), L.unit, "", M.work ? `<b>${esc(T.intervals(M.reps.filter((r) => r.a.length).length))}</b>` : "");
  const v = M.state === "paused" ? null : L.key === "power" ? mean(S.slice(-3), "power") : x[L.key];
  const goal = cur ? goalAt(cur.step, L, left(M).frac || 0) : null, ref = goal ?? (cur ? null : all), moving = isNum(v) && v > .5;
  const name = [L.name, zoneNow(M)].filter(Boolean).join(" · "), Z = goal == null && M.zoneKey === L.key ? M.zones[L.key] : null;
  if (!ref) return card("v1", name, moving ? L.f(v) : "–", L.unit, "", isNum(all) ? pair(`${T.average} ${L.f(all)}`) : "");
  const tol = .02, span = .12, side = 50 - tol / span * 50, pos = Math.max(0, Math.min(100, 50 + ((v || 0) / ref - 1) / span * 50));
  const o = moving ? L.off(v, ref) : 0;
  const how = !moving ? T.stopped : !o || Math.abs(v / ref - 1) <= .004 ? (goal == null ? "" : T.exact) : `${fmt(Math.abs(o), L.du === "km/h" ? 1 : 0)} ${L.du} ${L.word(o)}`;
  card("v1", name, moving ? L.f(v) : "–", L.unit,
    Z && moving ? zoneMeter(Z, v, L.key === "hr" ? Math.max(M.m.profile?.maxHr || 0, Z[5].to) + 4 : Z[5].to * 1.1) :
    `<span style="flex:${side}"></span><span style="flex:${100 - 2 * side};background:var(--faint)"></span><span style="flex:${side}"></span>${moving ? `<b style="left:${pos.toFixed(1)}%"></b>` : ""}`,
    pair(`${goal == null ? T.average : T.target} ${L.f(ref)}`, how));
}

function heartCard(M) {
  const el = q("#v2");
  el.hidden = !M.has("hr") || M.L.key === "hr";
  if (el.hidden) return;
  const v = M.ended ? mean(M.S, "hr") : M.x.hr, Z = M.zoneKey === "hr" ? M.zones.hr : null, max = M.m.profile?.maxHr;   // colour means one kind of zone only
  let meter = "", note = isNum(max) && isNum(v) ? pair(T.ofMax(fmt(v / max * 100))) : "";
  if (Z && isNum(v)) {
    meter = zoneMeter(Z, v, Math.max(max || 0, Z[5].to) + 4);
    note = pair(T.zone(Z[zoneIndex(Z, v)].label), isNum(max) ? T.ofMax(fmt(v / max * 100)) : "");
  }
  card("v2", M.ended ? T.avg(T.hr) : T.hr, fmt(v), "bpm", meter, note);
}

function stepCard(M) {
  const { cur, x, reps, L } = M;
  if (M.ended) {
    const top = app.data.stats.metrics.hr?.max, lthr = M.m.profile?.zones?.hr?.[M.m.sport]?.lthr;
    return top ? card("v3", T.maxHr, fmt(top), "bpm", "", lthr ? `<span class="dim">${esc(T.threshold)} ${fmt(lthr)}</span>` : "")
      : card("v3", T.kind.active, clock(M.n), "", "", "");
  }
  if (!cur) {
    const r = M.work ? null : reps[reps.length - 1], size = PART[M.m.sport] || 1, name = T.part[M.m.sport] || T.part.ride;
    if (!r) return card("v3", T.session, clock(M.n), "", "", "");
    const i = r.open ? r.i : r.i + 1, start = r.open ? r.a[0].active - 1 : M.n, frac = ((x.dist || 0) - i * size) / size;
    return card("v3", `${name} ${i + 1}`, clock(M.n - start), "", bar(frac), pair(T.toGo(meters(Math.round((1 - frac) * size * 100) * 10))));
  }
  const s = cur.step, r = cur.rep, rest = left(M), next = M.ahead[0];
  let note = `<b>${esc(T.last)}</b>`;
  if (next) {
    const len = isNum(next.distance) ? meters(next.distance) : next.duration ? clock(next.duration) : "", goal = goalAt(next, L);
    note = pair(`${T.next} ${nameOf(next, M)}`, `${len}${goal == null ? "" : ` ${T.at} ${L.f(goal)}${L.unit.startsWith("/") ? "" : ` ${L.unit}`}`}`);
  }
  const open = rest.frac == null;
  card("v3", r ? T.rep(r.i + 1, M.total) : nameOf(s, M), open ? clock(rest.into) : rest.meters != null ? fmt(rest.meters) : clock(rest.seconds),
    open ? "" : rest.meters != null ? `m ${T.left}` : T.left, open ? "" : bar(rest.frac), note);
}

function numbers(M) {
  const { m, x, L } = M;
  put(q("#who a"), esc(athlete(m.profile) || m.user || ""));
  q("#plan").textContent = [T.sport[m.sport], m.workout?.name].filter(Boolean).join(", ");
  put(q("#time"), clock(M.n));
  put(q("#dist"), `${fmt(x.dist || 0, 2)}<small>km</small>`);
  q("#dash").className = M.state;
  q("#state span").textContent = T.state[M.state];
  document.title = `${q("#who").textContent} · ${T.state[M.state]}`;
  fit(say(M));
  leadCard(M);
  heartCard(M);
  stepCard(M);

  const Z = M.zones[M.zoneKey], host = q("#zones"), sum = Z ? Z.reduce((a, z) => a + z.seconds, 0) : 0;
  q("#zname").textContent = Z ? T.zones[M.zoneKey] : "";
  put(host, sum ? Z.map((z, i) => {
    const w = z.seconds / sum * host.clientWidth, c = zoneColor(Z, i);
    return z.seconds ? `<span title="${esc(T.zone(z.label))}: ${clock(z.seconds)}" style="flex:${z.seconds} 1 0;background:${c};color:${darkInk(c) ? "#101112" : "#fff"}">${w > 76 ? `${esc(z.label)}&ensp;${clock(z.seconds)}` : w > 30 ? esc(z.label) : ""}</span>` : "";
  }).join("") : "");
  const tot = [];
  if (isNum(x.kcal)) tot.push([fmt(x.kcal), "kcal"]);
  if (x.elev >= 1) tot.push([fmt(x.elev), T.climbed]);
  if ((M.cur || M.ended || M.work) && mean(M.S, L.key)) tot.push([L.f(mean(M.S, L.key)), T.tot(L.unit)]);
  if (M.has("hr") && L.key !== "hr") tot.push([fmt(mean(M.S, "hr")), T.tot(T.hrShort)]);
  put(q("#tots"), tot.map(([a, b]) => `<span class="tot dim"><span class="n">${esc(a)}</span> ${esc(b)}</span>`).join(""));
}

// ---------------------------------------------------------------- intervals side by side
const fade = (k, n) => .25 + .3 * (k + 1) / n;

function side(M) {
  const { L, reps, work, ended } = M, hr = M.has("hr"), key = hr ? "hr" : L.key, val = hr ? (v) => fmt(v) : L.f;
  const box = q("#side"), rows = box.clientHeight < 240 ? 4 : box.clientHeight < 300 ? 5 : 6;
  const started = reps.filter((r) => r.a.length > 1), vis = started.slice(-rows);
  const from = Math.max(0, Math.min(reps.length - rows, started.length - rows + (ended || started.length === reps.length ? 0 : 1)));
  const shown = reps.slice(from, from + rows), word = work ? T.interval : T.part[M.m.sport] || T.part.ride;
  q("#side h2").textContent = T.by(hr ? T.hr : L.name, word) + (work ? T.overlaid : "");

  const svg = q("#over svg"), W = svg.clientWidth, H = svg.clientHeight, vals = vis.flatMap((r) => r.all.map((s) => s[key])).filter((v) => isNum(v) && v > 0);
  if (W > 40 && H > 40 && vals.length > 1) {
    const fs = fontSize(), l = fs * 2.6, b = fs * 1.6, step = hr ? 10 : 0;
    const same = work && vis.every((r) => r.len && r.len === vis[0].len) ? vis[0].len : 0;
    const dur = Math.max(30, same ? same + 120 : Math.max(...vis.map((r) => r.all[r.all.length - 1].active - r.all[0].active)) * 1.05);
    let lo = Math.min(...vals), hi = Math.max(...vals);
    if (hr) { lo = Math.floor((lo - 2) / step) * step; hi = Math.ceil((hi + 2) / step) * step; } else { lo *= .95; hi *= 1.05; }
    const X = (t) => l + Math.min(1, t / dur) * (W - l - 6), Y = (v) => 4 + (hi - v) / (hi - lo) * (H - b - 8);
    const grid = hr ? steps10(lo, hi, (H - b) / (fs * 2)) : L.ticks.filter((v) => v > lo && v < hi);
    let g = grid.map((v) => `<line x1="${l}" x2="${W}" y1="${Y(v)}" y2="${Y(v)}" stroke="var(--line)"/><text x="0" y="${Y(v) + fs * .35}" font-size="${fs}">${val(v)}</text>`).join("");
    if (same) {
      g += `<line x1="${X(same)}" x2="${X(same)}" y1="0" y2="${H - b}" stroke="var(--faint)"/><text x="${X(same) - 6}" y="${H - 2}" text-anchor="end" font-size="${fs}">${T.work} ${clock(same)}</text>`;
      if (W - X(same) > fs * 5.5) g += `<text x="${W}" y="${H - 2}" text-anchor="end" font-size="${fs}">${T.recovery}</text>`;
    } else g += `<text x="${l}" y="${H - 2}" font-size="${fs}">${T.sincePart}</text>`;
    vis.forEach((r, k) => {
      const last = k === vis.length - 1, t0 = r.all[0].active, thin = Math.max(3, Math.floor(r.all.length / 120)), pts = [];
      for (let i = 0; i < r.all.length; i += thin) {        // means over a few seconds: whole beats would draw stairs
        const v = mean(r.all.slice(Math.max(0, i - 4), i + 5).filter((s) => s[key] > 0), key), t = r.all[i].active - t0;
        if (v != null && t <= dur) pts.push([X(t), Y(v)]);
      }
      if (!pts.length) return;
      g += `<path d="${path(pts)}" fill="none" stroke="var(--ink)" stroke-linejoin="round" stroke-linecap="round" stroke-width="${last ? 3 : 2}" opacity="${last ? 1 : fade(k, vis.length)}"/>`;
      if (last && !ended) g += `<circle cx="${pts[pts.length - 1][0]}" cy="${pts[pts.length - 1][1]}" r="5.5" fill="var(--ink)" stroke="var(--bg)" stroke-width="2"/>`;
    });
    put(svg, g);
  } else put(svg, "");
  svg.setAttribute("aria-label", q("#side h2").textContent);

  const goals = work && reps.some((r) => isNum(r.goal)), recs = work && reps.some((r) => r.rec != null), two = hr && L.key !== "hr";
  const cell = (v) => `<td>${v}</td>`;
  put(q("#reps"), reps.length ? `<tr><th>${word}</th><th>${L.name}</th>${goals ? `<th>${T.toTarget}</th>` : ""}${two ? `<th>${T.hrShort} Ø</th><th>${T.end}</th>` : ""}${recs ? `<th>${T.after}</th>` : ""}</tr>` + shown.map((r) => {
    const on = r.a.length > 1, k = vis.indexOf(r), o = on && isNum(r.goal) && isNum(r.main) && r.a.length > 20 ? L.off(r.main, r.goal) : null;
    const sign = o > 0 ? "+" : o < 0 ? "−" : "±";
    return `<tr class="${on ? "" : "todo"}"><td><span class="key" style="opacity:${!on ? .15 : k === vis.length - 1 ? 1 : fade(k, vis.length)}"></span>${r.i + 1}</td>`
      + cell(on ? L.f(r.main) : isNum(r.goal) ? L.f(r.goal) : "")
      + (goals ? cell(o == null ? "" : `${sign}${fmt(Math.abs(o), L.du === "km/h" ? 1 : 0)} <small>${L.du.replace("/km", "")}</small>`) : "")
      + (two ? cell(on ? fmt(r.hr) : "") + cell(!on ? "" : r.open && !ended ? `<small>${T.running}</small>` : fmt(r.endHr)) : "")
      + (recs ? cell(r.rec == null ? "" : `${r.rec >= 0 ? "−" : "+"}${fmt(Math.abs(r.rec))}`) : "") + "</tr>";
  }).join("") : "");
}
/** Multiples of 10 (or 20) between lo and hi, few enough to read. */
function steps10(lo, hi, max) {
  const s = [10, 20, 50].find((k) => (hi - lo) / k <= max) || 100, out = [];
  for (let v = Math.ceil(lo / s) * s; v <= hi; v += s) out.push(v);
  return out;
}

// ---------------------------------------------------------------- body and technique
const VITALS = [["dfa", 2, ""], ["smo2", 0, "%"], ["power", 0, "W"], ["speed", 1, "km/h"], ["cadence", 0, ""], ["stride", 2, "m"],
  ["coreTemp", 1, "°C"], ["glucose", 0, "mg/dL"], ["incline", 1, "%"], ["rmssd", 0, "ms"], ["hsi", 1, ""], ["roomTemp", 1, "°C"]];

function vitals(M) {
  const sport = M.m.sport, { S, L, ended } = M;
  const list = VITALS.filter(([k]) => app.data.stats.metrics[k] && k !== L.key && !(k === "speed" && sport === "run" && L.key === "power" && M.has("stride"))
    && !(k === "stride" && sport !== "run")).slice(0, 8);
  put(q("#body"), list.map(([k, d, unit]) => {
    const f = k === "stride" ? .01 : 1, peak = k === "coreTemp";
    const name = k === "cadence" && sport === "row" ? T.strokes : T.m[k], u = k === "cadence" ? (sport === "ride" ? "rpm" : "spm") : unit;
    const recent = S.slice(-10).map((s) => s[k]).filter(isNum), all = ended ? S : S.slice(-600);
    const v = !ended ? recent[recent.length - 1] : peak ? app.data.stats.metrics[k].max : mean(S, k);
    const thin = Math.max(1, Math.floor(all.length / 60)), w = all.filter((s, i) => isNum(s[k]) && (all.length - 1 - i) % thin === 0).map((s) => s[k]);
    let line = "";
    if (w.length > 1) {
      const lo = Math.min(...w), hi = Math.max(...w), r = Math.max(hi - lo, Math.abs(hi) * .03) || 1;
      line = `<path d="${path(w.map((y, i) => [i / (w.length - 1) * 97 + 1, 92 - (y - lo) / r * 84]))}" fill="none" stroke="var(--dim)" stroke-width="2" vector-effect="non-scaling-stroke" stroke-linejoin="round"/>`;
    }
    return `<div><span>${esc(name)}${!ended ? "" : peak ? " max" : " Ø"}</span><div class="n">${isNum(v) ? fmt(v * f, d) : "–"}<small>${u}</small></div><svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">${line}</svg></div>`;
  }).join(""));
}

// ---------------------------------------------------------------- the session as a landscape
const fontSize = () => Math.max(12.5, parseFloat(getComputedStyle(q("#dash")).fontSize));
const GHOST = { interval: 1, active: .8, warmup: .5, cooldown: .45, recovery: .4, rest: .2 };   // height of a step without a target
let geo = null, hover = null;

function landscape(M) {
  const host = q("#land"), svg = q("#land svg"), W = svg.clientWidth, H = host.clientHeight - parseFloat(getComputedStyle(host).paddingTop);
  if (W < 60 || H < 60) return;
  svg.style.height = `${H}px`;
  const { S, L, n, cur, ahead, ended, runs } = M, fs = fontSize(), l = fs * 3.4, b = fs * 1.7, gap = fs * 1.1;

  // The time axis reaches to the end of the plan; a free session grows.
  const rest = cur ? left(M).seconds : 0, future = [];
  let t = n + rest;
  if (cur && rest > 0) future.push({ s: cur.step, a: n, e: t, from: left(M).frac });
  for (const s of ahead) { const d = s.duration || 300; future.push({ s, a: t, e: t + d, from: 0 }); t += d; }
  const total = ended ? Math.max(n, 60) : cur || ahead.length ? Math.max(t, n, 60) : Math.max(1200, Math.ceil(n * 1.12 / 300) * 300);

  const lanes = [1], kinds = ["main"], low = H < fs * 13;
  if (M.has("hr") && L.key !== "hr") { lanes.push(low ? .5 : .42); kinds.push("hr"); }
  if (M.has("dfa") && !low) { lanes.push(.26); kinds.push("dfa"); }
  const sum = lanes.reduce((a, c) => a + c), room = H - b - gap * (lanes.length - 1), tops = [];
  let y = 0;
  for (const k of lanes) { const h = room * k / sum; tops.push([y, h]); y += h + gap; }

  // Columns of two pixels: averages, coloured by the zone they fall into.
  const X = (s) => l + s / total * (W - l - 2), cols = [], per = total / ((W - l) / 2), Z = M.zones[M.zoneKey];
  for (let i = 0; i < S.length;) {
    const c = Math.floor((S[i].active - 1) / per); let j = i;
    while (j < S.length && Math.floor((S[j].active - 1) / per) === c) j++;
    const a = S.slice(i, j), v = M.zoneKey ? mean(S.slice(Math.max(0, i - 8), j + 8), M.zoneKey) : null;   // calmer: no flicker at a bound
    cols.push({ t: c * per, v: mean(a, L.key) || 0, z: v ? zoneIndex(Z, v) : -1, hr: mean(a, "hr"), dfa: mean(a, "dfa") });
    i = j;
  }
  const goals = [...runs.map((r) => r.step), ...ahead].flatMap((s) => [goalAt(s, L, 0), goalAt(s, L, 1)]).filter(isNum);
  const peak = Math.max(1, ...goals, ...cols.map((c) => c.v)), [y0, h0] = tops[0], base = y0 + h0, top = peak * h0 / Math.max(h0 * .5, h0 - fs * 2);
  const Y = (v) => base - Math.min(1, v / top) * h0;
  const color = (z) => z < 0 ? "var(--dim)" : zoneColor(Z, z);
  let g = `<defs>${[-1, 0, 1, 2, 3, 4, 5, 6].filter((z) => z < 0 || Z).map((z) => `<linearGradient id="g${z}" gradientUnits="userSpaceOnUse" x1="0" x2="0" y1="${y0}" y2="${base}"><stop style="stop-color:${color(z)}"/><stop offset="1" style="stop-color:${color(z)}" stop-opacity=".38"/></linearGradient>`).join("")}</defs>`;

  let lastY = -99;
  for (const v of L.ticks) {
    if (v > peak * 1.04 || v < peak * .2 || Y(v) - lastY < fs * 1.5) continue;
    lastY = Y(v);
    g += `<line x1="${l}" x2="${W}" y1="${lastY}" y2="${lastY}" stroke="var(--line)"/><text x="0" y="${lastY + fs * .35}" font-size="${fs}">${L.f(v)}</text>`;
  }
  // still to come
  const isWork = (s) => kindOf(s) === M.work, h = (s, frac) => goalAt(s, L, frac) ?? (GHOST[kindOf(s)] || .5) * peak;
  for (const f of future) {
    const a = X(f.a), e = Math.max(a, X(f.e) - 2);
    g += `<path d="M${a} ${base}L${a} ${Y(h(f.s, f.from))}L${e} ${Y(h(f.s, 1))}L${e} ${base}Z" fill="var(--ink)" opacity="${isWork(f.s) ? .2 : .1}"/>`;
  }
  // done
  for (let i = 0; i < cols.length;) {
    let j = i;
    while (j < cols.length && cols[j].z === cols[i].z) j++;
    const run = cols.slice(i, Math.min(j + 1, cols.length)).map((c) => [X(c.t), Y(c.v)]);
    if (j >= cols.length) run.push([X(n), run[run.length - 1][1]]);
    g += `<path d="M${run[0][0].toFixed(1)} ${base}${path(run).replace("M", "L")}L${run[run.length - 1][0].toFixed(1)} ${base}Z" fill="url(#g${cols[i].z})"/>`;
    i = j;
  }
  // targets over what is done, names over everything
  const crest = (a, e) => Math.max(0, ...cols.filter((c) => c.t >= a && c.t < e).map((c) => c.v));
  const label = (s, a, e, rep) => {
    const txt = rep ? String(rep.i + 1) : ["recovery", "rest"].includes(kindOf(s)) ? "" : nameOf(s, M);
    if (!txt || X(e) - X(a) < txt.length * fs * .55) return "";
    const free = goalAt(s, L) == null && a < n;          // no target: above what was really done
    const yy = Y(free ? crest(a, e) : Math.max(h(s, 0), h(s, 1))) - fs * .6;
    return `<text x="${(X(a) + X(e)) / 2}" y="${yy}" text-anchor="middle" font-size="${fs * (rep ? 1.25 : 1)}" ${rep ? 'style="fill:var(--ink);font-weight:700"' : ""}>${esc(txt)}</text>`;
  };
  for (const r of runs) {
    const end = r.end ?? n, full = r === cur ? n + rest : end;
    if (goalAt(r.step, L) != null && r.rep) g += `<line x1="${X(r.start)}" x2="${X(end)}" y1="${Y(goalAt(r.step, L, 0))}" y2="${Y(goalAt(r.step, L, r === cur ? left(M).frac || 0 : 1))}" stroke="var(--ink)" stroke-width="1.5" stroke-dasharray="6 4"/>`;
    g += label(r.step, r.start, full, r.rep);
  }
  let k = runs.filter((r) => r.rep).length;
  for (const f of future) if (f.a !== n || !cur) g += label(f.s, f.a, f.e, isWork(f.s) ? { i: k++ } : null);
  g += `<line x1="${l}" x2="${W}" y1="${base}" y2="${base}" stroke="var(--faint)"/>`;

  // heart rate and DFA: the same time axis, a scale of their own
  const lane = (i, key, lo, hi, ref, text, d) => {
    const [yy, hh] = tops[i], V = (v) => yy + (hi - Math.max(lo, Math.min(hi, v))) / (hi - lo) * hh;
    let o = `<line x1="${l}" x2="${W}" y1="${yy + hh}" y2="${yy + hh}" stroke="var(--line)"/>`;
    if (ref != null) o += `<text x="0" y="${V(ref) + fs * .35}" font-size="${fs}">${fmt(ref, d)}</text><line x1="${l}" x2="${W}" y1="${V(ref)}" y2="${V(ref)}" stroke="var(--dim)" stroke-width="1.5" stroke-dasharray="6 4" opacity=".7"/>`;
    const atStart = ended || W - X(n) < text.length * fs * .52;       // no room behind the cursor
    const at = ref == null ? yy + fs : V(ref) + (atStart && key === "dfa" ? fs * 1.15 : -fs * .45);
    o += `<text x="${atStart ? l + 4 : W}" y="${at}" text-anchor="${atStart ? "start" : "end"}" font-size="${fs}" style="paint-order:stroke;stroke:var(--bg);stroke-width:4px">${esc(text)}</text>`;
    let d0 = "", prev = null, last = null;
    for (const c of cols) {                  // a gap in the data is a gap in the line
      if (!c[key]) continue;
      last = [X(c.t), V(c[key])];
      d0 += `${prev != null && c.t - prev <= Math.max(10, per * 2.5) ? "L" : "M"}${last[0].toFixed(1)} ${last[1].toFixed(1)}`;
      prev = c.t;
    }
    if (last) o += `<path d="${d0}" fill="none" stroke="var(--ink)" stroke-width="2" stroke-linejoin="round"/>` + (ended ? "" : `<circle cx="${last[0]}" cy="${last[1]}" r="5" fill="var(--ink)" stroke="var(--bg)" stroke-width="2"/>`);
    return o;
  };
  kinds.forEach((kind, i) => {
    if (kind === "hr") {
      const v = app.data.stats.metrics.hr, lthr = M.m.profile?.zones?.hr?.[M.m.sport]?.lthr ?? null;
      g += lane(i, "hr", Math.min(90, v.min), Math.max(v.max, lthr || 0, 120) + 4, lthr, lthr ? `${T.hr}, ${DE ? T.threshold : T.threshold.toLowerCase()} ${fmt(lthr)}` : T.hr, 0);
    }
    if (kind === "dfa") g += lane(i, "dfa", .3, 1.3, .75, `${T.mark} ${fmt(.75, 2)}`, 2);
  });

  const every = ([1, 2, 5, 10, 15, 20, 30, 60].find((m) => m * 60 / total * (W - l) > fs * 5) || 120) * 60;
  for (let s = 0; s <= total - every * .3; s += every) g += `<text x="${X(s)}" y="${H - fs * .25}" font-size="${fs}" ${s ? 'text-anchor="middle"' : ""}>${s ? s / 60 : `0 ${T.minutes}`}</text>`;
  if (!ended) g += `<line x1="${X(n)}" x2="${X(n)}" y1="${y0}" y2="${H - b}" stroke="var(--ink)" stroke-width="2"/>`;
  g += `<line id="hair" y1="0" y2="${H - b}" stroke="var(--ink)" opacity=".6" visibility="hidden"/>`;
  svg.innerHTML = g;
  svg.setAttribute("aria-label", T.session);
  geo = { M, l, W, n, total };
  if (hover != null) tip(hover);
}

function tip(px) {
  const el = q("#tip"), hair = q("#hair");
  if (!geo || !hair) return;
  const { M, l, W, n, total } = geo, t = (px - l) / (W - l - 2) * total, s = M.S[bisect(M.S, t)];
  if (t < 0 || t > n || !s) { el.style.display = "none"; return hair.setAttribute("visibility", "hidden"); }
  hair.setAttribute("x1", px); hair.setAttribute("x2", px); hair.setAttribute("visibility", "visible");
  const r = M.runs.find((y) => t >= y.start && t < (y.end ?? Infinity)), Z = M.zones[M.zoneKey], lines = [];
  const zone = (k) => Z && k === M.zoneKey && s[k] > 0 ? `, ${esc(T.zone(Z[zoneIndex(Z, s[k])].label))}` : "";
  lines.push(`<b>${clock(t)}</b> ${r ? esc(nameOf(r.step, M)) : ""}${r?.rep ? ` ${r.rep.i + 1}` : ""}`);
  if (isNum(s[M.L.key])) lines.push(`${M.L.name} ${M.L.f(s[M.L.key])} ${M.L.unit}${zone(M.L.key)}`);
  if (isNum(s.hr) && M.L.key !== "hr") lines.push(`${T.hr} ${fmt(s.hr)}${zone("hr")}`);
  if (isNum(s.dfa)) lines.push(`DFA α1 ${fmt(s.dfa, 2)}`);
  put(el, lines.join("<br>"));
  el.style.display = "block"; el.style.top = "8px"; el.style.left = `${Math.min(px + 12, W - el.offsetWidth - 4)}px`;
}
q("#land").addEventListener("pointermove", (e) => { hover = e.clientX - q("#land").getBoundingClientRect().left; tip(hover); });
q("#land").addEventListener("pointerleave", () => { hover = null; q("#tip").style.display = "none"; q("#hair")?.setAttribute("visibility", "hidden"); });

// ---------------------------------------------------------------- start page
function startPage() {
  const p = app.pairing;
  if (!p) return;
  const list = p.pairings;
  q("#hint").textContent = p.window === "locked" ? T.start.locked : !list.length ? T.start.none : p.window === "open" ? T.start.open : T.start.pick;
  q("#all-requests").textContent = T.start.requests;
  put(q("#users"), list.map((u) => {
    const m = app.sessions.get(newestId(u.id)), st = waiting(u.id, m) ? "ready" : !m ? "" : stateOf(m) === "silent" ? "lost" : stateOf(m);
    const what = m ? [T.sport[m.sport], m.workout?.name, st === "ended" ? new Date(m.startedAt).toLocaleString(LANG, { dateStyle: "medium", timeStyle: "short" }) : ""].filter(Boolean).join(", ") : T.start.noSession;
    return `<div class="user"><a class="go" href="/u/${esc(u.id)}"><strong>${esc(u.name)}</strong><span class="dim">${esc(what)}</span></a>`
      + `<span class="n">${m ? `${clock(m.active)}<small>${fmt(m.dist, 2)} km</small>` : ""}</span><span class="st ${st}">${st ? T.state[st] : ""}</span>`
      + `<a class="more" href="/u/${esc(u.id)}/details">${T.start.details}</a></div>`;
  }).join(""));
}

// ---------------------------------------------------------------- loop
const wanted = new URLSearchParams(location.search).get("session");   // the details page links to one session
let shownId = null;

/** Live is on in the user's app and nothing runs yet: say so instead of showing the last session. */
function waiting(pairing, m) {
  return isReady(pairing) && (!m || ["ended", "silent"].includes(stateOf(m)));
}

function draw() {
  const m = meta(), ready = !!(m && app.data) && !waiting(SCOPE, m);
  q("#stage").hidden = !ready;
  q("#wait").hidden = ready || !app.pairing || app.loading;
  if (!ready) {
    const u = app.pairing?.pairings.find((y) => y.id === SCOPE), [head, text] = !u ? T.gone : waiting(SCOPE, m) ? T.ready(u.name) : T.wait(u.name);
    q("#wait h1").textContent = head; q("#wait p").textContent = text; q("#to-start").textContent = T.overview;
    return;
  }
  const last = app.data.samples[app.data.samples.length - 1]?.active || 0;
  if (shownId !== m.id) { shownId = m.id; cursor = last; geo = null; }
  if (stateOf(m) === "ended" || cursor > last) cursor = last;
  const M = model(m);
  numbers(M);
  vitals(M);      // before the two charts: whether it is there decides how much room they get
  side(M);
  landscape(M);
}
/** For new data and once a second. Two steps at least: at one a second the gap would stay, since one new second arrives meanwhile. */
function tick() {
  if (!SCOPE) return startPage();
  const last = app.data?.samples[app.data.samples.length - 1]?.active || 0, behind = last - cursor;
  cursor = behind <= 2 || behind > 60 ? last : cursor + Math.max(2, Math.ceil(behind / 3));
  draw();
}

q("#start").hidden = !!SCOPE;
if (SCOPE) {
  if (wanted) { app.current = wanted; app.follow = false; }
  Object.assign(app.on, { pairing: draw, sessions: draw, data: tick });
  new ResizeObserver(draw).observe(q("#stage"));
  document.fonts?.ready.then(draw);
} else {
  Object.assign(app.on, { pairing: startPage, sessions: startPage });
}
setInterval(tick, 1000);
connect();
