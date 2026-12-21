// Crash mit grünem Pferd: Der Multiplikator steigt, solange das Pferd galoppiert.
// Wer vor dem Sturz auszahlt, gewinnt Einsatz × Multiplikator.
import { getSupabase, supabaseConfigured, toast, escapeHtml, ts } from "./common.js";
import { createLocalClient } from "./localdb.js";
import { myId, euro, leaderboardHtml, avatarHtml } from "./profile.js";
import { currentThanks } from "./casino.js";
import { openRoom } from "./room.js";
import { renderWallet, giveTip, ensureProfile } from "./wallet.js";
import { HORSE_SVG } from "./horse.js";

const CHIPS = [10, 50, 100, 200, 500, 1000];
const K = 0.00006;              // Wachstum: 2× nach ca. 11,5 s, 10× nach ca. 38 s
const T_BET = 10000, T_CRASHED = 4500, GRACE = 300;
const MAX_POINT = 500;

const $ = (s) => document.querySelector(s);
const ME = myId();
const online = supabaseConfigured();
const profiles = new Map();
let sb, room;
let betAmount = 0;
let localThanks = null;
let secret = null;              // nur beim Host: { round, point }

export const mult = (ms) => Math.max(1, Math.floor(100 * Math.exp(K * Math.max(0, ms))) / 100);
const msFor = (m) => Math.log(m) / K;
const fmtX = (m) => m.toFixed(2).replace(".", ",") + "×";

function drawPoint() {
  const r = new Uint32Array(1); crypto.getRandomValues(r);
  const u = r[0] / 2 ** 32;
  return Math.min(MAX_POINT, Math.max(1, Math.floor((100 * 0.97) / (1 - u)) / 100)); // 3 % Hausvorteil
}

/* ═════════════ Host ═════════════ */

function newRound(st, t) {
  Object.assign(st, { phase: "betting", round: Math.round(t) * 10 + 4, bets: {}, deadline: t + T_BET, start: null, crash: null, settle: null, settleRound: null, done: [] });
}

function finish(st, point, t) {
  const deltas = {};
  for (const [pid, b] of Object.entries(st.bets)) {
    if (!b.out && b.auto && b.auto <= point) b.out = b.auto;
    deltas[pid] = b.out ? Math.floor(b.a * b.out) - b.a : -b.a;
  }
  st.phase = "crashed"; st.crash = point; st.crashedAt = t;
  st.settle = deltas; st.settleRound = st.round;
  st.history = [point, ...(st.history || [])].slice(0, 14);
}

function hostStep(st, acts, t) {
  let ch = false;
  if (!st.phase) { newRound(st, t); st.history = []; return true; }

  for (const a of acts) {
    if (a.type === "tip") { st.thanks = { name: profiles.get(a.pid)?.name || "Gast", at: t, n: (st.thanks?.n || 0) + 1 }; continue; }
    if (a.type === "bet" && st.phase === "betting") {
      const bal = profiles.get(a.pid)?.balance ?? 0;
      if (!(a.amount >= 10) || a.amount > bal || a.amount % 10) continue;
      const auto = +a.data?.auto;
      st.bets[a.pid] = { a: a.amount, auto: auto >= 1.01 ? Math.round(auto * 100) / 100 : null, out: null };
      ch = true;
    } else if (a.type === "cancel" && st.phase === "betting") {
      delete st.bets[a.pid]; ch = true;
    } else if (a.type === "cashout" && st.phase === "running") {
      const b = st.bets[a.pid];
      if (!b || b.out) continue;
      let elapsed = ts(a.created_at) - st.start;   // Serverzeit des Klicks
      if (!Number.isFinite(elapsed)) elapsed = t - st.start; // Zeitstempel unlesbar: Zeitpunkt der Verarbeitung
      const point = secret?.round === st.round ? secret.point : null;
      if (point !== null && elapsed > msFor(point)) continue;   // zu spät
      b.out = Math.min(mult(elapsed), point ?? Infinity);
      ch = true;
    }
  }

  if (st.phase === "betting" && t >= st.deadline) {
    st.phase = "running"; st.start = t; st.deadline = null;
    secret = { round: st.round, point: drawPoint() };
    return true;
  }
  if (st.phase === "running") {
    // Hängengebliebene Runde (z. B. alle hatten den Tab zu): ohne Abrechnung neu starten
    if (!Number.isFinite(st.start) || t - st.start > msFor(MAX_POINT) + 15000) {
      const keep = { history: st.history, thanks: st.thanks };
      newRound(st, t); Object.assign(st, keep);
      return true;
    }
    if (secret?.round !== st.round) {
      // Host hat mitten in der Runde gewechselt: neuen Absturzpunkt oberhalb des aktuellen Stands ziehen
      const cur = mult(t - st.start);
      const r = new Uint32Array(1); crypto.getRandomValues(r);
      secret = { round: st.round, point: Math.min(MAX_POINT, Math.max(cur + 0.01, Math.floor((100 * cur) / (1 - r[0] / 2 ** 32)) / 100)) };
    }
    const m = mult(t - st.start);
    for (const b of Object.values(st.bets)) if (!b.out && b.auto && b.auto <= m && b.auto <= secret.point) { b.out = b.auto; ch = true; }
    if (t - st.start >= msFor(secret.point) + GRACE) { finish(st, secret.point, t); return true; }
  }
  if (st.phase === "crashed" && t >= st.crashedAt + T_CRASHED) {
    const keep = { history: st.history, thanks: st.thanks };
    newRound(st, t); Object.assign(st, keep);
    return true;
  }
  return ch;
}

