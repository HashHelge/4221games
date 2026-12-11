// Roulette (europäisch, eine Null): ein Tisch für alle, ohne Plätze.
import { getSupabase, supabaseConfigured, toast, escapeHtml } from "./common.js";
import { createLocalClient } from "./localdb.js";
import { myId, euro, leaderboardHtml, avatarHtml } from "./profile.js";
import { currentThanks } from "./casino.js";
import { openRoom } from "./room.js";
import { renderWallet, giveTip, ensureProfile } from "./wallet.js";

const CHIPS = [10, 50, 100, 200, 500, 1000];
const T_BET = 20000, T_SPIN = 7000, T_RESULT = 6000;
const ORDER = [0, 32, 15, 19, 4, 21, 2, 25, 17, 34, 6, 27, 13, 36, 11, 30, 8, 23, 10, 5, 24, 16, 33, 1, 20, 14, 31, 9, 22, 18, 29, 7, 28, 12, 35, 3, 26];
const RED = new Set([1, 3, 5, 7, 9, 12, 14, 16, 18, 19, 21, 23, 25, 27, 30, 32, 34, 36]);
const STEP = 360 / 37;

const OUTSIDE = {
  red: { label: "Rot", pays: 1, win: (n) => RED.has(n) },
  black: { label: "Schwarz", pays: 1, win: (n) => n > 0 && !RED.has(n) },
  even: { label: "Gerade", pays: 1, win: (n) => n > 0 && n % 2 === 0 },
  odd: { label: "Ungerade", pays: 1, win: (n) => n % 2 === 1 },
  low: { label: "1–18", pays: 1, win: (n) => n >= 1 && n <= 18 },
  high: { label: "19–36", pays: 1, win: (n) => n >= 19 },
  d1: { label: "1–12", pays: 2, win: (n) => n >= 1 && n <= 12 },
  d2: { label: "13–24", pays: 2, win: (n) => n >= 13 && n <= 24 },
  d3: { label: "25–36", pays: 2, win: (n) => n >= 25 },
  c1: { label: "2:1", pays: 2, win: (n) => n > 0 && n % 3 === 1 },
  c2: { label: "2:1", pays: 2, win: (n) => n > 0 && n % 3 === 2 },
  c3: { label: "2:1", pays: 2, win: (n) => n > 0 && n % 3 === 0 }
};
const betInfo = (k) => (k[0] === "n" ? { pays: 35, win: (n) => n === +k.slice(1), label: k.slice(1) } : OUTSIDE[k]);
const colorOf = (n) => (n === 0 ? "green" : RED.has(n) ? "red" : "black");

const $ = (s) => document.querySelector(s);
const ME = myId();
const online = supabaseConfigured();
const profiles = new Map();
let sb, room;
let chip = 10;
let lastBets = [];
let localThanks = null;

/* ═════════════ Host: Ablauf einer Runde ═════════════ */

function newRound(st, t) {
  Object.assign(st, { phase: "betting", round: Math.round(t) * 10 + 3, bets: {}, deadline: null, result: null, settle: null, settleRound: null, done: [] });
}

function hostStep(st, acts, t) {
  let ch = false;
  if (!st.phase) { newRound(st, t); st.history = []; st.angle = 0; ch = true; }
  for (const a of acts) {
    if (a.type === "tip") { st.thanks = { name: profiles.get(a.pid)?.name || "Gast", at: t, n: (st.thanks?.n || 0) + 1 }; continue; }
    if (st.phase !== "betting") continue;
    if (a.type === "clear") { delete st.bets[a.pid]; ch = true; continue; }
    if (a.type === "bet") {
      const k = a.data?.k;
      if (!k || !betInfo(k) || !CHIPS.includes(a.amount)) continue;
      if (k[0] === "n" && !(+k.slice(1) >= 0 && +k.slice(1) <= 36)) continue;
      const mine = st.bets[a.pid] || [];
      const total = mine.reduce((s, b) => s + b.a, 0);
      if (total + a.amount > (profiles.get(a.pid)?.balance ?? 0)) continue;
      mine.push({ k, a: a.amount });
      st.bets[a.pid] = mine;
      if (!st.deadline) st.deadline = t + T_BET;
      ch = true;
    }
  }
  if (st.phase === "betting" && st.deadline && t >= st.deadline) {
    if (!Object.keys(st.bets).length) { st.deadline = null; return true; }
    const r = new Uint32Array(1); crypto.getRandomValues(r);
    const n = r[0] % 37;
    const from = ((st.angle || 0) % 360 + 360) % 360;
    const target = ((-ORDER.indexOf(n) * STEP) % 360 + 360) % 360;
    st.angleFrom = from;
    st.angle = from + 360 * 5 + ((target - from + 360) % 360);
    st.result = n; st.spinStart = t; st.phase = "spinning"; st.deadline = null;
    return true;
  }
  if (st.phase === "spinning" && t >= st.spinStart + T_SPIN) {
    const deltas = {};
    for (const [pid, list] of Object.entries(st.bets)) {
      deltas[pid] = list.reduce((s, b) => s + (betInfo(b.k).win(st.result) ? b.a * betInfo(b.k).pays : -b.a), 0);
    }
    st.settle = deltas; st.settleRound = st.round;
    st.history = [st.result, ...(st.history || [])].slice(0, 16);
    st.phase = "result"; st.resultAt = t;
    return true;
  }
  if (st.phase === "result" && t >= st.resultAt + T_RESULT) {
    const keep = { history: st.history, angle: st.angle, thanks: st.thanks };
    newRound(st, t); Object.assign(st, keep);
    return true;
  }
  return ch;
}

