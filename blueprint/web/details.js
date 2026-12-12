/* The details page: statistics and the request log, for whoever builds or
   debugs a receiver. The dashboard is dash.js; live.js loads the data.

   "/requests" lists every request, "/u/<pairingId>/details" one user's
   statistics and requests. */
"use strict";

// Sample keys shown as statistics rows (protocol v1 units).
const METRICS = [
  { key: "hr", label: "Heart rate", unit: "bpm", d: 0 },
  { key: "speed", label: "Speed", unit: "km/h", d: 1 },
  { key: "power", label: "Power", unit: "W", d: 0 },
  { key: "cadence", label: "Cadence", unit: "spm", d: 0 },
  { key: "stride", label: "Stride length", unit: "cm", d: 0 },
  { key: "incline", label: "Incline", unit: "%", d: 1 },
  { key: "dfa", label: "DFA α1", unit: "", d: 2 },
  { key: "dfaArtifacts", label: "DFA artifacts", unit: "%", d: 1 },
  { key: "rmssd", label: "RMSSD", unit: "ms", d: 1 },
  { key: "sdnn", label: "SDNN", unit: "ms", d: 1 },
  { key: "smo2", label: "SmO₂", unit: "%", d: 1 },
  { key: "o2hb", label: "O₂Hb", unit: "µM", d: 2 },
  { key: "hhb", label: "HHb", unit: "µM", d: 2 },
  { key: "coreTemp", label: "Core temperature", unit: "°C", d: 2 },
  { key: "skinTemp", label: "Skin temperature", unit: "°C", d: 2 },
  { key: "hsi", label: "Heat strain index", unit: "", d: 1 },
  { key: "roomTemp", label: "Room temperature", unit: "°C", d: 1 },
  { key: "humidity", label: "Humidity", unit: "%", d: 0 },
  { key: "glucose", label: "Glucose", unit: "mg/dL", d: 0 },
];
const CADENCE_UNIT = { run: "spm", ride: "rpm", row: "spm" };
let renderQueued = false;
let scrolled = false;   // initial jump to the #anchor done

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

// ---------- rendering ----------

function scheduleRender() {
  if (renderQueued) return;
  renderQueued = true;
  requestAnimationFrame(() => {
    renderQueued = false;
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
  renderStats(m);
  if (!scrolled && location.hash) {   // the anchor target was hidden when the page loaded
    scrolled = true;
    document.querySelector(location.hash)?.scrollIntoView();
  }
}

function renderUserHeader() {
  if (!SCOPE) return;
  const u = app.pairing.pairings.find((x) => x.id === SCOPE);
  $("live-title").textContent = u ? u.name : "Session";
  document.title = u ? `${u.name} · details` : "cellTrainer Live";
  $("pairing").innerHTML = u
    ? `${esc(u.deviceName || "")} · paired since ${esc(day(u.pairedAt))} · <a href="/u/${SCOPE}">dashboard</a>`
    : `<span class="warn-text">This app is not paired (any more).</span> <a href="/">All users</a>`;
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
setInterval(() => { if (meta()) { renderStatus(meta()); renderPicker(); } }, 1000);
$("live").hidden = !SCOPE;
for (const el of document.querySelectorAll("[data-mode]")) el.hidden = !SCOPE;
if (SCOPE) $("dashboard-link").href = `/u/${SCOPE}`;
Object.assign(app.on, {
  pairing: renderUserHeader,
  sessions: renderPicker,
  data: scheduleRender,
  feed: renderFeed,
  request: (rec) => renderFeedRow(rec, true),
  connection(ok) {
    $("conn").textContent = ok ? "receiving updates" : "reconnecting…";
    $("conn").className = `conn ${ok ? "ok" : "bad"}`;
  },
});
connect();