/* ═════════════ Kurve & Pferd ═════════════ */

const canvas = () => $("#crCanvas");
function drawScene() {
  try { drawFrame(); } catch (e) { console.error(e); }
  requestAnimationFrame(drawScene);
}

function drawFrame() {
  const S = room?.state || {};
  const t = room ? room.now() : Date.now();
  const cv = canvas();
  const W = cv.clientWidth, H = cv.clientHeight, dpr = window.devicePixelRatio || 1;
  if (cv.width !== Math.round(W * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); }
  const ctx = cv.getContext("2d");
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, W, H);

  let elapsed = 0, m = 1, crashed = false;
  if (S.phase === "running") { elapsed = Math.min(msFor(MAX_POINT), Math.max(0, t - S.start)); m = mult(elapsed); }
  if (S.phase === "crashed") { crashed = true; m = S.crash; elapsed = msFor(S.crash); }

  const small = W < 520;
  const pad = { l: 46, r: small ? 56 : 70, t: small ? 40 : 24, b: 30 };
  const xMax = Math.max(10000, elapsed * 1.12);
  const yMax = Math.max(2, m * 1.18);
  const X = (ms) => pad.l + (ms / xMax) * (W - pad.l - pad.r);
  const Y = (v) => H - pad.b - ((v - 1) / (yMax - 1)) * (H - pad.t - pad.b);

  // Raster
  ctx.font = "600 11px Geist, system-ui, sans-serif";
  ctx.fillStyle = "rgba(255,255,255,.55)";
  ctx.strokeStyle = "rgba(255,255,255,.1)";
  ctx.lineWidth = 1;
  const stepY = yMax <= 3 ? 0.5 : yMax <= 6 ? 1 : yMax <= 15 ? 2 : yMax <= 40 ? 5 : yMax <= 120 ? 20 : 100;
  for (let v = 1; v <= yMax; v += stepY) {
    const y = Y(v);
    ctx.beginPath(); ctx.moveTo(pad.l, y); ctx.lineTo(W - pad.r + 30, y); ctx.stroke();
    ctx.fillText(fmtX(v).replace(",00", ""), 6, y + 4);
  }
  const stepX = xMax <= 20000 ? 2000 : xMax <= 60000 ? 10000 : 30000;
  for (let s = stepX; s < xMax; s += stepX) ctx.fillText(Math.round(s / 1000) + " s", X(s) - 8, H - 10);

  // Kurve
  if (S.phase === "running" || crashed) {
    const pts = [];
    const n = 60;
    for (let i = 0; i <= n; i++) { const ms = (elapsed * i) / n; pts.push([X(ms), Y(i === n ? m : Math.exp(K * ms))]); }
    const grad = ctx.createLinearGradient(0, H, 0, 0);
    grad.addColorStop(0, crashed ? "rgba(214,69,69,.05)" : "rgba(63,207,122,.05)");
    grad.addColorStop(1, crashed ? "rgba(214,69,69,.35)" : "rgba(63,207,122,.35)");
    ctx.beginPath(); ctx.moveTo(pts[0][0], H - pad.b);
    pts.forEach(([x, y]) => ctx.lineTo(x, y));
    ctx.lineTo(pts[n][0], H - pad.b); ctx.closePath(); ctx.fillStyle = grad; ctx.fill();
    ctx.beginPath(); pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    ctx.strokeStyle = crashed ? "#e05a4f" : "#5fe39a"; ctx.lineWidth = 4; ctx.lineCap = "round"; ctx.stroke();

    // Pferd an der Spitze der Kurve
    const [hx, hy] = pts[n];
    const [px, py] = pts[Math.max(0, n - 3)];
    const ang = Math.atan2(hy - py, hx - px) * 180 / Math.PI;
    placeHorse(hx, hy, crashed ? 0 : Math.max(-40, ang), crashed, false, small ? 0.68 : 1);
  } else {
    placeHorse(X(0), Y(1), 0, false, true, small ? 0.68 : 1);
  }

  // Große Anzeige
  const big = $("#crMult");
  if (!S.phase) { big.textContent = "Setz einen Einsatz – dann startet das Rennen"; big.className = "cr-mult waiting small"; }
  else if (S.phase === "betting") { big.textContent = "Start in " + Math.max(0, Math.ceil((S.deadline - t) / 1000)) + " s"; big.className = "cr-mult waiting"; }
  else if (crashed) { big.innerHTML = `Gestürzt bei ${fmtX(S.crash)}`; big.className = "cr-mult crashed"; }
  else if (S.phase === "running") { big.textContent = fmtX(m); big.className = "cr-mult"; }
  else { big.textContent = ""; big.className = "cr-mult"; }

  updateCashButton(m);
}

