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
  stopped: "steht", left: "noch", next: "Dann", at: "bei", last: "Letzter Step",
  interval: "Intervall", intervals: (n) => `${n} ${n === 1 ? "Intervall" : "Intervalle"}`,
  step: (i) => `Step ${i}`, steps: (n) => `${n} ${n === 1 ? "Step" : "Steps"}`, again: "Wiederholung", percent: "% geschafft", ofSteps: (n) => `von ${n} Steps`,
  round: (i, n) => `Runde ${i} von ${n}`, rounds: (n) => `${n} Runden`, roundNow: ": diese Runde hell, frühere blass", roundAll: ": alle Runden übereinander, die letzte hell",
  part: { run: "Kilometer", ride: "Abschnitt", row: "Abschnitt" }, toGo: (x) => `Noch ${x}`,
  faster: "schneller", slower: "langsamer", more: "mehr", less: "weniger",
  above: "über dem Ziel", below: "unter dem Ziel", tooFast: "schneller als geplant", tooSlow: "langsamer als geplant",
  by: (v, x) => `${v} je ${x}`, overlaid: ", übereinandergelegt", planned: "Geplantes Training", no: "Nr.", length: "Länge", actual: "Ist", stillLeft: (x) => `noch ${x}`, end: "Ende", noData: "keine Daten",
  running: "läuft", recovery: "Erholung",
  zones: { hr: "Zeit in Herzfrequenzzonen", power: "Zeit in Leistungszonen", speed: "Zeit in Tempozonen" },
  climbed: "m bergauf", session: "Verlauf der Session", minutes: "min",
  m: { dfa: "DFA α1", smo2: "SmO₂", power: "Leistung", speed: "Tempo", cadence: "Kadenz", stride: "Schrittlänge",
    coreTemp: "Kerntemperatur", glucose: "Glukose", incline: "Steigung", roomTemp: "Raumtemperatur" },
  strokes: "Schlagzahl", dfa: ["locker", "aerob", "Schwelle", "intensiv"], trend: ["fällt", "stabil", "steigt"], heat: (n, hsi) => `Stufe ${n} · HSI ${hsi}`,
  say: {
    lost: (s) => `Seit ${s} keine Daten. Du siehst den letzten Stand.`,
    doneAll: (off, u) => `Alle Intervalle geschafft${off == null ? "" : `, höchstens ${off} ${u} neben dem Ziel`}.`,
    doneSome: (k, n) => `${k} von ${n} Steps geschafft.`,
    doneFree: (km, hr) => `${km} km geschafft${hr ? `, Puls im Schnitt ${hr}` : ""}.`,
    paused: (hr) => `Pause${hr ? `. Puls ${hr}` : ""}.`,
    split: (part, i, v) => `${part} ${i} in ${v}`,
    warm: (name, t) => `${name}. Noch ${t} bis zum ersten Intervall.`,
    recovering: (i, d) => `Erholung nach Step ${i}: Puls bisher ${schlag(d)} gefallen.`,
    recovered: (i, d, p) => `Puls nach Step ${i} in einer Minute um ${d} gefallen${p == null ? "" : `, davor um ${p}`}.`,
    starting: (name, goal) => `${name} läuft an${goal ? `. Ziel ${goal}` : ""}.`,
    onTarget: "im Ziel", off: (n, u, w) => `${u === "s/km" || u === "s" ? "läuft" : "liegt"} ${n} ${u} ${w}`,
    hr: (hr) => `, Puls bei ${hr}`,
    cmp: (d, what) => d > 1 ? `, Puls ${schlag(d)} höher als ${what}` : d < -1 ? `, Puls ${schlag(-d)} niedriger als ${what}` : `, Puls wie ${what}`,
    lastRep: "im letzten", inRep: (i) => `in Step ${i}`, repeat: (i) => `Wiederholung von Step ${i}`, part: (p, i) => `bei ${p} ${i}`,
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
  interval: "Interval", intervals: (n) => `${n} ${n === 1 ? "interval" : "intervals"}`,
  step: (i) => `Step ${i}`, steps: (n) => `${n} ${n === 1 ? "step" : "steps"}`, again: "repeat", percent: "% done", ofSteps: (n) => `of ${n} steps`,
  round: (i, n) => `Round ${i} of ${n}`, rounds: (n) => `${n} rounds`, roundNow: ": this round bright, earlier ones faint", roundAll: ": all rounds overlaid, the last one bright",
  part: { run: "Kilometre", ride: "Split", row: "Split" }, toGo: (x) => `${x} to go`,
  faster: "faster", slower: "slower", more: "more", less: "less",
  above: "above target", below: "below target", tooFast: "faster than planned", tooSlow: "slower than planned",
  by: (v, x) => `${v} by ${x.toLowerCase()}`, overlaid: ", overlaid", planned: "Planned workout", no: "No.", length: "Length", actual: "Actual", stillLeft: (x) => `${x} left`, end: "End", noData: "no data",
  running: "running", recovery: "Recovery",
  zones: { hr: "Time in heart rate zones", power: "Time in power zones", speed: "Time in pace zones" },
  climbed: "m climbed", session: "The session so far", minutes: "min",
  m: { dfa: "DFA α1", smo2: "SmO₂", power: "Power", speed: "Speed", cadence: "Cadence", stride: "Step length",
    coreTemp: "Core temp.", glucose: "Glucose", incline: "Incline", roomTemp: "Room temp." },
  strokes: "Stroke rate", dfa: ["easy", "aerobic", "threshold", "hard"], trend: ["falling", "steady", "rising"], heat: (n, hsi) => `Level ${n} · HSI ${hsi}`,
  say: {
    lost: (s) => `No data for ${s}. You see the last state.`,
    doneAll: (off, u) => `All intervals done${off == null ? "" : `, at most ${off} ${u} off target`}.`,
    doneSome: (k, n) => `${k} of ${n} steps done.`,
    doneFree: (km, hr) => `${km} km done${hr ? `, average heart rate ${hr}` : ""}.`,
    paused: (hr) => `Paused${hr ? `. Heart rate ${hr}` : ""}.`,
    split: (part, i, v) => `${part} ${i} in ${v}`,
    warm: (name, t) => `${name}. ${t} until the first interval.`,
    recovering: (i, d) => `Recovery after step ${i}: heart rate down ${d} so far.`,
    recovered: (i, d, p) => `Heart rate fell by ${d} in the minute after step ${i}${p == null ? "" : `, by ${p} the time before`}.`,
    starting: (name, goal) => `${name} starting${goal ? `. Target ${goal}` : ""}.`,
    onTarget: "on target", off: (n, u, w) => `is ${n} ${u} ${w}`,
    hr: (hr) => `, heart rate ${hr}`,
    cmp: (d, what) => d > 1 ? `, heart rate ${beats(d)} higher than ${what}` : d < -1 ? `, heart rate ${beats(-d)} lower than ${what}` : `, heart rate as ${what}`,
    lastRep: "in the last one", inRep: (i) => `in step ${i}`, repeat: (i) => `Repeat of step ${i}`, part: (p, i) => `in ${p.toLowerCase()} ${i}`,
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
  ticks: (total === 3600 ? [150, 180, 210, 240, 270, 300, 330, 360, 390, 420, 480, 540, 600, 900] : [80, 90, 100, 110, 120, 135, 150, 180, 240]).map((s) => total / s),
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
const kindOf = (s) => {
  const k = s.type || LABEL[s.label] || "active";
  return k === "rest" && Math.max(s.target?.speed || 0, s.target?.power || 0) > 0 ? "recovery" : k;   // easy going, not standing still
};
const isEasy = (s) => ["recovery", "rest", "cooldown"].includes(kindOf(s));
const SIGNAL_SECONDS = 15;   // the app sends every second; longer silence is worth saying
const GAP_SECONDS = 10;      // without a sample for longer the charts show a hole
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

const near = (a, b) => a == null || b == null ? a == null && b == null : Math.abs(a - b) <= Math.abs(a) * .01;
const sameLength = (a, b) => a.isDistance === b.isDistance && Math.abs(a.len - b.len) <= Math.max(1, a.len * .02);
const sameTarget = (a, b) => near(a.from, b.from) && near(a.to, b.to), equal = (a, b) => sameLength(a, b) && sameTarget(a, b);
/** What a step asks for, as it was at first. */
const effort = (r, L) => ({ len: r.asked.dist ?? r.asked.len, isDistance: r.asked.dist != null, from: goalAt(r.step, L, 0), to: goalAt(r.step, L, 1) });

/** The repeated blocks of a workout, "5 × (2 min, 1 min, 1 min, 5 min)": first step, steps of one round, how many,
 *  and the step behind the last one. Length and target decide, never the names of the steps; null stands for a step
 *  that never repeats (warm-up, cool-down). The last round may lack its end: 4 × (4 min, 2 min), 4 min. */
function findRounds(E) {
  const found = [];
  for (let i = 0; i < E.length;) {
    let best = null;                     // the block that covers the most steps, of two equal ones the shorter round
    for (let size = 1; i + 2 * size <= E.length; size++) {
      let end = i + size;
      while (end < E.length && E[end - size] && E[end] && equal(E[end - size], E[end])) end++;
      let count = Math.floor((end - i) / size);
      if (count < 2) continue;
      const rest = (end - i) % size;
      if (rest && rest * 2 >= size) count++; else end -= rest;
      if (end > (best?.end ?? 0)) best = { first: i, size, count, end };
    }
    if (best) found.push(best);
    i = best ? best.end : i + 1;
  }
  return found;
}
const isIn = (R, i) => i != null && i >= R.first && i < R.end;
const roundOf = (R, i) => Math.min(R.count - 1, Math.floor(Math.max(0, i - R.first) / R.size));

/** Which intervals may lie on top of each other: curves say something only among efforts that ask for the
 *  same thing. Per effort the positions of its set. In this order: equal neighbours (3 × 5 min); neighbours
 *  with one target and different lengths (2-4-6-4-2); equal ones apart from each other (all "overs" of
 *  over-unders); neighbours of one length with different targets. What is left stands alone. */
function repSets(E) {
  const set = E.map(() => null), join = (list) => { if (list.length > 1) for (const i of list) set[i] = list; };
  const neighbours = (belongs) => {
    let run = [];
    for (let i = 0; i < E.length; i++) {
      if (!set[i] && run.length && belongs(E[run[run.length - 1]], E[i])) { run.push(i); continue; }
      join(run);
      run = set[i] ? [] : [i];
    }
    join(run);
  };
  neighbours(equal);
  neighbours((a, b) => a.from != null && sameTarget(a, b));
  for (let i = 0; i < E.length; i++) if (!set[i]) join([...E.keys()].filter((k) => !set[k] && equal(E[k], E[i])));
  neighbours((a, b) => a.len > 0 && sameLength(a, b));
  return E.map((_, i) => set[i] || [i]);
}

function model(m) {
  const bare = !["speed", "power", "hr"].some((k) => app.data.stats.metrics[k]);
  const all = bare ? withPace(app.data.samples) : app.data.samples, S = all.slice(0, bisect(all, cursor + .001)), x = S[S.length - 1] || {};
  const n = x.active || 0, ended = stateOf(m) === "ended", plan = m.workout?.steps || [];
  const has = (k) => !!app.data.stats.metrics[k] || (bare && k === "speed"), quiet = (Date.now() - (app.seenAt.get(m.id) || 0)) / 1000;
  const state = ended ? "ended" : m.state === "paused" ? "paused" : quiet > SIGNAL_SECONDS ? "lost" : "live";

  // What was really done, step by step: jumps and repeats included. `set` counts the workouts of the session: in
  // another one the same index means another step. `planned` is the step as it was when it first began: an
  // extension does not change what it is compared with.
  const done = [];
  let open = null, set = 0, over = false, first = {};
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
    if (e.type !== "step" || !e.step) { over = true; continue; }
    if (over) { set++; over = false; first = {}; }
    const planned = first[e.step.index] = first[e.step.index] || e.step;
    done.push(open = { step: e.step, start: Math.max(0, at), end: null, set, planned });
  }
  if (ended && open) open.end = n;
  for (const r of done) r.cut = isCut(r, S);
  const runs = done.filter((r) => r.end == null || r.end - r.start >= 5);
  const cur = ended ? null : open;
  // Broken off, and started again or still to come: that attempt does not count.
  runs.forEach((r, i) => {
    r.replaced = r.cut && (runs.slice(i + 1).some((y) => y.step.index === r.step.index && y.set === r.set) || (!!cur && r.set === cur.set && r.step.index > cur.step.index));
  });
  const ahead = ended ? [] : cur ? plan.slice(cur.step.index + 1) : done.length ? [] : plan;

  // Which steps are the work: intervals, or else repeated steady steps.
  const basis = plan.length ? plan : runs.map((r) => r.step), count = (k) => basis.filter((s) => kindOf(s) === k).length;
  const work = ["interval", "active"].find((k) => count(k) >= 2) || null;
  const L = leadOf(m.sport, basis, has);
  let reps, sets, block = null;
  if (work) {
    // All steps, done and to come, with their place in the plan. An interval has the number of its step.
    const now = runs[runs.length - 1]?.set ?? 0, base = plan.length - ahead.length, finished = new Set();
    const slots = [...runs, ...ahead.map((step, i) => ({ step: { ...step, index: base + i }, set: now }))];
    for (const y of slots.slice(runs.length)) y.planned = runs.find((r) => r.step.index === y.step.index && r.set === now)?.planned || y.step;
    const easyAfter = (i) => {
      let t = 0;
      for (let j = i + 1; j < slots.length && isEasy(slots[j].step); j++) if (slots[j + 1]?.step.index !== slots[j].step.index) t += slots[j].step.duration || 0;   // started again: it counts once
      return t;
    };
    reps = [];
    slots.forEach((y, i) => {
      if (kindOf(y.step) !== work || y.set !== now || y.replaced) return;
      // It recovers as long as easy steps follow, not in the next effort.
      const r = rep(S, y, reps.length, n, L, runs.slice(i + 1).find((z) => !isEasy(z.step))?.start ?? n);
      r.no = y.step.index + 1;
      r.again = finished.has(y.step.index);
      r.label = r.again ? `${r.no} ↻` : `${r.no}`;
      if (y.end != null && !y.cut) finished.add(y.step.index);
      r.easyLen = easyAfter(i);
      r.easy = Math.min(120, r.easyLen);
      y.rep = r;
      reps.push(r);
    });
    sets = repSets(reps.map((r) => effort(r, L)));
  } else {
    // One long effort: its own kilometres. A single step over the whole session is no block.
    const effort = runs.slice().reverse().find((r) => ["interval", "active"].includes(kindOf(r.step)));
    const part = effort ? S.slice(bisect(S, effort.start + 1), bisect(S, (effort.end ?? n) + .001)) : S;
    if (effort && part.length > 1 && runs.length + ahead.length > 1) block = effort.step;
    reps = splits(block ? part : S, m.sport, L, block && part[0] !== S[0] ? part[0].dist : 0);
    const tail = reps[reps.length - 1];
    if (block && effort.end != null && tail?.open) { tail.open = false; tail.cut = true; }      // the block is over, its last kilometre stays short
    sets = reps.map(() => [...reps.keys()]);
  }
  // Every step of the plan with what came out of it, its last attempt if there were more. Without a plan: what was done.
  const nowSet = runs[runs.length - 1]?.set ?? 0;
  const steps = basis.map((step, i) => {
    const mine = plan.length ? runs.filter((y) => y.step.index === i && y.set === nowSet) : [runs[i]];
    const r = rep(S, mine.filter((y) => !y.replaced).pop() || { step, planned: mine[0]?.planned || step }, i, n, L, n);
    r.no = i + 1;
    return r;
  });
  const rounds = findRounds(steps.map((r, i) => ["warmup", "cooldown"].includes(kindOf(basis[i])) ? null : effort(r, L)));
  const last = runs[runs.length - 1]?.step.index, stepIndex = steps[last] ? last : null;      // the running step, or the last one
  const gaps = [];               // the receiver was away and an older app did not fill it in
  for (let i = 1; i < S.length; i++) if (S[i].active - S[i - 1].active > GAP_SECONDS) gaps.push([S[i - 1].active, S[i].active]);

  const z = app.data.stats.zones || {}, zoneKey = zoneOrder(m.sport, L.key).find((k) => z[k] && has(k)) || null;
  return { m, S, x, n, ended, state, quiet, plan, runs, cur, ahead, work, reps, sets, block, gaps, L, has, zones: z, zoneKey, steps, rounds, stepIndex, total: steps.length,
    intervals: work ? Math.max(count(work), new Set(reps.map((r) => r.no)).size) : 0 };
}

/** The samples of the active seconds `from`…`to`. */
const between = (S, from, to) => S.slice(bisect(S, from + 1), bisect(S, to + .001));
const metersOf = (S, r) => { const a = between(S, r.start, r.end); return a.length ? (a[a.length - 1].dist - a[0].dist) * 1000 : 0; };
/** Less than nine tenths of the plan. An extension given up early is no reason. */
function isCut(r, S) {
  if (r.end == null) return false;
  const { distance: d, duration: t } = r.step;
  if (isNum(d)) return metersOf(S, r) < Math.min(d, r.planned.distance ?? d) * .9;
  return !!t && r.end - r.start < Math.min(t, r.planned.duration ?? t) * .9 - 1;
}
const isDone = (r) => r.a.length > 0 && !r.open && !r.cut;
/** The one with this place among the steps still to come. */
const repAhead = (M, i) => kindOf(M.ahead[i]) !== M.work ? null
  : M.reps[M.reps.length - M.ahead.slice(i).filter((s) => kindOf(s) === M.work).length];

/** How far the workout is: seconds to go (null when it is over), share of the plan, number of the running step.
 *  Null without a workout, and before its first step. */
function progress(M) {
  const last = M.runs[M.runs.length - 1], secs = (s) => s.duration ?? (isNum(s.distance) ? s.distance / 1000 / (s.target?.speed || 10) * 3600 : 0);
  const sum = (list) => list.reduce((t, s) => t + secs(s), 0), whole = sum(M.plan);
  if (!last || !M.plan[last.step.index] || !whole) return null;
  const rest = (M.cur ? left(M).seconds : last.cut ? Math.max(0, secs(last.step) - (last.end - last.start)) : 0) + sum(M.plan.slice(last.step.index + 1));
  return { rest: M.cur ? rest : null, frac: Math.min(1, Math.max(0, 1 - rest / whole)), step: last.step.index + 1 };
}
const stepsDone = (M) => M.steps.filter(isDone).length;

/** The repeated block on screen: the running one, else the last one that began. At the end the longest. */
function shownRounds(M) {
  const begun = M.rounds.filter((R) => M.steps[R.first].a.length), time = (R) => M.steps.slice(R.first, R.end).reduce((t, r) => t + r.a.length, 0);
  if (M.stepIndex == null) return null;
  if (M.ended) return begun.reduce((a, R) => !a || time(R) > time(a) ? R : a, null);
  return M.rounds.find((R) => isIn(R, M.stepIndex)) || begun.filter((R) => R.first <= M.stepIndex).pop() || null;
}
/** Planned seconds of a step, as it was at first. */
const plannedSeconds = (r, L) => r.asked.dist != null ? r.asked.dist / 1000 / Math.max(1, L.key === "speed" ? goalAt(r.step, L) ?? 10 : 10) * 3600 : r.asked.len;
/** Colour of the zone a step asks for; grey without a target or without zones for it. */
const plannedColor = (M, r) => {
  const Z = M.L.key === M.zoneKey ? M.zones[M.zoneKey] : null;
  return Z && r.goal > 0 ? zoneColor(Z, zoneIndex(Z, r.goal)) : "var(--faint)";
};

/** The intervals shown on top of each other: those comparable with the running one, or the last one.
 *  At the end the set that took the longest. */
function comparable(M) {
  const on = M.reps.filter((r) => r.a.length > 1), time = (r) => M.sets[r.i].reduce((t, i) => t + M.reps[i].a.length, 0);
  const anchor = M.ended ? on.reduce((a, r) => !a || time(r) > time(a) ? r : a, null) : on[on.length - 1];
  return anchor ? M.sets[anchor.i].map((i) => M.reps[i]) : [];
}
/** The one before `r` that asked for the same and was done to the end. */
const previous = (M, r) => M.reps[M.sets[r.i].filter((i) => i < r.i && isDone(M.reps[i])).pop()];

/** One interval: what was planned, what came out, and the recovery behind it (two minutes at most, until `easyEnd`). */
function rep(S, r, i, n, L, easyEnd) {
  const step = r.step, out = { i, goal: goalAt(step, L, .5), len: step.duration || 0, dist: isNum(step.distance) ? step.distance : null, step, a: [], all: [], run: r };
  out.asked = { len: r.planned.duration || 0, dist: isNum(r.planned.distance) ? r.planned.distance : null };      // at first, without extensions
  if (r.start == null) return out;
  if (r.end != null) {      // left early, in an extension for example: what was really done
    if (r.end - r.start < out.len - 2) out.len = r.end - r.start;
    if (out.dist != null) { const run = metersOf(S, r); if (run < out.dist * .97) out.dist = run; }
  }
  const end = r.end ?? n, from = bisect(S, r.start + 1), to = bisect(S, end + 1);
  out.a = S.slice(from, to);
  out.all = S.slice(from, Math.max(to, bisect(S, Math.min(end + 120, easyEnd) + .001)));
  out.open = r.end == null;
  out.cut = !!r.cut;
  const skip = Math.min(20, (end - r.start) * .1);      // the belt and the legs need a moment
  out.main = mean(out.a.filter((s) => s.active > r.start + skip), L.key);
  out.hr = mean(out.a, "hr");
  out.endHr = out.a[out.a.length - 1]?.hr;
  const later = S[bisect(S, end + 60)];
  if (!out.open && easyEnd >= end + 60 && later && isNum(later.hr) && isNum(out.endHr)) out.rec = out.endHr - later.hr;
  return out;
}

/** Without intervals: kilometres (500 m rowing, 5 km riding), counted from `origin`. */
const PART = { run: 1, row: .5, ride: 5 };
function splits(S, sport, L, origin) {
  const size = PART[sport] || 1, out = [];
  for (let from = 0, i = 0; from < S.length; i++) {
    let to = from;
    while (to < S.length && S[to].dist < origin + (i + 1) * size) to++;
    const a = S.slice(from, to + 1), open = to >= S.length;
    out.push({ i, no: i + 1, label: `${i + 1}`, a, all: a, open, main: mean(a, L.key), hr: mean(a, "hr"), endHr: a[a.length - 1].hr, len: 0, dist: null, easy: 0 });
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
/** "at 4:27", "at 225 W" */
const goalText = (L, g) => isNum(g) ? `${T.at} ${L.f(g)}${L.unit.startsWith("/") ? "" : ` ${L.unit}`}` : "";
const lengthText = (r) => r.dist != null ? meters(r.dist) : clock(r.len);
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
  const started = reps.filter((r) => r.a.length), done = reps.filter(isDone);
  const finished = () => {
    if (!M.work) return tx.doneFree(fmt(x.dist, 2), M.has("hr") ? fmt(mean(M.S, "hr")) : "");
    if (new Set(done.map((r) => r.no)).size < M.intervals) return tx.doneSome(stepsDone(M), M.total);      // a repeat is no further one
    const offs = done.filter((r) => isNum(r.goal) && isNum(r.main)).map((r) => Math.abs(L.off(r.main, r.goal)));
    return tx.doneAll(offs.length ? fmt(Math.max(...offs), L.key === "speed" && L.du === "km/h" ? 1 : 0) : null, L.du);
  };
  if (M.state === "lost") return tx.lost(M.quiet < 90 ? `${Math.round(M.quiet)} s` : `${Math.round(M.quiet / 60)} min`);
  if (M.ended) return finished();
  if (M.state === "paused") return tx.paused(hrNow);
  const compare = (r, p, into) => {
    const before = p && p.a[Math.min(into, p.a.length - 1)]?.hr;
    if (hrNow == null) return "";
    return p && isNum(before) ? tx.cmp(hrNow - before, p.i === r.i - 1 ? tx.lastRep : tx.inRep(p.no)) : tx.hr(hrNow);
  };
  if (!cur) {
    if (M.runs.length && M.work) return finished();
    const a = M.work || M.block ? null : done[done.length - 1], b = done[done.length - 3];
    if (!a) return tx.going;
    const part = T.part[M.m.sport] || T.part.ride;
    const time = a.a[a.a.length - 1].active - a.a[0].active + 1;
    const cmp = b && isNum(a.hr) && isNum(b.hr) ? tx.cmp(Math.round(a.hr - b.hr), tx.part(part, b.i + 1)) : isNum(a.hr) ? tx.hr(fmt(a.hr)) : "";
    return `${tx.split(part, a.i + 1, clock(time))}${cmp}.`;
  }
  const s = cur.step, r = cur.rep, into = Math.round(n - cur.start), name = !r ? nameOf(s, M) : r.again ? tx.repeat(r.no) : T.step(r.no);
  const after = started[started.length - 1];
  if (!r && after && kindOf(s) !== "cooldown" && M.ahead.some((y) => kindOf(y) === M.work)) {     // recovery
    const fell = isNum(after.endHr) && hrNow != null ? after.endHr - hrNow : null;
    if (fell != null && into < 60) return tx.recovering(after.no, Math.max(0, fell));
    if (after.rec != null) return tx.recovered(after.no, Math.round(after.rec), previous(M, after)?.rec);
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
  const hr = compare(r, r && previous(M, r), into);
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
/** The zone of the value on screen; null where heart rate has its own card. */
const zoneNow = (M) => {
  const k = M.zoneKey, v = k === "power" ? mean(M.S.slice(-3), "power") : M.x[k];
  if (!k || (k === "hr" && M.L.key !== "hr") || M.state === "paused" || !isNum(v) || v <= .5) return null;
  const i = zoneIndex(M.zones[k], v);
  return { name: T.zone(M.zones[k][i].label), color: zoneColor(M.zones[k], i) };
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
function card(id, title, value, unit, meter, note, zone) {
  put(q(`#${id} h2`), esc(title) + (zone ? `<span class="chip" style="background:${zone.color};color:${darkInk(zone.color) ? "var(--bg)" : "#fff"}">${esc(zone.name)}</span>` : ""));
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
  if (M.ended) return card("v1", T.avg(L.name), L.f(all), L.unit, "", M.total ? `<b>${esc(T.steps(stepsDone(M)))}</b>` : "");
  const v = M.state === "paused" ? null : L.key === "power" ? mean(S.slice(-3), "power") : x[L.key];
  const goal = cur ? goalAt(cur.step, L, left(M).frac || 0) : null, ref = goal ?? (cur ? null : all), moving = isNum(v) && v > .5;
  const name = L.name, zone = zoneNow(M), Z = goal == null && M.zoneKey === L.key ? M.zones[L.key] : null;
  if (!ref) return card("v1", name, moving ? L.f(v) : "–", L.unit, "", isNum(all) ? pair(`${T.average} ${L.f(all)}`) : "", zone);
  const tol = .02, span = .12, side = 50 - tol / span * 50, pos = Math.max(0, Math.min(100, 50 + ((v || 0) / ref - 1) / span * 50));
  const o = moving ? L.off(v, ref) : 0;
  const how = !moving ? T.stopped : !o || Math.abs(v / ref - 1) <= .004 ? (goal == null ? "" : T.exact) : `${fmt(Math.abs(o), L.du === "km/h" ? 1 : 0)} ${L.du} ${L.word(o)}`;
  card("v1", name, moving ? L.f(v) : "–", L.unit,
    Z && moving ? zoneMeter(Z, v, L.key === "hr" ? Math.max(M.m.profile?.maxHr || 0, Z[5].to) + 4 : Z[5].to * 1.1) :
    `<span style="flex:${side}"></span><span style="flex:${100 - 2 * side};background:var(--faint)"></span><span style="flex:${side}"></span>${moving ? `<b style="left:${pos.toFixed(1)}%"></b>` : ""}`,
    pair(`${goal == null ? T.average : T.target} ${L.f(ref)}`, how), zone);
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
    const r = M.work || M.block ? null : reps[reps.length - 1], size = PART[M.m.sport] || 1, name = T.part[M.m.sport] || T.part.ride;
    if (!r) return card("v3", T.session, clock(M.n), "", "", "");
    const i = r.open ? r.i : r.i + 1, start = r.open ? r.a[0].active - 1 : M.n, frac = ((x.dist || 0) - i * size) / size;
    return card("v3", `${name} ${i + 1}`, clock(M.n - start), "", bar(frac), pair(T.toGo(meters(Math.round((1 - frac) * size * 100) * 10))));
  }
  const s = cur.step, r = cur.rep, rest = left(M), next = M.ahead[0];
  let note = `<b>${esc(T.last)}</b>`;
  if (next) {
    const len = isNum(next.distance) ? meters(next.distance) : next.duration ? clock(next.duration) : "";
    note = pair(`${T.next} ${nameOf(next, M)}`, `${len} ${goalText(L, goalAt(next, L))}`);
  }
  const open = rest.frac == null;
  card("v3", `${T.step(s.index + 1)}, ${r?.again ? T.again : nameOf(s, M)}`, open ? clock(rest.into) : rest.meters != null ? fmt(rest.meters) : clock(rest.seconds),
    open ? "" : rest.meters != null ? `m ${T.left}` : T.left, open ? "" : bar(rest.frac), note);
}

function numbers(M) {
  const { m, x, L } = M;
  const full = athlete(m.profile) || m.user || "", who = q("#who a"), plan = q("#plan");
  plan.textContent = [T.sport[m.sport], m.workout?.name].filter(Boolean).join(", ");
  const p = progress(M), part = (v, unit) => `<span class="n">${v}<small>${esc(unit)}</small></span>`;
  put(q("#progress"), !p ? "" : (p.rest == null ? "" : part(clock(p.rest), T.left)) + part(Math.floor(p.frac * 100), T.percent)      // 100 % only when nothing is left
    + (M.total ? part(p.step, T.ofSteps(M.total)) : ""));
  put(q("#time"), clock(M.n));
  put(q("#dist"), `${fmt(x.dist || 0, 2)}<small>km</small>`);
  q("#dash").className = M.state;
  q("#state span").textContent = T.state[M.state];
  // Time and distance never give way: the name shrinks to the first one, then the workout is cut off.
  who.textContent = full;
  if ([plan, q("#who")].some((el) => el.scrollWidth > el.clientWidth) && m.profile?.firstName) who.textContent = m.profile.firstName;
  document.title = `${full} · ${T.state[M.state]}`;
  const zone = M.state === "live" ? zoneNow(M) : null;       // the zone of the moment lights the panel, softly
  q("#dash").style.setProperty("--glow", zone ? zone.color : "transparent");
  fit(say(M));
  leadCard(M);
  heartCard(M);
  stepCard(M);

  const Z = M.zones[M.zoneKey], host = q("#zones"), sum = Z ? Z.reduce((a, z) => a + z.seconds, 0) : 0;
  q("#zname").textContent = Z ? T.zones[M.zoneKey] : "";
  put(host, sum ? Z.map((z, i) => {
    const w = z.seconds / sum * host.clientWidth, c = zoneColor(Z, i);
    return z.seconds ? `<span title="${esc(T.zone(z.label))}: ${clock(z.seconds)}" style="flex:${z.seconds} 1 0;background:${c};color:${darkInk(c) ? "var(--bg)" : "#fff"}">${w > 76 ? `${esc(z.label)}&ensp;${clock(z.seconds)}` : w > 30 ? esc(z.label) : ""}</span>` : "";
  }).join("") : "");
  const tot = [];
  if (isNum(x.kcal)) tot.push([fmt(x.kcal), "kcal"]);
  if (x.elev >= 1) tot.push([fmt(x.elev), T.climbed]);
  if ((M.cur || M.ended || M.work) && mean(M.S, L.key)) tot.push([L.f(mean(M.S, L.key)), T.tot(L.unit)]);
  if (M.has("hr") && L.key !== "hr") tot.push([fmt(mean(M.S, "hr")), T.tot(T.hrShort)]);
  put(q("#tots"), tot.map(([a, b]) => `<span class="tot dim"><span class="n">${esc(a)}</span> ${esc(b)}</span>`).join(""));
}

// ---------------------------------------------------------------- steps and rounds
const fade = (k, n) => k === n - 1 ? 1 : .32 + .3 * (k + 1) / n;

/** What the intervals have in common: "5 × 4:00 at 4:27", "2-4-6-4-2 min at 225 W". */
function setName(M, all) {
  const once = all.filter((r) => !r.again), set = once.length ? once : all;      // what the plan asked for: repeats and extensions leave it as it is
  const { L } = M, first = set[0], lengths = set.map((r) => lengthText(r.asked)), minutes = set.map((r) => r.asked.len / 60);
  let what = set.length === 1 ? `${T.interval} ${first.label}, ${lengths[0]}` : `${set.length} × ${lengths[0]}`;
  if (new Set(lengths).size > 1) {
    what = set.length <= 7 && first.asked.dist == null && minutes.every((x) => x >= 1 && Number.isInteger(x)) ? `${minutes.join("-")} min` : T.intervals(set.length);
  }
  return new Set(set.map((r) => L.f(r.goal))).size === 1 ? `${what} ${goalText(L, first.goal)}`.trim() : what;
}

/** With a workout: its rounds on top of each other and every step in a list. Without one: kilometres or splits. */
function side(M) {
  const { L, reps, work, block } = M, hr = M.has("hr"), box = q("#side"), what = hr ? T.hr : L.name;
  const css = getComputedStyle(box), s = parseFloat(css.fontSize), beside = css.gridTemplateColumns.split(" ").length > 1;      // upright: the list stands beside the curves
  /** How many rows fit, with the curves above them or not. */
  const fits = (curves, most) => Math.max(3, Math.min(most, Math.floor(((box.clientHeight - s * (beside ? 1.5 : 5)) * (curves && !beside ? .62 : 1) - s * 1.6) / (s * 2.05))));
  if (!work) {
    const rows = fits(true, 6), vis = comparable(M).filter((r) => r.a.length > 1 && !r.cut).slice(-rows), by = T.by(what, T.part[M.m.sport] || T.part.ride);
    q("#side h2").textContent = block ? `${isNum(block.distance) ? meters(block.distance) : clock(block.duration || 0)} ${goalText(L, goalAt(block, L, .5))}`.trim() : by;
    q("#side p").textContent = block ? by : "";
    box.classList.remove("plan");
    overlay(M, vis, by);
    return splitTable(M, vis, rows);
  }
  const R = shownRounds(M), set = comparable(M), alike = R || set.length < 2 ? [] : set.filter((r) => r.a.length > 1 && !r.cut).slice(-6), curves = !!R || !!alike.length;
  const now = M.stepIndex, inside = !!R && isIn(R, now);
  q("#side h2").textContent = R ? (M.ended || !inside ? T.rounds(R.count) : T.round(roundOf(R, now) + 1, R.count)) : curves ? setName(M, set) : T.planned;
  q("#side p").textContent = R ? what + (roundOf(R, now) === 0 ? "" : M.ended || !inside ? T.roundAll : T.roundNow) : curves ? what + (alike.length > 1 ? T.overlaid : "") : "";
  box.classList.toggle("plan", !curves);
  if (R) roundChart(M, R, q("#side h2").textContent); else if (curves) overlay(M, alike, what);
  stepTable(M, fits(curves, curves ? 7 : 12));
}

/** What was, what is on, what comes: three steps before the running one, the rest behind it. */
function stepTable(M, rows) {
  const { L, steps, cur } = M, from = Math.max(0, Math.min(steps.length - rows, (M.stepIndex ?? 0) - Math.min(3, Math.floor(rows / 2))));
  const goals = steps.some((r) => r.goal != null), two = M.has("hr") && L.key !== "hr", cell = (v) => `<td>${v}</td>`;
  const goal = (r) => {                  // "216", for a ramp "87–109"
    const a = goalAt(r.step, L, 0), b = goalAt(r.step, L, 1);
    return a == null ? "" : L.f(a) === L.f(b) ? L.f(a) : `${L.f(a)}–${L.f(b)}`;
  };
  put(q("#reps"), `<tr><th>${T.no}</th><th>${T.length}</th>${goals ? `<th>${T.target}</th>` : ""}<th>${T.actual}</th>${two ? `<th>${T.hrShort}</th>` : ""}</tr>`
    + steps.slice(from, from + rows).map((r) => {
      const on = cur?.step.index === r.i, begun = r.a.length > 0, rest = on ? left(M) : null;
      const length = rest?.frac != null ? T.stillLeft(rest.meters != null ? meters(rest.meters) : clock(rest.seconds)) : r.dist != null || r.len ? lengthText(r) : "";
      return `<tr class="${on ? "on" : !begun || r.cut ? "todo" : "other"}"><td>${r.no}<span class="zone" style="background:${plannedColor(M, r)};opacity:${begun || on ? 1 : .55}"></span></td>`
        + cell(length) + (goals ? cell(goal(r)) : "") + cell(begun ? L.f(r.main) : "") + (two ? cell(begun ? fmt(r.hr) : "") : "") + "</tr>";
    }).join(""));
}

/** The last kilometres or splits. */
function splitTable(M, vis, rows) {
  const { L, reps } = M, two = M.has("hr") && L.key !== "hr", cell = (v) => `<td>${v}</td>`;
  put(q("#reps"), !reps.length ? "" : `<tr><th>${T.part[M.m.sport] || T.part.ride}</th><th>${L.key === "speed" && L.du === "km/h" ? T.m.speed : L.name}</th>${two ? `<th>${T.hrShort} Ø</th><th>${T.end}</th>` : ""}</tr>`
    + reps.slice(-rows).map((r) => {
      const k = vis.indexOf(r);
      return `<tr class="${k < 0 ? "other" : ""}"><td><span class="key" style="opacity:${k < 0 ? 0 : fade(k, vis.length)}"></span>${r.label}</td>${cell(L.f(r.main))}`
        + (two ? cell(fmt(r.hr)) + cell(r.open && !M.ended ? `<small>${T.running}</small>` : fmt(r.endHr)) : "") + "</tr>";
    }).join(""));
}

const UNDER = `<defs><linearGradient id="under" x1="0" x2="0" y1="0" y2="1"><stop stop-color="#f4f2ed" stop-opacity=".16"/><stop offset="1" stop-color="#f4f2ed" stop-opacity=".01"/></linearGradient></defs>`;
const dot = (p) => `<circle cx="${p[0]}" cy="${p[1]}" r="5.5" fill="var(--ink)" stroke="var(--panel)" stroke-width="2"/>`;

/** The heart rate of whole rounds on top of each other. Every step is drawn at its place in the round, so an
 *  extended or shortened one moves nothing; the band below shows which step it is, in the colour of its zone. */
function roundChart(M, R, name) {
  const { L, steps, S } = M, hr = M.has("hr"), key = hr ? "hr" : L.key, svg = q("#over svg"), W = svg.clientWidth, H = svg.clientHeight, fs = fontSize();
  const pattern = steps.slice(R.first, R.first + R.size), starts = [];      // the first round stands for all
  let dur = 0;
  for (const r of pattern) { starts.push(dur); dur += plannedSeconds(r, L); }
  svg.setAttribute("aria-label", name);
  if (W < 40 || H < 40 || !dur) return put(svg, "");
  /** Stretches of [time in the round, value]; a hole or a skipped step begins a new one. */
  const curve = (k) => {
    const first = R.first + k * R.size, parts = [];
    let last = -Infinity;
    for (let i = first; i < Math.min(R.end, first + R.size); i++) {
      const r = steps[i], a = r.a, plan = plannedSeconds(r, L);
      if (!a.length) continue;
      const begin = a[0].active, share = r.asked.dist != null ? plan / Math.max(plan, a[a.length - 1].active - begin + 1) : 1;      // a distance step fills its place
      const at0 = bisect(S, begin);
      for (let j = 0; j < a.length; j = j < a.length - 1 ? Math.min(j + 3, a.length - 1) : j + 1) {
        const t = (a[j].active - begin) * share;
        if (t > plan) break;             // the extension has no place in the round
        const v = mean(S.slice(Math.max(0, at0 + j - 4), at0 + j + 5), key);      // whole beats would draw stairs
        if (!(v > 0)) continue;
        const at = starts[i - first] + t;
        if (at - last > GAP_SECONDS || !parts.length) parts.push([]);
        parts[parts.length - 1].push([at, v]);
        last = at;
      }
    }
    return parts;
  };
  const begun = [...Array(R.count).keys()].filter((k) => steps.slice(R.first + k * R.size, Math.min(R.end, R.first + (k + 1) * R.size)).some((r) => r.a.length));
  const curves = begun.slice(-6).map(curve).filter((c) => c.length), vals = curves.flat(2).map((p) => p[1]);
  if (!vals.length) return put(svg, "");
  let lo = Math.min(...vals), hi = Math.max(...vals);
  if (hr) { lo = Math.floor((lo - 2) / 10) * 10; hi = Math.ceil((hi + 2) / 10) * 10; } else { lo *= .95; hi *= 1.05; }
  const l = fs * 2.6, floor = H - fs * 2.5, X = (t) => l + Math.min(1, t / dur) * (W - l - 6), Y = (v) => fs * .5 + (hi - v) / (hi - lo) * (floor - fs * .7);
  let g = UNDER + (hr ? steps10(lo, hi, floor / (fs * 2)) : L.ticks.filter((v) => v > lo && v < hi)).map((v) =>
    `<line x1="${l}" x2="${W}" y1="${Y(v)}" y2="${Y(v)}" stroke="var(--line)"/><text x="0" y="${Y(v) + fs * .35}" font-size="${fs}">${hr ? fmt(v) : L.f(v)}</text>`).join("");
  let label = -Infinity;
  pattern.forEach((r, i) => {
    const a = X(starts[i]), b = X(starts[i] + plannedSeconds(r, L));
    g += `<rect x="${a + .5}" y="${floor + fs * .3}" width="${Math.max(1, b - a - 1)}" height="${fs * .6}" rx="2" fill="${plannedColor(M, r)}"/>`;
    if (i && b - a > fs * .6) g += `<line x1="${a}" x2="${a}" y1="0" y2="${floor}" stroke="var(--faint)" stroke-dasharray="3 4" opacity=".7"/>`;
    if (a - label < fs * 3 || (i && W - a < fs * 4.2)) return;
    g += `<text x="${a}" y="${H - 2}" text-anchor="${i ? "middle" : "start"}" font-size="${fs}">${clock(starts[i])}</text>`;
    label = i ? a : a + fs * 1.4;        // the first one stands beside its line
  });
  g += `<text x="${W}" y="${H - 2}" text-anchor="end" font-size="${fs}">${clock(dur)}</text>`;
  curves.forEach((parts, k) => {
    const last = k === curves.length - 1;
    for (const part of parts) {
      const p = part.map(([t, v]) => [X(t), Y(v)]);
      if (last) g += `<path d="M${p[0][0]} ${floor}${path(p).replace("M", "L")}L${p[p.length - 1][0]} ${floor}Z" fill="url(#under)"/>`;
      g += `<path d="${path(p)}" fill="none" stroke="var(--ink)" stroke-linejoin="round" stroke-linecap="round" stroke-width="${last ? 3.5 : 2}" opacity="${fade(k, curves.length)}"/>`;
    }
    if (last && M.cur && isIn(R, M.cur.step.index)) { const end = parts[parts.length - 1]; g += dot([X(end[end.length - 1][0]), Y(end[end.length - 1][1])]); }
  });
  put(svg, g);
}

/** Every curve starts with its interval. The effort is a solid line; the recovery behind it, if the plan
 *  has one, goes on thin from the dot. */
function overlay(M, vis, name) {
  const { L, ended } = M, hr = M.has("hr"), key = hr ? "hr" : L.key, val = hr ? (v) => fmt(v) : L.f, svg = q("#over svg"), W = svg.clientWidth, H = svg.clientHeight;
  const tails = vis.filter((r) => r.easy > 0).length * 2 > vis.length;       // a few tails would only take the room
  const vals = vis.flatMap((r) => (tails ? r.all : r.a).map((s) => s[key])).filter((v) => isNum(v) && v > 0);
  svg.setAttribute("aria-label", name);
  if (W < 40 || H < 40 || vals.length < 2) return put(svg, "");
  const fs = fontSize(), l = fs * 2.6, b = fs * 1.6;
  const same = M.work && vis.every((r) => r.dist == null && r.len && Math.abs(r.len - vis[0].len) <= 1) ? vis[0].len : 0;
  const dur = Math.max(30, ...vis.map((r) => { const a = tails ? r.all : r.a; return Math.max(a[a.length - 1].active - a[0].active, r.len + (tails ? r.easy : 0)); }));
  let lo = Math.min(...vals), hi = Math.max(...vals);
  if (hr) { lo = Math.floor((lo - 2) / 10) * 10; hi = Math.ceil((hi + 2) / 10) * 10; } else { lo *= .95; hi *= 1.05; }
  const X = (t) => l + Math.min(1, t / dur) * (W - l - 6), Y = (v) => fs * .5 + (hi - v) / (hi - lo) * (H - b - fs * .7), floor = H - b;
  const grid = hr ? steps10(lo, hi, (H - b) / (fs * 2)) : L.ticks.filter((v) => v > lo && v < hi);
  let g = UNDER;
  g += grid.map((v) => `<line x1="${l}" x2="${W}" y1="${Y(v)}" y2="${Y(v)}" stroke="var(--line)"/><text x="0" y="${Y(v) + fs * .35}" font-size="${fs}">${val(v)}</text>`).join("");
  const every = [10, 15, 30, 60, 120, 300, 600, 1200].find((s) => dur / s <= (W - l) / (fs * 3.8)) || 3600;
  for (let t = 0; t <= dur; t += every) {
    const last = X(t) > W - fs * 1.5;
    g += `<text x="${last ? W : X(t)}" y="${H - 2}" text-anchor="${!t ? "start" : last ? "end" : "middle"}" font-size="${fs}">${clock(t)}</text>`;
  }
  if (same && dur - same >= 5) {
    g += `<rect x="${X(same)}" y="0" width="${W - X(same)}" height="${floor}" fill="var(--ink)" opacity=".05"/><line x1="${X(same)}" x2="${X(same)}" y1="0" y2="${floor}" stroke="var(--faint)" stroke-width="1.5"/>`;
    if (W - X(same) > T.recovery.length * fs * .6) g += `<text x="${W - 6}" y="${fs * 1.1}" text-anchor="end" font-size="${fs}">${T.recovery}</text>`;
  }
  const points = (a, t0) => {        // means over a few seconds: whole beats would draw stairs
    const thin = Math.max(3, Math.floor(a.length / 120)), picks = [];
    for (let i = 0; i < a.length; i += thin) picks.push(i);
    if (picks[picks.length - 1] < a.length - 1) picks.push(a.length - 1);
    return picks.flatMap((i) => {
      const v = mean(a.slice(Math.max(0, i - 4), i + 5).filter((s) => s[key] > 0), key), t = a[i].active - t0;
      return v != null && t <= dur ? [[X(t), Y(v)]] : [];
    });
  };
  vis.forEach((r, k) => {
    const last = k === vis.length - 1, t0 = r.all[0].active, o = fade(k, vis.length), pts = points(r.a, t0), end = pts[pts.length - 1];
    if (!end) return;
    const line = (p, w, op) => `<path d="${path(p)}" fill="none" stroke="var(--ink)" stroke-linejoin="round" stroke-linecap="round" stroke-width="${w}" opacity="${op}"/>`;
    if (last) g += `<path d="M${pts[0][0]} ${floor}${path(pts).replace("M", "L")}L${end[0]} ${floor}Z" fill="url(#under)"/>`;
    g += line(pts, last ? 3.5 : 2, o);
    if (r.open && !ended) { if (last) g += dot(end); return; }
    if (!tails || r.all.length <= r.a.length + 3) return;
    const easy = points(r.all.slice(Math.max(0, r.a.length - 1)), t0);
    g += line([end, ...easy.slice(1)], last ? 2 : 1.5, o * .6) + `<circle cx="${end[0]}" cy="${end[1]}" r="3.5" fill="var(--panel)" stroke="var(--ink)" stroke-opacity="${o}" stroke-width="2"/>`;
    if (last && M.cur && r.all[r.all.length - 1] === M.x) g += dot(easy[easy.length - 1]);
  });
  put(svg, g);
}
/** Multiples of 10 (or 20) between lo and hi, few enough to read. */
function steps10(lo, hi, max) {
  const s = [10, 20, 50].find((k) => (hi - lo) / k <= max) || 100, out = [];
  for (let v = Math.ceil(lo / s) * s; v <= hi; v += s) out.push(v);
  return out;
}

// ---------------------------------------------------------------- body and technique
const VITALS = [["dfa", 2, ""], ["smo2", 0, "%"], ["power", 0, "W"], ["speed", 1, "km/h"], ["cadence", 0, ""], ["stride", 2, "m"],
  ["coreTemp", 1, "°C"], ["glucose", 0, "mg/dL"], ["incline", 1, "%"], ["roomTemp", 1, "°C"]];

const latest = (S, k) => S.slice(-10).map((s) => s[k]).filter(isNum).pop();
/** Where the oxygen in the muscle is heading: a line through the last 30 seconds. 0 falling, 1 steady, 2 rising. */
function trend(S) {
  const a = S.slice(-30).filter((s) => isNum(s.smo2)), mx = mean(a, "active"), my = mean(a, "smo2");
  const spread = a.reduce((t, s) => t + (s.active - mx) ** 2, 0);
  if (a.length < 15 || !spread) return null;
  const change = a.reduce((t, s) => t + (s.active - mx) * (s.smo2 - my), 0) / spread * 30;
  return change >= 3 ? 2 : change <= -3 ? 0 : 1;
}
/** The word beside a small value: DFA range, direction of the SmO₂, heat level. Limits and colours as in the app.
 *  As wide as the longest word it can say: the values beside it stay where they are. */
function vitalNote(k, S) {
  const word = (text, all, color) => `<em class="${color ? "chip" : ""}"${color ? ` style="background:${color};color:${darkInk(color) ? "var(--bg)" : "#fff"}"` : ""}>${all.map((y) => `<i>${esc(y)}</i>`).join("")}<b>${esc(text)}</b></em>`;
  if (k === "dfa") {
    const v = latest(S, k), i = v >= 1 ? 0 : v >= .75 ? 1 : v >= .5 ? 2 : 3;
    return isNum(v) ? word(T.dfa[i], T.dfa, `var(--z${[1, 2, 3, 5][i]})`) : "";
  }
  if (k === "smo2") {
    const i = trend(S), text = (j) => `${"↘→↗"[j]} ${T.trend[j]}`;
    return i == null ? "" : word(text(i), [0, 1, 2].map(text));
  }
  const hsi = k === "coreTemp" ? latest(S, "hsi") : null, i = hsi < 1 ? 0 : hsi < 3 ? 1 : hsi < 7 ? 2 : 3;
  return hsi >= 0 && isNum(hsi) ? word(T.heat(i + 1, fmt(hsi, 1)), [], `var(--z${[2, 3, 4, 5][i]})`) : "";
}

function vitals(M) {
  const sport = M.m.sport, { S, L, ended } = M;
  const list = VITALS.filter(([k]) => app.data.stats.metrics[k] && k !== L.key && !(k === "speed" && sport === "run" && M.has("stride"))
    && !(k === "stride" && sport !== "run")).slice(0, 8);
  put(q("#body"), list.map(([k, d, unit]) => {
    const f = k === "stride" ? .01 : 1, peak = k === "coreTemp";
    const name = k === "cadence" && sport === "row" ? T.strokes : T.m[k], u = k === "cadence" ? (sport === "ride" ? "rpm" : "spm") : unit;
    const v = ended ? (peak ? app.data.stats.metrics[k].max : mean(S, k)) : k === "smo2" ? mean(S.slice(-10), k) : latest(S, k);      // single readings of SmO₂ jump
    return `<div><span>${esc(name)}${!ended ? "" : peak ? " max" : " Ø"}</span><div class="n">${isNum(v) ? fmt(v * f, d) : "–"}<small>${u}</small></div>${ended ? "" : vitalNote(k, S)}</div>`;
  }).join(""));
  return list.length > 0;
}

// ---------------------------------------------------------------- the session as a landscape
const fontSize = () => Math.max(12.5, parseFloat(getComputedStyle(q("#dash")).fontSize));
const GHOST = { interval: 1, active: .8, warmup: .5, cooldown: .45, recovery: .4, rest: .2 };   // height of a step without a target
let geo = null, hover = null;

/** Zones without splinters: a change too short to see takes the colour beside it. Step by step, so that a
 *  short interval keeps its own. */
function calm(cols, runs) {
  let from = 0;
  for (const border of [...runs.slice(1).map((r) => r.start), Infinity]) {
    let to = from;
    while (to < cols.length && cols[to].t < border) to++;
    const shortest = Math.min(6, Math.floor((to - from) / 3));
    for (let i = from; i < to;) {
      let j = i;
      while (j < to && cols[j].z === cols[i].z) j++;
      const beside = i > from ? cols[i - 1].z : j < to ? cols[j].z : null;
      if (j - i < shortest && beside != null) for (let k = i; k < j; k++) cols[k].z = beside;
      i = j;
    }
    from = to;
  }
}

function landscape(M) {
  const host = q("#land"), svg = q("#land svg"), pad = getComputedStyle(host), W = svg.clientWidth, H = host.clientHeight - parseFloat(pad.paddingTop) - parseFloat(pad.paddingBottom);
  if (W < 60 || H < 60) return;
  svg.style.height = `${H}px`;
  const { S, L, n, cur, ahead, ended, runs } = M, fs = fontSize(), l = fs * 3.8, b = fs * 1.6, gap = fs * 1.1;

  // The time axis reaches to the end of the plan; a free session grows.
  const rest = cur ? left(M).seconds : 0, future = [];
  let t = n + rest;
  if (cur && rest > 0) future.push({ s: cur.step, a: n, e: t, from: left(M).frac });
  for (const s of ahead) { const d = s.duration || 300; future.push({ s, a: t, e: t + d, from: 0 }); t += d; }
  const total = ended ? Math.max(n, 60) : cur || ahead.length ? Math.max(t, n, 60) : Math.max(1200, Math.ceil(n * 1.12 / 300) * 300);

  const lanes = [1], kinds = ["main"], low = H < fs * 13;
  if (M.has("hr") && L.key !== "hr") { lanes.push(low ? .5 : .44); kinds.push("hr"); }
  if (M.has("smo2") && !low) { lanes.push(.34); kinds.push("smo2"); }
  const sum = lanes.reduce((a, c) => a + c), room = H - b - gap * (lanes.length - 1), tops = [];
  let y = 0;
  for (const k of lanes) { const h = room * k / sum; tops.push([y, h]); y += h + gap; }

  // Columns of two pixels: averages, coloured by the zone they fall into.
  const X = (s) => l + s / total * (W - l - 2), cols = [], per = total / ((W - l) / 2), Z = M.zones[M.zoneKey], hole = Math.max(GAP_SECONDS, per * 2.5);
  for (let i = 0; i < S.length;) {
    const c = Math.floor((S[i].active - 1) / per); let j = i;
    while (j < S.length && Math.floor((S[j].active - 1) / per) === c) j++;
    const a = S.slice(i, j), v = M.zoneKey ? mean(S.slice(Math.max(0, i - 8), j + 8), M.zoneKey) : null;   // calmer: no flicker at a bound
    cols.push({ t: c * per, v: mean(a, L.key) || 0, z: v ? zoneIndex(Z, v) : -1, hr: mean(a, "hr"), smo2: mean(S.slice(Math.max(0, i - 5), j + 5), "smo2") });      // ten seconds, as the value below
    i = j;
  }
  calm(cols, runs);
  // With a plan the height starts below the easiest target (a third of the hardest one's height, a fifth of
  // its own value at least), so that efforts stand out from what lies between them. A single second far
  // above the plan must not flatten the rest.
  const goals = [...runs.map((r) => r.step), ...ahead].flatMap((s) => [goalAt(s, L, 0), goalAt(s, L, 1)]).filter(isNum);
  const least = Math.min(...goals), most = Math.max(...goals), floor = goals.length ? Math.max(0, Math.min((least - .35 * most) / .65, least * .8)) : 0;
  const peak = Math.max(1, ...goals, Math.min(Math.max(0, ...cols.map((c) => c.v)), goals.length ? most * 1.25 : Infinity));
  const [y0, h0] = tops[0], base = y0 + h0, scale = Math.max(h0 * .5, h0 - fs * 1.7) / (peak - floor);      // room for the names
  const Y = (v) => base - Math.max(0, Math.min(h0, (v - floor) * scale));
  const color = (z) => z < 0 ? "var(--dim)" : zoneColor(Z, z);
  let g = `<defs>${[-1, 0, 1, 2, 3, 4, 5, 6].filter((z) => z < 0 || Z).map((z) => `<linearGradient id="g${z}" gradientUnits="userSpaceOnUse" x1="0" x2="0" y1="${y0}" y2="${base}"><stop style="stop-color:${color(z)}"/><stop offset="1" style="stop-color:${color(z)}" stop-opacity=".38"/></linearGradient>`).join("")}`
    + `<pattern id="hatch" width="9" height="9" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="2.5" height="9" fill="var(--line)"/></pattern></defs>`;

  // the running step stands out over all lanes
  if (cur && left(M).frac != null) g += `<rect x="${X(cur.start)}" y="0" width="${Math.max(0, X(n + rest) - X(cur.start))}" height="${H - b}" rx="4" fill="var(--ink)" opacity=".06"/>`;
  let lastY = -99;
  for (const v of L.ticks) {
    if (v > peak + (peak - floor) * .04 || v < floor + (peak - floor) * .15 || Y(v) - lastY < fs * 1.5) continue;
    lastY = Y(v);
    g += `<line x1="${l}" x2="${W}" y1="${lastY}" y2="${lastY}" stroke="var(--line)"/><text x="0" y="${lastY + fs * .35}" font-size="${fs}">${L.f(v)}</text>`;
  }
  // still to come
  const isWork = (s) => kindOf(s) === M.work, h = (s, frac) => goalAt(s, L, frac) ?? floor + (GHOST[kindOf(s)] || .5) * (peak - floor);
  for (const f of future) {
    const a = X(f.a), e = Math.max(a, X(f.e) - 2);
    g += `<path d="M${a} ${base}L${a} ${Y(h(f.s, f.from))}L${e} ${Y(h(f.s, 1))}L${e} ${base}Z" fill="var(--ink)" opacity="${isWork(f.s) ? .2 : .1}"/>`;
  }
  // done: up to the first column of the next colour, never across a hole
  const isHole = (j) => cols[j].t - cols[j - 1].t > hole;
  for (let i = 0; i < cols.length;) {
    let j = i + 1;
    while (j < cols.length && cols[j].z === cols[i].z && !isHole(j)) j++;
    const run = cols.slice(i, j < cols.length && !isHole(j) ? j + 1 : j).map((c) => [X(c.t), Y(c.v)]);
    if (j >= cols.length) run.push([X(n), run[run.length - 1][1]]);
    g += `<path d="M${run[0][0].toFixed(1)} ${base}${path(run).replace("M", "L")}L${run[run.length - 1][0].toFixed(1)} ${base}Z" fill="url(#g${cols[i].z})"/>`;
    i = j;
  }
  // what was broken off steps back: it does not count
  for (const r of runs) if (r.cut && isWork(r.step)) g += `<rect x="${X(r.start)}" y="0" width="${X(r.end) - X(r.start)}" height="${base}" fill="var(--panel)" opacity=".62"/>`;
  // no samples, no landscape: stripes instead of a made-up line
  for (const [from, to] of M.gaps) {
    const a = X(from), w = X(to) - a, tw = T.noData.length * fs * .55 + fs;
    if (w < 3) continue;
    g += `<rect x="${a}" y="${base - h0 * .45}" width="${w}" height="${h0 * .45}" fill="url(#hatch)"/>`;
    if (w > tw) g += `<rect x="${a + w / 2 - tw / 2}" y="${base - h0 * .2 - fs * .75}" width="${tw}" height="${fs * 1.5}" rx="4" fill="var(--panel)"/><text x="${a + w / 2}" y="${base - h0 * .2 + fs * .35}" text-anchor="middle" font-size="${fs}">${T.noData}</text>`;
  }
  // targets over what is done, names over everything
  const crest = (a, e) => Math.max(0, ...cols.filter((c) => c.t >= a && c.t < e).map((c) => c.v));
  let edge = -Infinity;                  // where the last name ends
  const label = (s, a, e, rep) => {
    const txt = rep ? rep.label : ["recovery", "rest"].includes(kindOf(s)) ? "" : nameOf(s, M), mid = (X(a) + X(e)) / 2;
    // A number may stick out over a narrow bar, as long as it touches no other one.
    const w = txt.length * fs * (rep ? .7 : .55);
    if (!txt || X(e) - X(a) < w * (rep ? .35 : 1) || mid - w / 2 < edge + 2) return "";
    edge = mid + w / 2;
    const free = goalAt(s, L) == null && a < n;          // no target: above what was really done
    const yy = Y(Math.min(peak, free ? crest(a, e) : Math.max(h(s, 0), h(s, 1)))) - fs * .45;
    return `<text x="${mid}" y="${yy}" text-anchor="middle" font-size="${fs * (rep ? 1.2 : 1)}" ${rep ? `style="fill:var(--${rep.cut ? "dim" : "ink"});font-weight:700"` : ""}>${esc(txt)}</text>`;
  };
  /** What came out, inside a finished interval that is wide enough. */
  const result = (r, end) => {
    const txt = r.rep && r.end != null && !r.cut && r.rep.main > 0 ? L.f(r.rep.main) : "", top = txt ? Y(r.rep.main) : 0;
    if (!txt || X(end) - X(r.start) < txt.length * fs * .62 + 6 || base - top < fs * 1.8) return "";
    const mid = cols.filter((c) => c.t < (r.start + end) / 2).pop(), ink = mid && mid.z >= 0 && darkInk(color(mid.z)) ? "var(--bg)" : "#fff";
    return `<text x="${(X(r.start) + X(end)) / 2}" y="${top + fs * 1.35}" text-anchor="middle" font-size="${fs * 1.15}" style="fill:${ink};font-family:var(--num);font-weight:700">${txt}</text>`;
  };
  for (const r of runs) {
    const end = r.end ?? n, full = r === cur ? n + rest : end, strong = r.rep || r.step === M.block;
    if (goalAt(r.step, L) != null) g += `<line x1="${X(r.start)}" x2="${X(end)}" y1="${Y(goalAt(r.step, L, 0))}" y2="${Y(goalAt(r.step, L, r === cur ? left(M).frac || 0 : 1))}" stroke="var(--ink)" stroke-width="${strong ? 2 : 1.5}" stroke-dasharray="6 4" opacity="${strong ? 1 : .55}"/>`;
    g += result(r, end) + (r.replaced ? "" : label(r.step, r.start, full, r.rep));
  }
  future.slice(future.length - ahead.length).forEach((f, i) => { g += label(f.s, f.a, f.e, repAhead(M, i)); });
  g += `<line x1="${l}" x2="${W}" y1="${base}" y2="${base}" stroke="var(--faint)"/>`;

  // heart rate and SmO₂: the same time axis, a scale of their own
  const lane = (i, key, lo, hi, ref, short, text, d) => {
    const [yy, hh] = tops[i], V = (v) => yy + (hi - Math.max(lo, Math.min(hi, v))) / (hi - lo) * hh;
    let o = `<line x1="${l}" x2="${W}" y1="${yy + hh}" y2="${yy + hh}" stroke="var(--line)"/>`;
    // The name stands at the reference line behind the cursor; without room there it moves into the left margin, above the number.
    const hasRoom = !ended && W - X(n) > text.length * fs * .52, at = ref == null ? yy + hh / 2 : V(ref);
    if (ref == null) o += `<text x="0" y="${at + fs * .35}" font-size="${fs}">${esc(short)}</text>`;
    else {
      o += `<line x1="${l}" x2="${W}" y1="${at}" y2="${at}" stroke="var(--dim)" stroke-width="1.5" stroke-dasharray="6 4" opacity=".7"/>`
        + `<text x="0" y="${at + fs * (hasRoom ? .35 : .9)}" font-size="${fs}">${fmt(ref, d)}</text>`
        + (hasRoom ? `<text x="${W}" y="${at - fs * .4}" text-anchor="end" font-size="${fs}">${esc(text)}</text>` : `<text x="0" y="${at - fs * .15}" font-size="${fs}">${esc(short)}</text>`);
    }
    let d0 = "", prev = null, last = null;
    for (const c of cols) {                  // a gap in the data is a gap in the line
      if (!c[key]) continue;
      last = [X(c.t), V(c[key])];
      d0 += `${prev != null && c.t - prev <= hole ? "L" : "M"}${last[0].toFixed(1)} ${last[1].toFixed(1)}`;
      prev = c.t;
    }
    if (last) o += `<path d="${d0}" fill="none" stroke="var(--ink)" stroke-width="2" stroke-linejoin="round"/>` + (ended ? "" : `<circle cx="${last[0]}" cy="${last[1]}" r="5" fill="var(--ink)" stroke="var(--panel)" stroke-width="2"/>`);
    return o;
  };
  kinds.forEach((kind, i) => {
    if (kind === "hr") {
      const v = app.data.stats.metrics.hr, lthr = M.m.profile?.zones?.hr?.[M.m.sport]?.lthr ?? null;
      g += lane(i, "hr", Math.min(90, v.min), Math.max(v.max, lthr || 0, 120) + 4, lthr, T.hrShort, lthr ? `${T.hr}, ${DE ? T.threshold : T.threshold.toLowerCase()} ${fmt(lthr)}` : T.hr, 0);
    }
    if (kind === "smo2") {               // twenty points at least, so that a calm muscle draws a calm line
      const v = cols.map((c) => c.smo2).filter(isNum), lo = v.length ? Math.min(...v) : 50, hi = v.length ? Math.max(...v) : 70, half = Math.max(10, (hi - lo) / 2 + 1);
      g += lane(i, "smo2", (lo + hi) / 2 - half, (lo + hi) / 2 + half, null, T.m.smo2, "", 0);
    }
  });

  const every = ([1, 2, 5, 10, 15, 20, 30, 60].find((m) => m * 60 / total * (W - l) > fs * 5) || 120) * 60;
  for (let s = 0; s <= total - every * .3; s += every) g += `<text x="${X(s)}" y="${H - fs * .2}" font-size="${fs}" ${s ? 'text-anchor="middle"' : ""}>${s ? s / 60 : `0 ${T.minutes}`}</text>`;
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
  lines.push(`<b>${clock(t)}</b> ${r ? esc(`${T.step(r.step.index + 1)}, ${nameOf(r.step, M)}`) : ""}`);
  if (isNum(s[M.L.key])) lines.push(`${M.L.name} ${M.L.f(s[M.L.key])} ${M.L.unit}${zone(M.L.key)}`);
  if (isNum(s.hr) && M.L.key !== "hr") lines.push(`${T.hr} ${fmt(s.hr)}${zone("hr")}`);
  if (isNum(s.smo2)) lines.push(`${T.m.smo2} ${fmt(s.smo2)} %`);
  if (isNum(s.dfa)) lines.push(`DFA α1 ${fmt(s.dfa, 2)}`);
  put(el, lines.join("<br>"));
  el.style.display = "block"; el.style.top = "8px"; el.style.left = `${Math.min(px + 12, W - el.offsetWidth - 4)}px`;
}
q("#land").addEventListener("pointermove", (e) => { hover = e.clientX - q("#land svg").getBoundingClientRect().left; tip(hover); });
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
  q("#low").hidden = !vitals(M) && !q("#zones").innerHTML && !q("#tots").innerHTML;      // before the two charts: whether it is there decides how much room they get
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
