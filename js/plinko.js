// Plinko: 16 Reihen, 17 Felder. Zufall und Auszahlung passieren auf dem Server (plinko_drop).
import { getSupabase, supabaseConfigured, toast } from "./common.js";
import { createLocalClient } from "./localdb.js";
import { myId, euro, leaderboardHtml } from "./profile.js";
import { renderWallet, ensureProfile } from "./wallet.js";

const ROWS = 16;
const MULTS = [16, 9, 2, 1.4, 1.4, 1.2, 1.1, 1, 0.5, 1, 1.1, 1.2, 1.4, 1.4, 2, 9, 16];
const CHIPS = [10, 50, 100, 200, 500, 1000];
const COUNTS = [1, 2, 3, 5, 10];
const ROW_MS = 120;

const $ = (s) => document.querySelector(s);
const ME = myId();
const online = supabaseConfigured();
const profiles = new Map();
let sb;
let bet = 10, count = 1;
let pendingPay = 0;          // Gewinne, deren Kugeln noch fallen
const balls = [];            // fliegende Kugeln
const flashes = [];          // aufleuchtende Stifte
const recent = [];

/* Farben wie im Original: außen rot, Mitte gelb */
function bucketColor(k) {
  const d = Math.abs(k - 8) / 8;
  const g = Math.round(192 * (1 - d)), b = Math.round(63 * d);
  return { bg: `rgb(255,${g},${b})`, shadow: `rgb(${Math.round(170 - 20 * d)},${Math.round(g * 0.62)},${Math.round(b * 0.7)})` };
}
const fmtMult = (m) => String(m).replace(".", ",") + "×";

/* ═════════════ Geometrie ═════════════ */
let G = null;
function layout() {
  const cv = $("#plCanvas");
  const W = cv.clientWidth, H = cv.clientHeight, dpr = window.devicePixelRatio || 1;
  cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
  const s = Math.min(W * 0.92 / (ROWS + 1), H / (ROWS + 0.9));
  G = { W, H, dpr, s, cx: W / 2, top: s * 0.75, pegR: Math.max(2, s * 0.13), ballR: Math.max(3.5, s * 0.27) };
  const bw = Math.max(16, s * 0.88), gap = Math.max(1, s - bw);
  const b = $("#plBuckets");
  b.style.setProperty("--bw", bw + "px");
  b.style.setProperty("--gap", gap + "px");
  b.style.setProperty("--bf", Math.max(8, Math.min(14, bw * 0.3)) + "px");
}
const pegX = (r, j) => G.cx + (j - (r + 2) / 2) * G.s;
const rowY = (r) => G.top + r * G.s;

function buildBuckets() {
  $("#plBuckets").innerHTML = MULTS.map((m, k) => {
    const c = bucketColor(k);
    return `<div class="pl-bucket" data-k="${k}" style="background:${c.bg};--bs:${c.shadow}">${fmtMult(m)}</div>`;
  }).join("");
}

/* ═════════════ Animation ═════════════ */
function ballPos(b, t) {
  const el = t - b.start;
  const restY = (r) => rowY(r) - G.pegR - G.ballR * 0.9;
  if (el < 0) return null;
  // Einfallen bis zum ersten Stift
  const fall = ROW_MS * 1.6;
  if (el < fall) { const u = el / fall; return { x: G.cx, y: restY(0) - G.s * 1.6 * (1 - u * u) }; }
  const seg = Math.floor((el - fall) / ROW_MS);
  const u = ((el - fall) % ROW_MS) / ROW_MS;
  if (seg < ROWS) {
    const d0 = b.offs[seg], d1 = b.offs[seg + 1];
    const x0 = G.cx + d0 * G.s / 2, x1 = G.cx + d1 * G.s / 2;
    const y0 = restY(seg), y1 = seg + 1 < ROWS ? restY(seg + 1) : rowY(ROWS - 1) + G.s * 0.85;
    if (!b.flashed[seg]) { b.flashed[seg] = true; flashes.push({ x: x0, y: rowY(seg), t }); }
    const x = x0 + (x1 - x0) * u + Math.sin(u * Math.PI) * b.jit[seg];
    const y = y0 + (y1 - y0) * u * u - G.s * 0.35 * Math.sin(u * Math.PI) * (1 - u);
    return { x, y };
  }
  return { x: G.cx + b.offs[ROWS] * G.s / 2, y: rowY(ROWS - 1) + G.s * 0.85, done: true };
}

function land(b) {
  b.landed = true;
  pendingPay -= b.payout;
  const el = $(`.pl-bucket[data-k="${b.bucket}"]`);
  if (el) { el.classList.remove("hit"); void el.offsetWidth; el.classList.add("hit"); }
  const pop = document.createElement("div");
  const profit = b.payout - b.bet;
  pop.className = "pl-pop" + (b.mult >= 9 ? " big" : profit > 0 ? " win" : "");
  pop.textContent = (profit >= 0 ? "+" : "−") + euro(Math.abs(profit));
  pop.style.left = ($("#plCanvas").offsetLeft + G.cx + (b.bucket - 8) * G.s) + "px";
  pop.style.top = (G.H - G.s * 0.6) + "px";
  $("#plPops").appendChild(pop);
  setTimeout(() => pop.remove(), 1000);
  recent.unshift(b.mult);
  if (recent.length > 14) recent.pop();
  renderSide();
}