/* ═════════════ Rad ═════════════ */

function buildWheel() {
  const g = [];
  const R1 = 95, R0 = 64, rad = (d) => ((d - 90) * Math.PI) / 180;
  ORDER.forEach((n, i) => {
    const a0 = i * STEP - STEP / 2, a1 = i * STEP + STEP / 2;
    const p = (r, a) => `${(r * Math.cos(rad(a))).toFixed(2)} ${(r * Math.sin(rad(a))).toFixed(2)}`;
    const fill = n === 0 ? "var(--rl-green)" : RED.has(n) ? "var(--rl-red)" : "var(--rl-black)";
    g.push(`<path d="M ${p(R0, a0)} L ${p(R1, a0)} A ${R1} ${R1} 0 0 1 ${p(R1, a1)} L ${p(R0, a1)} A ${R0} ${R0} 0 0 0 ${p(R0, a0)} Z" fill="${fill}" stroke="#d9c48a" stroke-width=".6"/>`);
    g.push(`<text x="0" y="${-(R1 - 9)}" transform="rotate(${i * STEP})" text-anchor="middle" font-size="8.5" font-weight="700" fill="#fff">${n}</text>`);
  });
  for (let i = 0; i < 8; i++) g.push(`<line x1="0" y1="-30" x2="0" y2="-58" transform="rotate(${i * 45})" stroke="#c9a44c" stroke-width="3" stroke-linecap="round"/>`);
  $("#wheelRot").innerHTML = g.join("");
}

const easeOut = (x) => 1 - Math.pow(1 - x, 3);
function animate() {
  const S = room?.state || {};
  const t = room ? room.now() : Date.now();
  let angle = ((S.angle || 0) % 360);
  let ballOff = 0;
  if (S.phase === "spinning") {
    const x = Math.min(1, (t - S.spinStart) / T_SPIN);
    const e = easeOut(x);
    angle = S.angleFrom + (S.angle - S.angleFrom) * e;
    ballOff = -900 * (1 - e);
  }
  $("#wheelRot").setAttribute("transform", `rotate(${angle})`);
  const showBall = S.phase === "spinning" || S.phase === "result";
  const ball = $("#ball");
  ball.style.display = showBall ? "" : "none";
  const br = S.phase === "spinning" && (t - S.spinStart) < T_SPIN * 0.7 ? 86 : 78;
  const a = ((ballOff - 90) * Math.PI) / 180;
  ball.setAttribute("cx", (br * Math.cos(a)).toFixed(2));
  ball.setAttribute("cy", (br * Math.sin(a)).toFixed(2));
  requestAnimationFrame(animate);
}

/* ═════════════ Setzfeld ═════════════ */