function placeHorse(x, y, angle, crashed, idle, scale = 1) {
  const h = $("#crHorse");
  h.style.transform = `translate(${x - 62}px, ${y - 64}px) rotate(${angle}deg) scale(${scale})`;
  h.classList.toggle("fallen", Boolean(crashed));
  h.classList.toggle("idle", Boolean(idle));
}

/* ═════════════ Steuerung ═════════════ */

function updateCashButton(m) {
  const S = room?.state || {};
  const b = S.bets?.[ME];
  const btn = $("#crCash");
  if (!btn) return;
  if (S.phase === "running" && b && !b.out) {
    btn.classList.remove("hidden");
    btn.textContent = `Auszahlen · ${euro(Math.floor(b.a * m))}`;
  } else btn.classList.add("hidden");
}

function renderControls() {
  const S = room.state;
  const p = profiles.get(ME);
  const b = S.bets?.[ME];
  const box = $("#crControls");
  if (S.phase === "betting" || !S.phase) {
    const amount = b && !betAmount ? b.a : betAmount;
    box.innerHTML = `
      <div class="ctl-row">
        <div class="ctl-label">Einsatz <b>${euro(amount)}</b>${b ? ` · gesetzt${b.auto ? ", Auto bei " + fmtX(b.auto) : ""} ✓` : ""}</div>
        <div class="bchips">${CHIPS.map((v) => `<button class="bchip c${v}" data-chip="${v}" ${p && amount + v > p.balance ? "disabled" : ""}>${v}</button>`).join("")}</div>
      </div>
      <div class="ctl-row">
        <label class="cr-auto">Auto-Auszahlen bei <input type="number" id="crAuto" min="1.01" step="0.01" placeholder="z. B. 2,00" value="${b?.auto ?? ""}"> ×</label>
        <button class="btn" id="crClear" ${amount ? "" : "disabled"}>Löschen</button>
        <button class="btn primary" id="crBet" ${amount ? "" : "disabled"}>${b ? "Einsatz ändern" : "Setzen"}</button>
      </div>`;
    box.querySelectorAll("[data-chip]").forEach((x) => (x.onclick = () => { betAmount = amount + +x.dataset.chip; renderControls(); }));
    $("#crClear").onclick = () => { betAmount = 0; if (b) room.act("cancel"); renderControls(); };
    $("#crBet").onclick = placeBet;
  } else if (S.phase === "running") {
    box.innerHTML = b
      ? `<div class="ctl-row"><div class="ctl-msg">${b.out ? `Ausgezahlt bei <b>${fmtX(b.out)}</b> · +${euro(Math.floor(b.a * b.out) - b.a)} 🎉` : `Dein Einsatz: <b>${euro(b.a)}</b>${b.auto ? ` · Auto bei ${fmtX(b.auto)}` : ""}`}</div><button class="btn primary cr-cash hidden" id="crCash">Auszahlen</button></div>`
      : `<div class="ctl-row"><div class="ctl-msg">Das Pferd läuft – nächste Runde kannst du setzen.</div></div>`;
    const cash = $("#crCash");
    if (cash) cash.onclick = async () => { cash.disabled = true; await room.act("cashout"); };
  } else if (S.phase === "crashed") {
    const d = S.settle?.[ME];
    box.innerHTML = `<div class="ctl-row"><div class="ctl-msg">${d === undefined ? "Nächste Runde startet gleich …" : d >= 0 ? `Gewonnen: <b>+${euro(d)}</b> 🎉` : `Das Pferd ist gestürzt – <b>−${euro(-d)}</b>`}</div></div>`;
  } else box.innerHTML = `<div class="ctl-msg">Tisch wird geladen …</div>`;
}