function frame() {
  try {
    const cv = $("#plCanvas");
    if (!G || G.W !== cv.clientWidth) layout();
    const ctx = cv.getContext("2d");
    ctx.setTransform(G.dpr, 0, 0, G.dpr, 0, 0);
    ctx.clearRect(0, 0, G.W, G.H);
    const t = performance.now();
    // Stifte
    ctx.fillStyle = "#fff";
    for (let r = 0; r < ROWS; r++) for (let j = 0; j < r + 3; j++) {
      ctx.beginPath(); ctx.arc(pegX(r, j), rowY(r), G.pegR, 0, Math.PI * 2); ctx.fill();
    }
    // Aufleuchten
    for (let i = flashes.length - 1; i >= 0; i--) {
      const f = flashes[i], a = 1 - (t - f.t) / 260;
      if (a <= 0) { flashes.splice(i, 1); continue; }
      ctx.beginPath(); ctx.arc(f.x, f.y, G.pegR * (1.6 + (1 - a) * 1.4), 0, Math.PI * 2);
      ctx.fillStyle = `rgba(255,255,255,${0.35 * a})`; ctx.fill();
    }
    // Kugeln
    for (let i = balls.length - 1; i >= 0; i--) {
      const b = balls[i];
      const p = ballPos(b, t);
      if (!p) continue;
      if (p.done && !b.landed) land(b);
      if (p.done) { balls.splice(i, 1); continue; }
      const grd = ctx.createRadialGradient(p.x - G.ballR * 0.35, p.y - G.ballR * 0.35, G.ballR * 0.2, p.x, p.y, G.ballR);
      grd.addColorStop(0, "#ff7a9a"); grd.addColorStop(1, "#e8124a");
      ctx.beginPath(); ctx.arc(p.x, p.y, G.ballR, 0, Math.PI * 2); ctx.fillStyle = grd; ctx.fill();
    }
  } catch (e) { console.error(e); }
  requestAnimationFrame(frame);
}

/* ═════════════ Werfen ═════════════ */
let busy = false;
async function drop() {
  if (busy) return;
  const p = await ensureProfile(sb, profiles);
  if (!p) return;
  if (p.balance - pendingPay < bet * count && p.balance < bet * count) return toast("So viel hast du nicht 😅");
  busy = true;
  $("#plDrop").disabled = true;
  try {
    const { data, error } = await sb.rpc("plinko_drop", { p_id: ME, p_bet: bet, p_count: count });
    if (error || !data) { console.error(error); return toast("Wurf hat nicht geklappt – ist die neue schema.sql ausgeführt?"); }
    if (!data.ok) return toast(data.why === "money" ? "So viel hast du nicht 😅" : "Wurf hat nicht geklappt");
    const now = performance.now();
    data.balls.forEach((x, i) => {
      const offs = [0];
      for (const c of x.path) offs.push(offs[offs.length - 1] + (c === "R" ? 1 : -1));
      const jit = Array.from({ length: ROWS }, () => (Math.random() - 0.5) * G.s * 0.12);
      balls.push({ start: now + i * 140, offs, jit, flashed: [], bucket: x.bucket, mult: +x.mult, payout: x.payout, bet, landed: false });
      pendingPay += x.payout;
    });
    profiles.set(ME, { ...profiles.get(ME), balance: data.balance });
    renderSide();
  } finally {
    busy = false;
    $("#plDrop").disabled = false;
  }
}

/* ═════════════ Steuerung & Seitenleiste ═════════════ */
function renderControls() {
  $("#plChips").innerHTML = CHIPS.map((v) => `<button class="bchip c${v}${v === bet ? " sel" : ""}" data-chip="${v}">${v}</button>`).join("");
  $("#plChips").querySelectorAll("[data-chip]").forEach((b) => (b.onclick = () => { bet = +b.dataset.chip; renderControls(); }));
  $("#plCount").innerHTML = COUNTS.map((c) => `<button class="${c === count ? "on" : ""}" data-c="${c}">${c}</button>`).join("");
  $("#plCount").querySelectorAll("[data-c]").forEach((b) => (b.onclick = () => { count = +b.dataset.c; renderControls(); }));
  $("#plBetLabel").textContent = euro(bet) + (count > 1 ? ` × ${count} = ${euro(bet * count)}` : "");
  $("#plDrop").textContent = count === 1 ? "Kugel werfen" : `${count} Kugeln werfen`;
}

function renderSide() {
  const p = profiles.get(ME);
  renderWallet($("#wallet"), p ? { ...p, balance: p.balance - pendingPay } : null, { sb, now: () => Date.now(), refresh: refreshProfiles });
  $("#plRecent").innerHTML = recent.length
    ? recent.map((m) => { const k = MULTS.indexOf(m); const c = bucketColor(k < 0 ? 8 : k); return `<span class="pl-r" style="background:${c.bg}">${fmtMult(m)}</span>`; }).join("")
    : `<span class="lb-empty">Noch keine Kugel geworfen.</span>`;
  $("#lbList").innerHTML = leaderboardHtml([...profiles.values()].filter((x) => x.id !== "practice-bot"), ME, 20);
}

async function refreshProfiles() {
  const { data } = await sb.from("profiles").select("*");
  if (data) { data.forEach((x) => profiles.set(x.id, x)); renderSide(); }
}

$("#plDrop").onclick = drop;
document.addEventListener("keydown", (e) => {
  if (e.key === " " && e.target === document.body) { e.preventDefault(); drop(); }
});
window.addEventListener("resize", () => layout());

(async () => {
  buildBuckets();
  layout();
  renderControls();
  requestAnimationFrame(frame);
  sb = online ? await getSupabase() : createLocalClient();
  if (!online) $("#practice").classList.remove("hidden");
  await refreshProfiles();
  if (online) {
    sb.channel("pl-profiles").on("postgres_changes", { event: "*", schema: "public", table: "profiles" }, (x) => {
      if (x.new?.id && x.new.id !== ME) { profiles.set(x.new.id, x.new); renderSide(); }
    }).subscribe();
  }
  setInterval(refreshProfiles, 20000);
})();
