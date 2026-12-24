// Poker (Texas Hold'em No-Limit): ein Tisch für alle, 6 Plätze. Prinzip wie Blackjack:
// Der Browser eines sitzenden Spielers ("Host") verteilt die Karten, fällt er weg, übernimmt der nächste.
import { getSupabase, supabaseConfigured, toast, escapeHtml } from "./common.js";
import { createLocalClient } from "./localdb.js";
import { myId, localName, localFlair, avatarHtml, nameHtml, euro, leaderboardHtml, FLAIRS } from "./profile.js";
import { TIP, payTip, currentThanks } from "./casino.js";
import * as L from "./pokerlogic.js";
import { bestHand } from "./pokereval.js";

const STALE_SEAT = 45000;
const BOT = "practice-bot"; // nur im Übungsmodus

const $ = (s) => document.querySelector(s);
const ME = myId();
const online = supabaseConfigured();
let sb = null;
let offset = 0;
const now = () => Date.now() + offset;

let seats = [];
const profiles = new Map();
let row = null;
let S = {};
let lastWrite = 0;
let hostBusy = false;
let pendingSig = null;   // Spielsituation, in der zuletzt geklickt wurde
let localThanks = null;
let raiseTo = null;
let leaveArmed = false;
const seenCards = new Set();
const lastHtml = new Map();
// Setzt innerHTML nur, wenn sich der Inhalt wirklich geändert hat
function setHtml(el, html) {
  if (lastHtml.get(el) === html) return false;
  lastHtml.set(el, html);
  el.innerHTML = html;
  return true;
}
const settled = new Set();

const myProfile = () => profiles.get(ME) || null;
const mySeat = () => seats.find((s) => s.pid === ME)?.seat ?? null;
const isHost = () => row?.host === ME && mySeat() !== null;
const inHand = () => ["preflop", "flop", "turn", "river"].includes(S.phase);
const SUITS = { S: "♠", H: "♥", D: "♦", C: "♣" };

/* ═════════════ Verbindung ═════════════ */

async function init() {
  if (online) sb = await getSupabase();
  else { sb = createLocalClient(); $("#practice").classList.remove("hidden"); }
  try {
    const t0 = Date.now();
    const { data } = await sb.rpc("bj_now");
    const t1 = Date.now();
    if (typeof data === "number") offset = Math.round(data - (t0 + t1) / 2);
  } catch { /* lokale Uhr reicht */ }

  if (!(await refreshAll())) return;
  if (!online) await setupPracticeBot();

  sb.channel("pk")
    .on("postgres_changes", { event: "*", schema: "public", table: "pk_state" }, (p) => p.new?.id === "main" && setRow(p.new))
    .on("postgres_changes", { event: "*", schema: "public", table: "pk_seats" }, () => refreshSeats())
    .on("postgres_changes", { event: "*", schema: "public", table: "profiles" }, (p) => { if (p.new?.id) { profiles.set(p.new.id, p.new); render(); } })
    .on("postgres_changes", { event: "INSERT", schema: "public", table: "pk_actions" }, () => { if (isHost()) hostTick(); })
    .subscribe((st) => $("#pkLive").classList.toggle("on", st === "SUBSCRIBED"));

  setInterval(() => { refreshState(); refreshSeats(); }, 3000);
  setInterval(refreshProfiles, 20000);
  setInterval(heartbeat, 15000);
  setInterval(checkHost, 2000);
  setInterval(() => { if (isHost()) hostTick(); }, 500);
  setInterval(renderTimers, 200);
}

