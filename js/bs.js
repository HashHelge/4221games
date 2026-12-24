// Schiffe versenken: gegen Bot oder online zu zweit
import { supabaseConfigured, toast, escapeHtml } from "./common.js";
import { N, FLEET, shipCells, canPlace, randomFleet, isComplete, fleetStatus, allSunk, isHit, waterAroundSunk, botShot } from "./bslogic.js";
import { ME, createDuel, joinDuel, loadDuel, listOpen, saveDuel, deleteDuel, watchDuel, mySide, myName } from "./duel.js";
import { payout } from "./rewards.js";

const $ = (s) => document.querySelector(s);
const online = supabaseConfigured();
const MIN_SHOTS = 10;
const LETTERS = "ABCDEFGHIJ";

let mode = null;            // "bot" | "online"
let level = "normal";
let G = null;               // Spielzustand (siehe newState)
let me = 1;
let row = null, unwatch = null;
let botRef = null, botBusy = false;
let draft = [], sel = 0, horiz = true, hover = null;
let lastShot = null, animatedShot = null;

const newState = () => ({ phase: "setup", ships: { 1: [], 2: [] }, ready: { 1: false, 2: false }, shots: { 1: [], 2: [] }, turn: 1, resign: 0 });
const opp = () => 3 - me;

/* ═════════════ Menü ═════════════ */
function seg(el, items, get, set) {
  el.innerHTML = items.map(([v, l]) => `<button class="${get() === v ? "on" : ""}" data-v="${v}">${l}</button>`).join("");
  el.querySelectorAll("button").forEach((b) => (b.onclick = () => { set(b.dataset.v); seg(el, items, get, set); }));
}
seg($("#botLevel"), [["easy", "Leicht"], ["normal", "Normal"]], () => level, (v) => (level = v));

function show(id) {
  $("#menu").classList.toggle("hidden", id !== "menu");
  $("#play").classList.toggle("hidden", id !== "play");
  window.scrollTo({ top: 0 });
}

async function refreshOpen() {
  if (!online || mode) return;
  const list = (await listOpen("bs")).filter((r) => r.p1 !== ME);
  $("#openList").innerHTML = list.length
    ? list.map((r) => `<div class="open-row"><span class="lb-name">${escapeHtml(r.p1_name || "?")}</span><small>wartet</small><button class="btn primary" data-join="${r.id}">Mitspielen</button></div>`).join("")
    : `<span class="lb-empty">Gerade wartet niemand. Erstell selbst ein Spiel!</span>`;
  $("#openList").querySelectorAll("[data-join]").forEach((b) => (b.onclick = () => openOnline(b.dataset.join)));
}

function resetDraft() { draft = FLEET.map(() => null); sel = 0; horiz = true; hover = null; }

/* ═════════════ Bot ═════════════ */
function startBot() {
  stopOnline();
  mode = "bot"; me = 1; G = newState();
  G.ships[2] = randomFleet(); G.ready[2] = true;
  botRef = "bot-" + ME + "-" + Date.now();
  lastShot = null; resetDraft();
  show("play"); render();
}

function botTurn() {
  if (mode !== "bot" || G.phase !== "play" || G.turn !== 2 || result() || botBusy) return;
  botBusy = true; render();
  const ref = botRef;
  setTimeout(() => {
    botBusy = false;
    if (ref !== botRef || mode !== "bot") return;
    const shots = G.shots[2];
    const status = fleetStatus(G.ships[1], shots);
    const view = shots.map((i) => { const s = status.find((x) => x.cells.includes(i)); return { i, hit: Boolean(s), sunkCells: s && s.sunk ? s.cells : null }; });
    fire(2, botShot(view, level));
  }, 650 + Math.random() * 500);
}

/* ═════════════ Online ═════════════ */
function stopOnline() { if (unwatch) unwatch(); unwatch = null; row = null; }

async function createOnline() {
  const r = await createDuel("bs", newState());
  if (r) openOnline(r.id);
}

