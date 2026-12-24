// Vier gewinnt: gegen Bot oder online zu zweit
import { supabaseConfigured, toast, escapeHtml } from "./common.js";
import { COLS, ROWS, emptyBoard, dropRow, findWin, findWinAt, isFull, botMove } from "./c4logic.js";
import { ME, createDuel, joinDuel, listOpen, saveDuel, deleteDuel, watchDuel, mySide, myName } from "./duel.js";
import { payout } from "./rewards.js";

const $ = (s) => document.querySelector(s);
const online = supabaseConfigured();
const MIN_MOVES = 6;           // Belohnung erst ab so vielen Zügen (gegen Sofort-Aufgeben)

let mode = null;               // "bot" | "online"
let level = "mid", startPick = "me";
let board = emptyBoard();
let turn = 1, me = 1, moves = [];
let result = null;             // { winner: 0|1|2, line, reason }
let row = null, unwatch = null;
let botThinking = false, botRef = null;
let lastDrop = null;
let animatedKey = null;       // welcher Stein schon gefallen ist

/* ═════════════ Menü ═════════════ */
function seg(el, items, get, set) {
  el.innerHTML = items.map(([v, l]) => `<button class="${get() === v ? "on" : ""}" data-v="${v}">${l}</button>`).join("");
  el.querySelectorAll("button").forEach((b) => (b.onclick = () => { set(b.dataset.v); seg(el, items, get, set); }));
}
seg($("#botLevel"), [["easy", "Leicht"], ["mid", "Mittel"], ["hard", "Schwer"]], () => level, (v) => (level = v));
seg($("#botStart"), [["me", "Ich"], ["bot", "Bot"], ["rand", "Zufall"]], () => startPick, (v) => (startPick = v));

function show(id) {
  $("#menu").classList.toggle("hidden", id !== "menu");
  $("#play").classList.toggle("hidden", id !== "play");
  window.scrollTo({ top: 0 });
}

async function refreshOpen() {
  if (!online || mode) return;
  const list = await listOpen("c4");
  const mine = list.filter((r) => r.p1 !== ME);
  $("#openList").innerHTML = mine.length
    ? mine.map((r) => `<div class="open-row"><span class="lb-name">${escapeHtml(r.p1_name || "?")}</span><small>wartet</small><button class="btn primary" data-join="${r.id}">Mitspielen</button></div>`).join("")
    : `<span class="lb-empty">Gerade wartet niemand. Erstell selbst ein Spiel!</span>`;
  $("#openList").querySelectorAll("[data-join]").forEach((b) => (b.onclick = () => openOnline(b.dataset.join)));
}

/* ═════════════ Bot ═════════════ */
function startBot() {
  stopOnline();
  mode = "bot";
  const humanFirst = startPick === "me" || (startPick === "rand" && Math.random() < 0.5);
  me = humanFirst ? 1 : 2;
  board = emptyBoard(); turn = 1; moves = []; result = null; lastDrop = null;
  botRef = "bot-" + ME + "-" + Date.now();
  show("play"); render();
  if (turn !== me) botTurn();
}

function botTurn() {
  if (mode !== "bot" || result || turn === me) return;
  botThinking = true; render();
  const ref = botRef;
  setTimeout(() => {
    if (ref !== botRef || mode !== "bot") return;
    const c = botMove(board, turn, level);
    botThinking = false;
    place(c);
  }, 450 + Math.random() * 400);
}

/* ═════════════ Online ═════════════ */
function stopOnline() { if (unwatch) unwatch(); unwatch = null; row = null; }

async function createOnline() {
  const r = await createDuel("c4", { board: emptyBoard().join(""), turn: 1, moves: [] });
  if (r) openOnline(r.id);
}

async function openOnline(id) {
  const r = await joinDuel(id);
  if (!r) return toast("Spiel " + id + " gibt es nicht");
  stopOnline();
  mode = "online"; row = null; lastDrop = null;
  try { history.replaceState(null, "", "?game=" + id); } catch { /* egal */ }
  applyRow(r);
  unwatch = watchDuel(id, applyRow);
  show("play");
}