async function refreshAll() {
  const [st, se, pr] = await Promise.all([
    sb.from("pk_state").select("*").eq("id", "main").maybeSingle(),
    sb.from("pk_seats").select("*"),
    sb.from("profiles").select("*")
  ]);
  const err = st.error || se.error || pr.error;
  if (err) {
    console.error(err);
    $("#controls").innerHTML = `<div class="ctl-msg">Poker ist noch nicht eingerichtet. Bitte die neue <code>schema.sql</code> in Supabase ausführen.</div>`;
    return false;
  }
  seats = se.data || [];
  (pr.data || []).forEach((p) => profiles.set(p.id, p));
  setRow(st.data || { id: "main", host: null, version: 0, state: {} });
  return true;
}
async function refreshState() { const { data } = await sb.from("pk_state").select("*").eq("id", "main").maybeSingle(); if (data) setRow(data); }
async function refreshSeats() { const { data } = await sb.from("pk_seats").select("*"); if (data) { seats = data; render(); } }
async function refreshProfiles() { const { data } = await sb.from("profiles").select("*"); if (data) { data.forEach((p) => profiles.set(p.id, p)); render(); } }

function setRow(r) {
  if (row && r.version < row.version) return;
  const prevRound = S.round, prevTurn = S.turn;
  row = r;
  S = r.state || {};
  if (S.round !== prevRound || S.turn !== prevTurn) raiseTo = null;
  render();
}

async function heartbeat() {
  const seat = mySeat();
  if (seat !== null) await sb.from("pk_seats").update({ seat }).eq("pid", ME);
}

async function checkHost() {
  if (mySeat() === null || !row) return;
  const hostSeated = seats.some((s) => s.pid === row.host);
  const stale = row.updated_at && now() - Date.parse(row.updated_at) > 10000;
  if (!row.host || row.host === BOT || !hostSeated || (stale && row.host !== ME)) {
    const { data } = await sb.rpc("pk_takeover", { p_id: ME });
    if (data) setRow(data);
  }
}

/* Übungsmodus: ein einfacher Gegner, damit man allein ausprobieren kann */
async function setupPracticeBot() {
  const { data } = await sb.from("profiles").select("*").eq("id", BOT).maybeSingle();
  if (!data) await sb.from("profiles").insert({ id: BOT, name: "Übungs-Bot", flair: "🤖", balance: 5000 });
  else if (data.balance < 200) await sb.from("profiles").update({ balance: 5000 }).eq("id", BOT);
  if (!seats.some((s) => s.pid === BOT)) await sb.from("pk_seats").insert({ seat: 3, pid: BOT });
  await refreshAll();
}
function botDecision(st) {
  const need = L.toCall(st, st.turn);
  const pot = L.potTotal(st);
  const r = Math.random();
  if (need === 0) return r < 0.2 ? { type: "raise", amount: Math.max(L.minRaiseTo(st), Math.round(pot / 2 / 10) * 10) } : { type: "check" };
  if (need <= Math.max(L.BB * 2, pot / 3) || r < 0.4) return { type: "call" };
  return { type: "fold" };
}

/* ═════════════ Profil & Platz ═════════════ */

async function ensureProfile() {
  const p = myProfile();
  if (p) return p;
  const { data } = await sb.from("profiles").select("*").eq("id", ME).maybeSingle();
  if (data) { profiles.set(ME, data); return data; }
  const name = localName();
  if (!name) return null;
  const ins = await sb.from("profiles").insert({ id: ME, name, flair: localFlair() || null }).select().maybeSingle();
  if (ins.data) { profiles.set(ME, ins.data); toast("Willkommen! Du bekommst 1.000 € Startguthaben 🎉"); return ins.data; }
  const again = await sb.from("profiles").select("*").eq("id", ME).maybeSingle();
  if (again.data) profiles.set(ME, again.data);
  return again.data;
}

async function sit(seat) {
  if (mySeat() !== null) return toast("Du sitzt schon am Tisch");
  const p = await ensureProfile();
  if (!p) { openNameDialog(seat); return; }
  const { error } = await sb.from("pk_seats").insert({ seat, pid: ME });
  if (error) toast(String(error.code).startsWith("23") ? "Der Platz ist schon belegt" : "Hinsetzen fehlgeschlagen");
  await refreshSeats();
  checkHost();
}