async function openOnline(id) {
  const r = await joinDuel(id);
  if (!r) return toast("Spiel " + id + " gibt es nicht");
  stopOnline();
  mode = "online"; lastShot = null; resetDraft();
  try { history.replaceState(null, "", "?game=" + id); } catch { /* egal */ }
  applyRow(r);
  unwatch = watchDuel(id, applyRow);
  show("play");
}

function applyRow(r) {
  if (row && r.version < row.version) return;
  const prevTotal = G ? G.shots[1].length + G.shots[2].length : 0;
  row = r;
  G = { ...newState(), ...(r.state || {}) };
  me = mySide(r) || 1;
  const total = G.shots[1].length + G.shots[2].length;
  if (total > prevTotal) lastShot = lastShotOf();
  render();
}
function lastShotOf() { return G.lastShot ? { ...G.lastShot } : null; }

/* ═════════════ Spielzüge ═════════════ */
function result() {
  if (!G) return null;
  if (G.resign) return { winner: 3 - G.resign, reason: "Aufgabe" };
  if (G.phase !== "play") return null;
  for (const p of [1, 2]) if (G.ships[3 - p].length && allSunk(G.ships[3 - p], G.shots[p])) return { winner: p, reason: "Alle Schiffe versenkt" };
  return null;
}

async function fire(p, i) {
  const target = G.ships[3 - p];
  if (G.shots[p].includes(i)) return;
  const hit = isHit(target, i);
  const next = { ...G, shots: { ...G.shots, [p]: [...G.shots[p], i] }, turn: hit ? p : 3 - p, lastShot: { p, i, n: G.shots[1].length + G.shots[2].length + 1 } };
  if (mode === "bot") {
    G = next; lastShot = G.lastShot;
    render();
    if (G.turn === 2) botTurn();
    return;
  }
  const done = allSunk(target, next.shots[p]);
  const saved = await saveDuel(row, next, done ? { finished: true } : {});
  if (saved) applyRow(saved); else toast("Schuss nicht gespeichert – lädt neu");
}

function shoot(i) {
  if (G.phase !== "play" || G.turn !== me || result() || botBusy) return;
  if (mode === "online" && !row?.p2) return;
  const water = waterAroundSunk(G.ships[opp()], G.shots[me]);
  if (G.shots[me].includes(i) || water.has(i)) return;
  fire(me, i);
}

async function ready() {
  if (!isComplete(draft)) return toast("Erst alle Schiffe setzen");
  const ships = draft.map((s) => ({ len: s.len, cells: s.cells }));
  if (mode === "bot") {
    G.ships[1] = ships; G.ready[1] = true; G.phase = "play"; G.turn = 1;
    render(); return;
  }
  for (let attempt = 0; attempt < 4; attempt++) {
    const cur = await loadDuel(row.id);
    const st = { ...newState(), ...(cur.state || {}) };
    st.ships = { ...st.ships, [me]: ships };
    st.ready = { ...st.ready, [me]: true };
    if (st.ready[1] && st.ready[2]) { st.phase = "play"; st.turn = 1; }
    const saved = await saveDuel(cur, st);
    if (saved) { applyRow(saved); return; }
  }
  toast("Konnte nicht speichern – bitte nochmal");
}

async function resign() {
  if (result()) return;
  if (mode === "bot") { G.resign = me; botRef = null; render(); return; }
  if (!row?.p2 || !mySide(row)) return;
  const btn = $("#btnResign");
  if (btn.dataset.armed !== "1") { btn.dataset.armed = "1"; btn.textContent = "Wirklich aufgeben?"; setTimeout(() => { btn.dataset.armed = ""; btn.textContent = "Aufgeben"; }, 3000); return; }
  btn.dataset.armed = ""; btn.textContent = "Aufgeben";
  const saved = await saveDuel(row, { ...G, resign: me }, { finished: true });
  if (saved) applyRow(saved);
}

async function again() {
  if (mode === "bot") return startBot();
  if (!row || !mySide(row)) return;
  if (G.rematch) return openOnline(G.rematch);
  const r = await createDuel("bs", newState(), { p1: row.p2, p1_name: row.p2_name, p2: row.p1, p2_name: row.p1_name, name: row.p1_name });
  if (!r) return;
  await saveDuel(row, { ...G, rematch: r.id });
  openOnline(r.id);
}