async function placeBet() {
  const S = room.state;
  const p = await ensureProfile(sb, profiles);
  if (!p) return;
  if (!(await room.join())) return toast("Der Tisch antwortet gerade nicht – bitte gleich nochmal");
  const amount = betAmount || room.state.bets?.[ME]?.a || 0;
  if (!amount) return;
  if (amount > p.balance) return toast("So viel hast du nicht 😅");
  const autoRaw = String($("#crAuto")?.value || "").replace(",", ".");
  const auto = autoRaw ? +autoRaw : null;
  if (auto !== null && !(auto >= 1.01)) return toast("Auto-Auszahlen ab 1,01×");
  if (room.state.phase !== "betting") return toast("Die Runde läuft schon – gleich geht's weiter");
  if (await room.act("bet", amount, { auto })) betAmount = 0;
}

/* ═════════════ Darstellung ═════════════ */

let lastPhase = null, lastBetsKey = "";
function render() {
  if (!room) return;
  const S = room.state;
  const betsKey = JSON.stringify(S.bets || {});
  if (S.phase !== lastPhase || betsKey !== lastBetsKey) {
    const focus = document.activeElement?.id === "crAuto";
    const autoVal = $("#crAuto")?.value;
    renderControls();
    if (focus && $("#crAuto")) { $("#crAuto").value = autoVal; $("#crAuto").focus(); }
    lastPhase = S.phase; lastBetsKey = betsKey;
  }
  $("#crHistory").innerHTML = (S.history || []).map((x) => `<span class="cr-h ${x < 2 ? "low" : x < 10 ? "mid" : "high"}">${fmtX(x)}</span>`).join("");
  const rows = Object.entries(S.bets || {}).sort((a, b) => b[1].a - a[1].a).map(([pid, b]) => {
    const p = profiles.get(pid) || { name: "…" };
    let right = euro(b.a);
    if (b.out) right = `<b class="pos">${fmtX(b.out)} · +${euro(Math.floor(b.a * b.out) - b.a)}</b>`;
    else if (S.phase === "crashed") right = `<b class="neg">−${euro(b.a)}</b>`;
    return `<div class="rl-player">${avatarHtml(p, "sm")}<span class="lb-name">${escapeHtml(p.name)}</span><span class="lb-bal">${right}</span></div>`;
  });
  $("#crPlayers").innerHTML = rows.join("") || `<div class="lb-empty">Noch niemand hat gesetzt.</div>`;
  renderWallet($("#wallet"), profiles.get(ME), { sb, now: room.now, onTip: tip, refresh: refreshProfiles });
  $("#lbList").innerHTML = leaderboardHtml([...profiles.values()].filter((x) => x.id !== "practice-bot"), ME, 20);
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

/* ═════════════ Start ═════════════ */
(async () => {
  $("#crHorse").innerHTML = HORSE_SVG;
  sb = online ? await getSupabase() : createLocalClient();
  if (!online) $("#practice").classList.remove("hidden");
  const { data, error } = await sb.from("profiles").select("*");
  if (error) { $("#crControls").innerHTML = `<div class="ctl-msg">Crash ist noch nicht eingerichtet – bitte die neue schema.sql ausführen.</div>`; return; }
  (data || []).forEach((p) => profiles.set(p.id, p));
  try {
    room = await openRoom({ sb, game: "crash", me: ME, hasProfile: () => profiles.has(ME), onChange: render, hostStep, tickMs: 200 });
  } catch (e) {
    console.error(e);
    $("#crControls").innerHTML = `<div class="ctl-msg">Crash ist noch nicht eingerichtet – bitte die neue schema.sql ausführen.</div>`;
    return;
  }
  let lastRound = null;
  setInterval(() => {
    if (room.state.round !== lastRound) { if (lastRound !== null) refreshProfiles(); lastRound = room.state.round; }
    render();
  }, 500);
  sb.channel("cr-profiles").on("postgres_changes", { event: "*", schema: "public", table: "profiles" }, (p) => { if (p.new?.id) { profiles.set(p.new.id, p.new); render(); } }).subscribe();
  render();
  requestAnimationFrame(drawScene);
})();