async function leave() {
  const me = S.players?.[mySeat()];
  if (inHand() && me && !me.folded && !leaveArmed) {
    leaveArmed = true; render();
    setTimeout(() => { leaveArmed = false; render(); }, 3000);
    return;
  }
  leaveArmed = false;
  const wasHost = row?.host === ME;
  await sb.from("pk_seats").delete().eq("pid", ME);
  if (wasHost) await sb.from("pk_state").update({ host: null }).eq("id", "main").eq("host", ME);
  await refreshSeats(); refreshState();
}

let sitAfterName = null;
let dlgFlair = "";
function openNameDialog(seat) {
  sitAfterName = seat; dlgFlair = localFlair();
  $("#ndName").value = localName();
  renderDlgFlairs();
  $("#nameDialog").classList.remove("hidden");
  $("#ndName").focus();
}
function renderDlgFlairs() {
  const box = $("#ndFlairs");
  box.innerHTML = "";
  for (const f of ["", ...FLAIRS.slice(0, 14)]) {
    const b = document.createElement("button");
    b.type = "button"; b.className = "flair-btn" + (dlgFlair === f ? " on" : ""); b.textContent = f || "–";
    b.onclick = () => { dlgFlair = f; renderDlgFlairs(); };
    box.appendChild(b);
  }
}
$("#ndCancel").onclick = () => $("#nameDialog").classList.add("hidden");
$("#nameForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const name = $("#ndName").value.trim().slice(0, 20);
  if (!name) return;
  try { localStorage.setItem("4221-name", name); localStorage.setItem("4221-flair", dlgFlair); } catch { /* egal */ }
  const ins = await sb.from("profiles").insert({ id: ME, name, flair: dlgFlair || null }).select().maybeSingle();
  if (ins.data) { profiles.set(ME, ins.data); toast("Willkommen! Du bekommst 1.000 € Startguthaben 🎉"); }
  else await ensureProfile();
  $("#nameDialog").classList.add("hidden");
  if (sitAfterName !== null) sit(sitAfterName);
});

/* ═════════════ Aktionen ═════════════ */

function turnSig() {
  const p = S.players?.[mySeat()];
  return [S.round, S.phase, S.turn, S.currentBet, p?.bet, p?.last, (S.board || []).length].join("|");
}
const isPending = () => pendingSig !== null && pendingSig === turnSig();

async function act(type, amount) {
  const seat = mySeat();
  if (seat === null || !S.round || isPending()) return;
  pendingSig = turnSig(); render();
  const { error } = await sb.from("pk_actions").insert({ round: S.round, pid: ME, seat, type, amount: amount ?? null });
  if (error) { pendingSig = null; toast("Aktion fehlgeschlagen"); render(); }
}

async function tip() {
  const p = myProfile();
  if (!p) return toast("Setz dich erst einmal an den Tisch.");
  if (p.balance < TIP) return toast("Für Trinkgeld reicht's gerade nicht 😅");
  if (!(await payTip(sb, ME))) return toast("Trinkgeld hat nicht geklappt");
  localThanks = { name: p.name, at: now(), n: Math.floor(Math.random() * 60) };
  burst("−" + TIP + " €");
  if (S.round) await sb.from("pk_actions").insert({ round: S.round, pid: ME, seat: mySeat() ?? -1, type: "tip", amount: TIP });
  refreshProfiles(); renderTimers();
}

function berlinNow() {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Berlin", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23" }).formatToParts(new Date(now())).map((x) => [x.type, x.value]));
  return { date: `${parts.year}-${parts.month}-${parts.day}`, hour: +parts.hour };
}
const currentPeriod = () => { const b = berlinNow(); return `${b.date}-${b.hour >= 12 ? 2 : 1}`; };
async function claim() {
  const { data } = await sb.rpc("bj_claim", { p_id: ME });
  if (data?.ok) { toast("+1.000 € – viel Glück! 🍀"); burst("+1.000 €"); }
  else toast("Schon abgeholt – nächste Runde um " + (berlinNow().hour >= 12 ? "0:00" : "12:00") + " Uhr");
  refreshProfiles();
}