function leave() {
  if (mode === "online" && row && !row.p2 && row.p1 === ME) deleteDuel(row.id);
  stopOnline(); mode = null; botRef = null; G = null;
  try { history.replaceState(null, "", location.pathname); } catch { /* egal */ }
  show("menu"); refreshOpen();
}

function maybeReward() {
  const res = result();
  if (!res || G.shots[me].length < MIN_SHOTS) return;
  if (mode === "bot") return payout("bs", botRef, [{ pid: ME, result: res.winner === me ? "win" : "lose" }]);
  if (!(row?.p2 && mySide(row))) return;
  payout("bs", row.id, [
    { pid: row.p1, name: row.p1_name, result: res.winner === 1 ? "win" : "lose" },
    { pid: row.p2, name: row.p2_name, result: res.winner === 2 ? "win" : "lose" }
  ]);
}

/* ═════════════ Aufstellen ═════════════ */
function placeAt(i) {
  const at = draft.findIndex((s) => s && s.cells.includes(i));
  if (at >= 0) { draft[at] = null; sel = at; render(); return; }
  if (draft[sel]) { const free = draft.findIndex((s) => !s); if (free < 0) return; sel = free; }
  const cells = shipCells(i, FLEET[sel].len, horiz);
  if (!canPlace(draft, cells, sel)) return toast("Da passt das Schiff nicht hin (Schiffe dürfen sich nicht berühren)");
  draft[sel] = { len: FLEET[sel].len, cells };
  const free = draft.findIndex((s) => !s);
  if (free >= 0) sel = free;
  hover = null;
  render();
}

function paintPreview() {
  const grid = $("#myGrid"); if (!grid) return;
  const prev = hover !== null && !draft[sel] ? shipCells(hover, FLEET[sel].len, horiz) : null;
  const ok = prev && canPlace(draft, prev, sel);
  const set = new Set(prev || []);
  grid.querySelectorAll("[data-i]").forEach((b) => {
    const on = set.has(+b.dataset.i);
    b.classList.toggle("prev", on);
    b.classList.toggle("bad", on && !ok);
  });
}

/* ═════════════ Darstellung ═════════════ */
function gridHtml(id, cellFn, small) {
  let h = `<div class="bs-grid${small ? " small" : ""}" id="${id}"><span></span>`;
  for (let c = 0; c < N; c++) h += `<span class="bs-lab">${LETTERS[c]}</span>`;
  for (let r = 0; r < N; r++) {
    h += `<span class="bs-lab">${r + 1}</span>`;
    for (let c = 0; c < N; c++) { const i = r * N + c; const { cls, click } = cellFn(i); h += `<button class="bs-cell ${cls}" data-i="${i}" ${click ? "" : "tabindex=\"-1\""} aria-label="${LETTERS[c]}${r + 1}"></button>`; }
  }
  return h + `</div>`;
}

function fleetHtml(ships, shots) {
  const st = ships.length ? fleetStatus(ships, shots) : FLEET.map((f) => ({ len: f.len, hits: 0, sunk: false }));
  return `<div class="bs-fleet">${st.map((s, k) => `<div class="${s.sunk ? "sunk" : ""}"><span class="pips">${Array.from({ length: s.len }, (_, j) => `<i class="${j < s.hits ? "h" : ""}"></i>`).join("")}</span>${FLEET[k].name}</div>`).join("")}</div>`;
}