function cellDefs() {
  const cells = [];
  // horizontal: Spalte 1 = Null, 2–13 Zahlen, 14 Kolonnen; vertikal: Zeile 1 = Null, 2–13 Zahlen, 14 Kolonnen
  cells.push({ k: "n0", label: "0", cls: "green", h: "1 / 1 / 4 / 2", v: "1 / 2 / 2 / 5" });
  for (let n = 1; n <= 36; n++) {
    const c = Math.ceil(n / 3), r = 3 - ((n - 1) % 3);
    cells.push({ k: "n" + n, label: String(n), cls: colorOf(n), h: `${r} / ${c + 1}`, v: `${c + 1} / ${((n - 1) % 3) + 2}` });
  }
  [["c3", 1, 4], ["c2", 2, 3], ["c1", 3, 2]].forEach(([k, r, vc]) => cells.push({ k, label: "2:1", cls: "out", h: `${r} / 14`, v: `14 / ${vc}` }));
  [["d1", 2, 2], ["d2", 6, 6], ["d3", 10, 10]].forEach(([k, c, vr]) => cells.push({ k, label: OUTSIDE[k].label, cls: "out", h: `4 / ${c} / 5 / ${c + 4}`, v: `${vr} / 1 / ${vr + 4} / 2` }));
  [["low", 2], ["even", 4], ["red", 6], ["black", 8], ["odd", 10], ["high", 12]].forEach(([k, c]) =>
    cells.push({ k, label: k === "red" || k === "black" ? "" : OUTSIDE[k].label, cls: "out " + (k === "red" ? "is-red" : k === "black" ? "is-black" : ""), h: `5 / ${c} / 6 / ${c + 2}`, v: `${c} / 5 / ${c + 2} / 6` }));
  return cells;
}
const CELLS = cellDefs();

function renderBoard() {
  const S = room.state;
  const totals = {}, mine = {};
  for (const [pid, list] of Object.entries(S.bets || {})) for (const b of list) {
    totals[b.k] = (totals[b.k] || 0) + b.a;
    if (pid === ME) mine[b.k] = (mine[b.k] || 0) + b.a;
  }
  const winK = S.phase === "result" ? new Set(CELLS.map((c) => c.k).filter((k) => betInfo(k).win(S.result))) : new Set();
  $("#rlBoard").innerHTML = CELLS.map((c) => {
    const tot = totals[c.k] || 0, my = mine[c.k] || 0;
    const chipHtml = tot ? `<span class="rl-chip${my ? " mine" : ""}">${tot >= 1000 ? (tot / 1000).toLocaleString("de-DE") + "k" : tot}</span>` : "";
    const lab = c.k === "red" ? `<i class="diamond red"></i>` : c.k === "black" ? `<i class="diamond black"></i>` : escapeHtml(c.label);
    return `<button class="rl-cell ${c.cls}${winK.has(c.k) ? " win" : ""}" style="--h:${c.h};--v:${c.v}" data-k="${c.k}" ${S.phase && S.phase !== "betting" ? "disabled" : ""}>${lab}${chipHtml}</button>`;
  }).join("");
  $("#rlBoard").querySelectorAll("[data-k]").forEach((b) => (b.onclick = () => placeBet(b.dataset.k)));
}

async function placeBet(k) {
  if (room.state.phase && room.state.phase !== "betting") return;
  const p = await ensureProfile(sb, profiles);
  if (!p) return;
  if (!(await room.join())) return toast("Der Tisch antwortet gerade nicht – bitte gleich nochmal");
  const S = room.state;
  if (S.phase !== "betting") return;
  const myTotal = (S.bets?.[ME] || []).reduce((s, b) => s + b.a, 0);
  if (myTotal + chip > p.balance) return toast("So viel hast du nicht 😅");
  await room.act("bet", chip, { k });
}

/* ═════════════ Darstellung ═════════════ */