function burst(text) {
  const el = document.createElement("div");
  el.className = "burst"; el.textContent = text;
  $("#wallet").appendChild(el);
  setTimeout(() => el.remove(), 1400);
}

/* ═════════════ Host ═════════════ */

function context() {
  return {
    eligible: seats.map((s) => ({ seat: s.seat, pid: s.pid, balance: profiles.get(s.pid)?.balance ?? 0 })),
    seated: new Set(seats.map((s) => s.pid))
  };
}

async function hostTick() {
  if (hostBusy || !isHost()) return;
  hostBusy = true;
  try {
    const t = now();
    const st = JSON.parse(JSON.stringify(S || {}));
    let changed = false;
    if (!st.phase) { L.toWaiting(st, t); changed = true; }

    for (const s of seats) {
      if (s.pid === ME || s.pid === BOT || t - Date.parse(s.last_seen) < STALE_SEAT) continue;
      const p = st.players?.[s.seat];
      if (p && p.pid === s.pid && !p.folded && ["preflop", "flop", "turn", "river"].includes(st.phase)) continue;
      await sb.from("pk_seats").delete().eq("seat", s.seat).eq("pid", s.pid);
      seats = seats.filter((x) => x !== s);
    }

    const { data: acts } = await sb.from("pk_actions").select("*").eq("round", st.round).order("created_at");
    st.done = st.done || [];
    for (const a of acts || []) {
      if (st.done.includes(a.id)) continue;
      st.done.push(a.id);
      if (a.type === "tip") st.thanks = { name: profiles.get(a.pid)?.name || "Gast", at: t, n: (st.thanks?.n || 0) + 1 };
      else L.applyAction(st, a, t);
      changed = true;
    }

    if (!online && st.turn !== null && st.players?.[st.turn]?.pid === BOT && !st.runout) {
      if (!st.botAt) { st.botAt = t; changed = true; }
      else if (t - st.botAt > 900) { st.botAt = null; L.applyAction(st, { seat: st.turn, pid: BOT, ...botDecision(st) }, t) || L.applyAction(st, { seat: st.turn, pid: BOT, type: "call" }, t); changed = true; }
    }

    if (L.advance(st, context(), t)) changed = true;

    if (changed || Date.now() - lastWrite > 4000) {
      st.beat = (st.beat || 0) + 1;
      const { data } = await sb.from("pk_state").update({ state: st, version: row.version + 1 })
        .eq("id", "main").eq("version", row.version).eq("host", ME).select().maybeSingle();
      lastWrite = Date.now();
      if (data) setRow(data); else await refreshState();
    }

    if (S.phase === "showdown" && S.settle && !settled.has(S.round)) {
      settled.add(S.round);
      await sb.rpc("bj_settle", { p_round: S.round, p_deltas: S.settle });
      refreshProfiles();
    }
  } catch (e) {
    console.error(e);
  } finally {
    hostBusy = false;
  }
}

/* ═════════════ Darstellung ═════════════ */

function cardHtml(c, key, hidden) {
  const isNew = !seenCards.has(key);
  seenCards.add(key);
  if (hidden) return `<div class="pcard back${isNew ? " deal" : ""}"></div>`;
  const red = c[1] === "H" || c[1] === "D";
  const r = c[0] === "T" ? "10" : c[0];
  return `<div class="pcard${red ? " red" : ""}${isNew ? " deal" : ""}"><span class="ci">${r}<i>${SUITS[c[1]]}</i></span><span class="cs">${SUITS[c[1]]}</span></div>`;
}

let reportedHandRound = null;
function reportPokerHand() {
  if (!S || S.phase !== "showdown") return;
  const seat = mySeat(); if (seat == null) return;
  const me = S.players?.[seat];
  if (!me || me.folded || !(me.cards?.length) || !(S.board?.length >= 5)) return;
  if (reportedHandRound === S.round) return;
  reportedHandRound = S.round;
  try { const rank = bestHand([...me.cards, ...S.board]).score[0] + 1; sb.rpc("stat_poker_hand", { p_id: ME, p_rank: rank }); } catch { /* egal */ }
}