function render() {
  if (!G) return;
  const area = $("#area");
  const res = result();
  const myTurn = G.phase === "play" && G.turn === me && !res && !botBusy && (mode === "bot" || row?.p2);

  if (G.phase === "setup" && !G.ready[me] && (mode === "bot" || mySide(row))) {
    // Aufstellen
    const html = `
      <div class="bs-setup panel">
        <span class="label">Deine Flotte aufstellen</span>
        <div class="bs-ships">${FLEET.map((f, k) => `<button class="${k === sel ? "on" : ""} ${draft[k] ? "done" : ""}" data-ship="${k}"><span class="pips">${"<i></i>".repeat(f.len)}</span>${f.name}${draft[k] ? " ✓" : ""}</button>`).join("")}</div>
        <div class="row">
          <button class="btn" id="bsRotate">Drehen (${horiz ? "waagerecht" : "senkrecht"})</button>
          <button class="btn" id="bsRandom">Zufällig</button>
          <button class="btn ghost" id="bsClear">Leeren</button>
          <button class="btn primary" id="bsReady" ${isComplete(draft) ? "" : "disabled"} style="margin-left:auto">Bereit</button>
        </div>
        <span class="ctl-hint">Schiff wählen, dann aufs Meer klicken. Gesetztes Schiff anklicken, um es zu versetzen. Taste R dreht.</span>
      </div>
      <div class="bs-board-wrap setup"><h3>Dein Meer</h3>
        ${gridHtml("myGrid", (i) => {
          const isShip = draft.some((s) => s && s.cells.includes(i));
          return { cls: (isShip ? "ship " : "") + " aim", click: true };
        })}
      </div>`;
    if (area.dataset.setup === html && $("#myGrid")) paintPreview();
    else {
    area.innerHTML = html; area.dataset.setup = html;
    area.querySelectorAll("[data-ship]").forEach((b) => (b.onclick = () => { sel = +b.dataset.ship; if (draft[sel]) { draft[sel] = null; } render(); }));
    $("#bsRotate").onclick = () => { horiz = !horiz; render(); };
    $("#bsRandom").onclick = () => { draft = randomFleet(); render(); };
    $("#bsClear").onclick = () => { resetDraft(); render(); };
    $("#bsReady").onclick = ready;
    const grid = $("#myGrid");
    // Klick und Vorschau per Delegation; das Raster wird beim Drüberfahren NICHT neu gebaut
    // (sonst verliert Edge/Chrome den Klick zwischen Drücken und Loslassen).
    let downAt = null;
    grid.onpointerdown = (e) => { const b = e.target.closest("[data-i]"); downAt = b ? +b.dataset.i : null; };
    grid.onclick = (e) => { const b = e.target.closest("[data-i]"); const i = b ? +b.dataset.i : downAt; downAt = null; if (i !== null) placeAt(i); };
    grid.onpointerover = (e) => { const b = e.target.closest("[data-i]"); if (b && +b.dataset.i !== hover) { hover = +b.dataset.i; paintPreview(); } };
    grid.onpointerleave = () => { hover = null; paintPreview(); };
    paintPreview();
    }
  } else if (mySide(row) || mode === "bot") {
    area.dataset.setup = "";
    const enemyShips = G.ships[opp()] || [];
    const myShips = G.ships[me] || [];
    const water = waterAroundSunk(enemyShips, G.shots[me]);
    const enemyStatus = fleetStatus(enemyShips, G.shots[me]);
    const myStatus = fleetStatus(myShips, G.shots[opp()]);
    const fresh = lastShot && lastShot.n !== animatedShot ? lastShot : null;
    const shotSetMe = new Set(G.shots[me]), shotSetOpp = new Set(G.shots[opp()]);
    area.innerHTML = `
      <div class="bs-boards">
        <div class="bs-board-wrap"><h3>Gegnerisches Meer <small>${G.shots[me].length} Schüsse</small></h3>
          ${gridHtml("enemyGrid", (i) => {
            let cls = "";
            if (shotSetMe.has(i)) { const s = enemyStatus.find((x) => x.cells.includes(i)); cls = s ? (s.sunk ? "sunk" : "hit") : "miss"; }
            else if (water.has(i)) cls = "water";
            else if (myTurn) cls = "aim";
            if (fresh && fresh.p === me && fresh.i === i) cls += " fresh";
            return { cls, click: cls === "aim" };
          })}
          ${fleetHtml(enemyShips, G.shots[me])}
        </div>
        <div class="bs-board-wrap"><h3>Dein Meer</h3>
          ${gridHtml("ownGrid", (i) => {
            const s = myStatus.find((x) => x.cells.includes(i));
            let cls = s ? "ship" : "";
            if (shotSetOpp.has(i)) cls = s ? (s.sunk ? "sunk" : "hit") : "miss";
            if (fresh && fresh.p === opp() && fresh.i === i) cls += " fresh";
            return { cls, click: false };
          }, true)}
          ${fleetHtml(myShips, G.shots[opp()])}
        </div>
      </div>`;
    if (fresh) animatedShot = fresh.n;
    $("#enemyGrid").querySelectorAll(".aim").forEach((b) => (b.onclick = () => shoot(+b.dataset.i)));
  } else {
    area.dataset.setup = "";
    area.innerHTML = `<div class="panel"><p style="margin:0">Du schaust bei diesem Spiel zu.</p></div>`;
  }

  // Spieler & Status
  const n1 = mode === "bot" ? "Du" : row?.p1_name || "…";
  const n2 = mode === "bot" ? "Bot (" + (level === "easy" ? "Leicht" : "Normal") + ")" : row?.p2_name || "Warte auf Gegner …";
  $("#players").innerHTML = [[1, n1], [2, n2]].map(([p, n]) =>
    `<div class="dp${G.phase === "play" && !res && G.turn === p ? " turn" : ""}"><span class="lb-name">${escapeHtml(n)}${mode === "online" && me === p && mySide(row) ? " <small>(du)</small>" : ""}</span><small>${G.phase === "setup" ? (G.ready[p] ? "bereit ✓" : "stellt auf …") : ""}</small></div>`).join("");
  let main, small = "";
  if (res) {
    main = res.winner === me ? "Du hast gewonnen! 🎉" : "Du hast verloren";
    small = res.reason + (G.shots[me].length < MIN_SHOTS ? " · zu kurz für eine Belohnung" : "");
  } else if (mode === "online" && !row?.p2) { main = "Warte auf Gegner …"; small = "Du kannst deine Flotte schon aufstellen"; }
  else if (G.phase === "setup") { main = G.ready[me] ? "Warte, bis dein Gegner bereit ist …" : "Stell deine Flotte auf"; }
  else if (G.turn === me) { main = "Du bist dran – feuer!"; small = lastShot && lastShot.p === me && isHit(G.ships[opp()], lastShot.i) ? "Treffer! Du darfst nochmal." : ""; }
  else { main = mode === "bot" ? "Der Bot zielt …" : "Gegner ist dran"; }
  $("#status").innerHTML = `${escapeHtml(main)}<small>${escapeHtml(small)}</small>`;
  $("#share").classList.toggle("hidden", !(mode === "online" && row && !row.p2));
  if (row) $("#codeOut").textContent = row.id;
  $("#btnResign").classList.toggle("hidden", Boolean(res) || G.phase !== "play" || (mode === "online" && !mySide(row)));
  $("#btnAgain").classList.toggle("hidden", !res);
  $("#btnAgain").textContent = mode === "bot" ? "Neues Spiel" : G.rematch ? "Revanche annehmen" : "Revanche";
  maybeReward();
}