function applyRow(r) {
  if (row && r.version < row.version) return;
  const prevMoves = moves.length;
  row = r;
  const st = r.state || {};
  board = (st.board || emptyBoard().join("")).split("").map(Number);
  turn = st.turn || 1; moves = st.moves || [];
  me = mySide(r);
  if (moves.length > prevMoves && moves.length) { const c = moves[moves.length - 1]; lastDrop = { c, r: topRowOf(c) }; }
  const w = findWin(board);
  result = w ? { winner: w.p, line: w.line, reason: "Vier in einer Reihe" }
    : st.resign ? { winner: 3 - st.resign, line: [], reason: "Aufgabe" }
    : isFull(board) ? { winner: 0, line: [], reason: "Brett voll" } : null;
  render();
}
const topRowOf = (c) => { for (let r = 0; r < ROWS; r++) if (board[r * COLS + c]) return r; return -1; };

/* ═════════════ Züge ═════════════ */
function canPlay() {
  if (result) return false;
  if (mode === "bot") return turn === me && !botThinking;
  if (mode === "online") return Boolean(row?.p1 && row?.p2 && me && turn === me);
  return false;
}

async function place(c) {
  const r = dropRow(board, c);
  if (r < 0) return;
  if (mode === "bot") {
    board[r * COLS + c] = turn; moves.push(c); lastDrop = { c, r };
    if (findWinAt(board, r, c)) result = { winner: turn, line: findWin(board).line, reason: "Vier in einer Reihe" };
    else if (isFull(board)) result = { winner: 0, line: [], reason: "Brett voll" };
    else turn = 3 - turn;
    render();
    botTurn();
    return;
  }
  if (!canPlay()) return;
  const nb = board.slice(); nb[r * COLS + c] = me;
  const done = findWinAt(nb, r, c) || isFull(nb);
  const saved = await saveDuel(row, { ...row.state, board: nb.join(""), turn: 3 - me, moves: [...moves, c] }, done ? { finished: true } : {});
  if (saved) applyRow(saved); else toast("Zug nicht gespeichert – lädt neu");
}

async function resign() {
  if (result) return;
  if (mode === "bot") { result = { winner: 3 - me, line: [], reason: "Aufgabe" }; render(); return; }
  if (!me || !row?.p2) return;
  const btn = $("#btnResign");
  if (btn.dataset.armed !== "1") { btn.dataset.armed = "1"; btn.textContent = "Wirklich aufgeben?"; setTimeout(() => { btn.dataset.armed = ""; btn.textContent = "Aufgeben"; }, 3000); return; }
  btn.dataset.armed = ""; btn.textContent = "Aufgeben";
  const saved = await saveDuel(row, { ...row.state, resign: me }, { finished: true });
  if (saved) applyRow(saved);
}

async function again() {
  if (mode === "bot") return startBot();
  if (!row || !me) return;
  if (row.state?.rematch) return openOnline(row.state.rematch);
  // Revanche: Rollen tauschen, damit der andere beginnt
  const r = await createDuel("c4", { board: emptyBoard().join(""), turn: 1, moves: [] },
    { p1: row.p2, p1_name: row.p2_name, p2: row.p1, p2_name: row.p1_name, name: row.p1_name });
  if (!r) return;
  await saveDuel(row, { ...row.state, rematch: r.id });
  openOnline(r.id);
}

function leave() {
  if (mode === "online" && row && !row.p2 && row.p1 === ME) deleteDuel(row.id);
  stopOnline(); mode = null; botRef = null;
  try { history.replaceState(null, "", location.pathname); } catch { /* egal */ }
  show("menu"); refreshOpen();
}

/* ═════════════ Belohnung ═════════════ */
function maybeReward() {
  if (!result || moves.length < MIN_MOVES || !me) return;
  const resOf = (side) => (result.winner === 0 ? "draw" : result.winner === side ? "win" : "lose");
  if (mode === "bot") payout("c4", botRef, [{ pid: ME, result: resOf(me) }]);
  else if (mode === "online" && row?.p2) payout("c4", row.id, [
    { pid: row.p1, name: row.p1_name, result: resOf(1) },
    { pid: row.p2, name: row.p2_name, result: resOf(2) }
  ]);
}