function render() {
  document.body.dataset.cardback = myProfile()?.card_back || "";
  reportPokerHand();
  if (!row) return;
  renderBoard();
  renderSeats();
  renderControls();
  renderSide();
  renderTimers();
}

function renderBoard() {
  const board = S.board || [];
  let html = "";
  for (let i = 0; i < 5; i++) html += board[i] ? cardHtml(board[i], `${S.round}-b-${i}-${board[i]}`) : `<div class="pcard slot"></div>`;
  setHtml($("#board"), html);
  const pot = L.potTotal(S);
  $("#pot").textContent = pot ? "Pot " + euro(pot) : "";
  const res = S.phase === "showdown" ? S.result : null;
  let msg = "";
  if (res) {
    msg = res.winners.map((w) => {
      const p = profiles.get(S.players[w.seat]?.pid);
      return `${escapeHtml(p?.name || "?")} gewinnt ${euro(w.amount)}${w.hand ? " mit " + escapeHtml(w.hand) : ""}`;
    }).join(" · ");
  }
  $("#resultMsg").innerHTML = msg;
  $("#resultMsg").classList.toggle("hidden", !msg);
  const phaseText = { waiting: seats.length < 2 ? "Warte auf Spieler" : "Gleich geht's los", preflop: "Pre-Flop", flop: "Flop", turn: "Turn", river: "River", showdown: "Showdown" };
  $("#phase").textContent = phaseText[S.phase] || "";
}

function renderSeats() {
  const box = $("#seats");
  const mine = mySeat();
  const res = S.phase === "showdown" ? S.result : null;
  let html = "";
  for (let i = 0; i < L.SEATS; i++) {
    const s = seats.find((x) => x.seat === i);
    const prof = s ? profiles.get(s.pid) || { name: "…" } : null;
    const p = S.players?.[i];
    const inThis = p && s && p.pid === s.pid;
    const turn = S.turn === i && inHand();
    const win = res?.winners.find((w) => w.seat === i);
    const cls = ["pseat", "pos" + i, s ? "" : "empty", i === mine ? "mine" : "", turn ? "turn" : "", p?.folded ? "folded" : "", win ? "winner" : ""].join(" ");
    html += `<div class="${cls}" data-seat="${i}">`;
    if (s) {
      if (p) {
        const show = i === mine || (res?.reveal && !p.folded);
        html += `<div class="hole">${p.cards.map((c, ci) => cardHtml(c, `${S.round}-${i}-${ci}${show ? "" : "h"}`, !show)).join("")}</div>`;
      } else html += `<div class="hole"></div>`;
      const stack = p && inThis && S.phase !== "showdown" ? p.stack : prof.balance;
      html += `<div class="seat-player">${avatarHtml(prof, "md")}<div class="sp-text"><span class="sp-name">${nameHtml(prof)}</span><span class="sp-bal">${euro(stack)}</span></div>`;
      if (S.button === i && S.phase !== "waiting") html += `<span class="btn-chip" title="Dealer-Button">D</span>`;
      html += `</div>`;
      const tags = [];
      if (p?.last) tags.push(`<span class="act-tag${p.last.startsWith("Fold") ? " fold" : p.last === "All-in" ? " allin" : ""}">${escapeHtml(p.last)}</span>`);
      if (p?.bet) tags.push(`<span class="chip-stack">${euro(p.bet)}</span>`);
      if (win) tags.push(`<span class="win-tag">+${euro(win.amount)}${win.hand ? " · " + escapeHtml(win.hand) : ""}</span>`);
      else if (res?.reveal && p && !p.folded && res.hands?.[i]) tags.push(`<span class="act-tag">${escapeHtml(res.hands[i])}</span>`);
      html += `<div class="seat-tags">${tags.join("")}</div>`;
      if (turn) html += `<div class="turn-bar"><i data-deadline></i></div>`;
    } else {
      html += `<button class="sit-btn" data-sit="${i}" ${mine !== null ? "disabled" : ""}>${mine !== null ? "Frei" : "Platz nehmen"}</button>`;
    }
    html += `</div>`;
  }
  if (setHtml(box, html)) box.querySelectorAll("[data-sit]").forEach((b) => (b.onclick = () => sit(+b.dataset.sit)));
}