/* ═════════════ Start ═════════════ */
document.addEventListener("keydown", (e) => {
  if ((e.key === "r" || e.key === "R") && G?.phase === "setup" && !G.ready[me] && e.target.tagName !== "INPUT") { horiz = !horiz; render(); }
});
$("#btnBot").onclick = startBot;
$("#btnCreate").onclick = createOnline;
$("#btnJoin").onclick = () => { const c = $("#joinCode").value.trim().toUpperCase(); if (c.length >= 4) openOnline(c); };
$("#btnResign").onclick = resign;
$("#btnAgain").onclick = again;
$("#btnMenu").onclick = leave;
$("#btnCancel").onclick = leave;
$("#btnCopy").onclick = async () => {
  const url = location.origin + location.pathname + "?game=" + row.id;
  try { await navigator.clipboard.writeText(url); toast("Link kopiert"); } catch { toast("Code: " + row.id); }
};

if (!online) {
  $("#noOnline").classList.remove("hidden");
  $("#btnCreate").disabled = true; $("#btnJoin").disabled = true;
  $("#openList").innerHTML = `<span class="lb-empty">Nur mit Online-Verbindung.</span>`;
} else {
  refreshOpen();
  setInterval(refreshOpen, 5000);
  const code = new URLSearchParams(location.search).get("game");
  if (code) myName().then((n) => n && openOnline(code.toUpperCase()));
}