/* ═════════════ Darstellung ═════════════ */
function render() {
  const play = canPlay();
  $("#cols").innerHTML = Array.from({ length: COLS }, (_, c) =>
    `<button data-c="${c}" ${play && dropRow(board, c) >= 0 ? "" : "disabled"} aria-label="Spalte ${c + 1}"><span class="ghost" style="background:${me === 2 ? "#fbc02d" : "#e53935"}"></span></button>`).join("");
  const line = new Set(result?.line || []);
  let html = "";
  for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
    const i = r * COLS + c, v = board[i];
    const isLast = lastDrop && lastDrop.r === r && lastDrop.c === c;
    const anim = isLast && animatedKey !== moves.length;
    const disc = v ? `<span class="c4-disc p${v}${isLast ? " last" : ""}${anim ? " drop" : ""}${line.has(i) ? " win" : ""}" style="--from:${-(r + 1) * 112}%;--dur:${0.22 + r * 0.05}s"></span>` : "";
    html += `<button class="c4-cell" data-c="${c}" ${play ? "" : "disabled"} aria-label="Spalte ${c + 1}">${disc}</button>`;
  }
  $("#board").innerHTML = html;
  document.querySelectorAll("[data-c]").forEach((b) => (b.onclick = () => place(+b.dataset.c)));
  if (lastDrop) animatedKey = moves.length;

  // Spieler
  const name1 = mode === "bot" ? (me === 1 ? "Du" : "Bot (" + { easy: "Leicht", mid: "Mittel", hard: "Schwer" }[level] + ")") : row?.p1_name || "…";
  const name2 = mode === "bot" ? (me === 2 ? "Du" : "Bot (" + { easy: "Leicht", mid: "Mittel", hard: "Schwer" }[level] + ")") : row?.p2_name || "Warte auf Gegner …";
  $("#players").innerHTML = [[1, name1], [2, name2]].map(([p, n]) =>
    `<div class="dp${!result && turn === p ? " turn" : ""}"><span class="dp-token p${p}"></span><span class="lb-name">${escapeHtml(n)}${mode === "online" && me === p ? " <small>(du)</small>" : ""}</span></div>`).join("");

  // Status
  let main, small = "";
  if (result) {
    main = result.winner === 0 ? "Unentschieden" : result.winner === me ? "Du hast gewonnen! 🎉" : me ? "Du hast verloren" : (result.winner === 1 ? name1 : name2) + " gewinnt";
    small = result.reason + (moves.length < MIN_MOVES && me ? " · zu kurz für eine Belohnung" : "");
  } else if (mode === "online" && !row?.p2) { main = "Warte auf Gegner …"; small = "Das Spiel steht unter „Offene Spiele“"; }
  else if (mode === "online" && !me) { main = (turn === 1 ? name1 : name2) + " ist dran"; small = "Du schaust zu"; }
  else if (turn === me) { main = "Du bist dran"; small = "Klick auf eine Spalte"; }
  else { main = mode === "bot" ? "Bot überlegt …" : "Gegner ist dran"; }
  $("#status").innerHTML = `${escapeHtml(main)}<small>${escapeHtml(small)}</small>`;

  $("#share").classList.toggle("hidden", !(mode === "online" && row && !row.p2));
  if (row) $("#codeOut").textContent = row.id;
  $("#btnResign").classList.toggle("hidden", Boolean(result) || (mode === "online" && (!me || !row?.p2)));
  $("#btnAgain").classList.toggle("hidden", !result || (mode === "online" && !me));
  $("#btnAgain").textContent = mode === "bot" ? "Neues Spiel" : row?.state?.rematch ? "Revanche annehmen" : "Revanche";
  maybeReward();
}

/* ═════════════ Start ═════════════ */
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