function renderControls() {
  const box = $("#controls");
  const seat = mySeat();
  const prof = myProfile();
  if (seat === null) {
    box.innerHTML = `<div class="ctl-msg">${seats.length >= L.SEATS ? "Der Tisch ist voll – du schaust zu." : "Klick auf <b>Platz nehmen</b>, um mitzuspielen. Es geht los, sobald zwei am Tisch sitzen."}</div>`;
    return;
  }
  const leaveBtn = `<button class="btn ${leaveArmed ? "danger" : "ghost"}" id="cLeave">${leaveArmed ? "Wirklich? Hand wird gepasst" : "Aufstehen"}</button>`;
  const p = S.players?.[seat];
  const mineInHand = p && p.pid === ME;

  if (inHand() && mineInHand && S.turn === seat && !S.runout) {
    const need = L.toCall(S, seat);
    const max = L.maxTo(S, seat);
    const minTo = Math.min(L.minRaiseTo(S), max);
    const canRaise = max > S.currentBet;
    const pot = L.potTotal(S);
    if (raiseTo === null || raiseTo < minTo || raiseTo > max) raiseTo = minTo;
    const preset = (x) => Math.max(minTo, Math.min(max, Math.round(x / 10) * 10));
    const betWord = S.currentBet === 0 ? "Setzen" : "Erhöhen auf";
    box.innerHTML = `
      <div class="ctl-row"><div class="ctl-label">Du bist dran${need ? ` · <b>${euro(need)}</b> zum Mitgehen` : ""}</div></div>
      <div class="ctl-row actions">
        <button class="btn" data-a="fold" ${isPending() ? "disabled" : ""}>Passen</button>
        <button class="btn" data-a="${need ? "call" : "check"}" ${isPending() ? "disabled" : ""}>${need ? (need >= p.stack ? "All-in " + euro(p.stack) : "Mitgehen " + euro(need)) : "Checken"}</button>
        ${canRaise ? `<button class="btn primary" id="cRaise" ${isPending() ? "disabled" : ""}>${raiseTo >= max ? "All-in " + euro(max) : betWord + " " + euro(raiseTo)}</button>` : ""}
      </div>
      ${canRaise && max > minTo ? `
      <div class="ctl-row raise-row">
        <input type="range" id="cSlider" min="${minTo}" max="${max}" step="10" value="${raiseTo}" aria-label="Betrag">
        <div class="presets">
          <button class="btn ghost" data-p="${minTo}">Min</button>
          <button class="btn ghost" data-p="${preset(S.currentBet + (pot + need) / 2)}">½ Pot</button>
          <button class="btn ghost" data-p="${preset(S.currentBet + pot + need)}">Pot</button>
          <button class="btn ghost" data-p="${max}">All-in</button>
        </div>
      </div>` : ""}`;
    box.querySelectorAll("[data-a]").forEach((b) => (b.onclick = () => act(b.dataset.a)));
    $("#cRaise") && ($("#cRaise").onclick = () => act(raiseTo >= max ? "allin" : "raise", raiseTo));
    const sl = $("#cSlider");
    if (sl) sl.oninput = () => { raiseTo = +sl.value; $("#cRaise").textContent = raiseTo >= max ? "All-in " + euro(max) : betWord + " " + euro(raiseTo); };
    box.querySelectorAll("[data-p]").forEach((b) => (b.onclick = () => { raiseTo = +b.dataset.p; renderControls(); }));
    return;
  }

  let msg;
  if (S.phase === "waiting" || !S.phase) {
    const n = seats.filter((s) => (profiles.get(s.pid)?.balance ?? 0) >= L.BB).length;
    msg = n < 2 ? "Warte auf einen zweiten Spieler …" : "Die nächste Hand startet gleich …";
  } else if (!mineInHand) {
    msg = (prof?.balance ?? 0) < L.BB ? `Für eine Hand brauchst du mindestens ${euro(L.BB)} (Big Blind).` : "Du bist ab der nächsten Hand dabei.";
  } else if (p.folded) msg = "Du hast gepasst. Nächste Hand gleich.";
  else if (S.phase === "showdown") msg = resultLine(seat);
  else if (S.runout) msg = "Alle sind all-in – die Karten werden aufgedeckt …";
  else msg = `${escapeHtml(profiles.get(S.players?.[S.turn]?.pid)?.name || "…")} ist dran …`;
  box.innerHTML = `<div class="ctl-row"><div class="ctl-msg">${msg}</div>${leaveBtn}</div>`;
  $("#cLeave").onclick = leave;
}