function render() {
  if (!room) return;
  const S = room.state;
  renderBoard();
  const r = S.result;
  const showNum = (S.phase === "result" || (S.phase === "betting" && S.history?.length)) ? (S.phase === "result" ? r : S.history[0]) : null;
  const num = $("#rlNumber");
  num.textContent = showNum ?? "–";
  num.className = "rl-number " + (showNum === null || showNum === undefined ? "" : colorOf(showNum));
  num.classList.toggle("fresh", S.phase === "result");
  $("#rlHistory").innerHTML = (S.history || []).map((n) => `<span class="rl-h ${colorOf(n)}">${n}</span>`).join("");

  const myBets = S.bets?.[ME] || [];
  if (S.phase === "result" && myBets.length) lastBets = myBets.map((b) => ({ ...b }));
  const myTotal = myBets.reduce((s, b) => s + b.a, 0);
  $("#rlChips").innerHTML = CHIPS.map((v) => `<button class="bchip c${v}${v === chip ? " sel" : ""}" data-chip="${v}">${v}</button>`).join("");
  $("#rlChips").querySelectorAll("[data-chip]").forEach((b) => (b.onclick = () => { chip = +b.dataset.chip; render(); }));
  $("#rlMyBet").innerHTML = `Dein Einsatz <b>${euro(myTotal)}</b>`;
  $("#rlClear").disabled = S.phase !== "betting" || !myTotal;
  $("#rlRepeat").disabled = S.phase !== "betting" || myTotal > 0 || !lastBets.length;

  let msg = "";
  if (S.phase === "betting") msg = S.deadline ? "Einsätze bitte" : "Setz einen Chip – dann läuft die Zeit";
  else if (S.phase === "spinning") msg = "Rien ne va plus";
  else if (S.phase === "result") {
    const d = S.settle?.[ME];
    msg = d === undefined ? `${r} ${({ red: "Rot", black: "Schwarz", green: "Null" })[colorOf(r)]}` : d > 0 ? `Gewonnen: +${euro(d)} 🎉` : d < 0 ? `Verloren: −${euro(-d)}` : "Plus minus null";
  }
  $("#rlStatus").textContent = msg;

  // Einsätze aller Spieler
  const rows = Object.entries(S.bets || {}).map(([pid, list]) => {
    const p = profiles.get(pid) || { name: "…" };
    const tot = list.reduce((s, b) => s + b.a, 0);
    const d = S.phase === "result" ? S.settle?.[pid] : null;
    return `<div class="rl-player">${avatarHtml(p, "sm")}<span class="lb-name">${escapeHtml(p.name)}</span><span class="lb-bal">${d === null || d === undefined ? euro(tot) : `<b class="${d >= 0 ? "pos" : "neg"}">${d >= 0 ? "+" : "−"}${euro(Math.abs(d))}</b>`}</span></div>`;
  });
  $("#rlPlayers").innerHTML = rows.join("") || `<div class="lb-empty">Noch keine Einsätze in dieser Runde.</div>`;

  renderWallet($("#wallet"), profiles.get(ME), { sb, now: room.now, onTip: tip, refresh: refreshProfiles });
  $("#lbList").innerHTML = leaderboardHtml([...profiles.values()].filter((x) => x.id !== "practice-bot"), ME, 20);
  $("#rlLive").classList.add("on");
}

function renderTimers() {
  if (!room) return;
  const S = room.state;
  const cd = $("#countdown");
  if (S.phase === "betting" && S.deadline) { cd.textContent = Math.max(0, Math.ceil((S.deadline - room.now()) / 1000)) + " s"; cd.classList.remove("hidden"); }
  else cd.classList.add("hidden");
  const say = currentThanks(S.thanks, localThanks, room.now());
  $("#dealerSay").textContent = say;
  $("#dealerSay").classList.toggle("show", Boolean(say));
}

async function tip() {
  if (await giveTip(sb, profiles.get(ME), $("#wallet"))) {
    localThanks = { name: profiles.get(ME).name, at: room.now(), n: Math.floor(Math.random() * 60) };
    await room.act("tip", 50);
    refreshProfiles();
  }
}

async function refreshProfiles() {
  const { data } = await sb.from("profiles").select("*");
  if (data) { data.forEach((p) => profiles.set(p.id, p)); render(); }
}

$("#rlClear").onclick = () => room.act("clear");
$("#rlRepeat").onclick = async () => {
  const keepChip = chip;
  for (const b of [...lastBets]) { chip = b.a; await placeBet(b.k); }
  chip = keepChip; render();
};

/* ═════════════ Start ═════════════ */
(async () => {
  buildWheel();
  requestAnimationFrame(animate);
  sb = online ? await getSupabase() : createLocalClient();
  if (!online) $("#practice").classList.remove("hidden");
  const { data, error } = await sb.from("profiles").select("*");
  if (error) { $("#rlStatus").textContent = "Roulette ist noch nicht eingerichtet – bitte die neue schema.sql ausführen."; return; }
  (data || []).forEach((p) => profiles.set(p.id, p));
  try {
    room = await openRoom({ sb, game: "roulette", me: ME, hasProfile: () => profiles.has(ME), onChange: render, hostStep });
  } catch (e) {
    console.error(e);
    $("#rlStatus").textContent = "Roulette ist noch nicht eingerichtet – bitte die neue schema.sql ausführen.";
    return;
  }
  let lastRound = null;
  setInterval(() => {
    renderTimers();
    if (room.state.round !== lastRound) {
      if (room.state.phase === "betting" && lastRound !== null) refreshProfiles();
      lastRound = room.state.round;
    }
  }, 200);
  sb.channel("rl-profiles").on("postgres_changes", { event: "*", schema: "public", table: "profiles" }, (p) => { if (p.new?.id) { profiles.set(p.new.id, p.new); render(); } }).subscribe();
  setInterval(refreshProfiles, 20000);
  render();
})();