function resultLine(seat) {
  const d = S.settle?.[ME] ?? 0;
  return d > 0 ? `Du gewinnst <b>${euro(d)}</b> 🎉` : d < 0 ? `Du verlierst <b>${euro(-d)}</b>` : "Plus minus null.";
}

function renderSide() {
  const p = myProfile();
  const w = $("#wallet");
  const keep = [...w.querySelectorAll(".burst")];
  if (!p) {
    w.innerHTML = `<span class="label">Dein Konto</span><div class="wallet-empty">Setz dich an den Tisch – beim ersten Mal gibt's <b>1.000 €</b>. Das Geld ist dasselbe wie beim Blackjack.</div>`;
  } else {
    w.innerHTML = `
      <div class="wallet-top">${avatarHtml(p, "md")}<div class="sp-text"><span class="sp-name">${nameHtml(p)}</span><span class="label">Kontostand</span></div></div>
      <div class="wallet-bal">${euro(p.balance)}</div>
      ${p.last_claim !== currentPeriod() ? `<button class="btn primary block" id="claimBtn">🎁 1.000 € abholen</button>` : `<div class="wallet-next">Nächste 1.000 € ab ${berlinNow().hour >= 12 ? "0:00" : "12:00"} Uhr</div>`}
      <div class="wallet-next">Blinds ${euro(L.SB)} / ${euro(L.BB)} · du spielst mit deinem Kontostand</div>
      <button class="btn ghost block tip-btn" id="tipBtn" ${p.balance < TIP ? "disabled" : ""}>🪙 Croupier ${TIP} € Trinkgeld geben</button>
      <a class="wallet-edit" href="index.html">Profil bearbeiten</a>`;
    $("#tipBtn").onclick = tip;
    $("#claimBtn") && ($("#claimBtn").onclick = claim);
  }
  keep.forEach((k) => w.appendChild(k));
  $("#lbList").innerHTML = leaderboardHtml([...profiles.values()].filter((x) => x.id !== BOT), ME, 20);
}

function renderTimers() {
  const dl = S.deadline;
  const left = dl ? Math.max(0, dl - now()) : 0;
  const frac = dl && inHand() ? Math.min(1, left / L.T_ACT) : 0;
  document.querySelectorAll("[data-deadline]").forEach((el) => (el.style.width = frac * 100 + "%"));
  const cd = $("#countdown");
  if (inHand() && S.turn !== null && dl) { cd.textContent = Math.ceil(left / 1000) + " s"; cd.classList.remove("hidden"); }
  else cd.classList.add("hidden");
  const say = currentThanks(S.thanks, localThanks, now());
  const bub = $("#dealerSay");
  bub.textContent = say;
  bub.classList.toggle("show", Boolean(say));
}

/* ═════════════ Start ═════════════ */
init();
