// Blackjack: ein Tisch für alle, 5 Plätze. Den Dealer spielt automatisch der Browser
// eines sitzenden Spielers ("Host"). Fällt er weg, übernimmt der nächste.
import { getSupabase, supabaseConfigured, toast, escapeHtml } from "./common.js";
import { createLocalClient } from "./localdb.js";
import { myId, localName, localFlair, avatarHtml, nameHtml, euro, leaderboardHtml, FLAIRS } from "./profile.js";
import { TIP, payTip, currentThanks } from "./casino.js";

/* ═════════════ Einstellungen ═════════════ */
const SEATS = 5;
const CHIPS = [10, 50, 100, 200, 500, 1000];
const DECKS = 6;
const T_BET = 15000;      // Setzzeit ab dem ersten Einsatz
const T_TURN = 20000;     // Bedenkzeit pro Zug
const T_DEALER = 750;     // Tempo des Dealers
const T_RESULT = 6000;    // Ergebnis anzeigen
const STALE_SEAT = 45000; // Platz wird frei, wenn so lange kein Lebenszeichen kam

/* ═════════════ Grundlagen ═════════════ */
const $ = (s) => document.querySelector(s);
const ME = myId();
const online = supabaseConfigured();
let sb = null;
let offset = 0;
const now = () => Date.now() + offset;

let seats = [];             // [{ seat, pid, last_seen }]
const profiles = new Map(); // pid → Profil
let row = null;             // bj_state-Zeile
let S = {};                 // Spielzustand
let lastWrite = 0;
let hostBusy = false;
let pending = false;        // eigene Aktion unterwegs
let localBet = null;        // Einsatz, bevor der Dealer ihn bestätigt
const seenCards = new Set();
const settled = new Set();

const myProfile = () => profiles.get(ME) || null;
const mySeat = () => seats.find((s) => s.pid === ME)?.seat ?? null;
const isHost = () => row?.host === ME && mySeat() !== null;

/* ═════════════ Karten ═════════════ */
const SUITS = { S: "♠", H: "♥", D: "♦", C: "♣" };
const rank = (c) => c[0];
const cardVal = (c) => (c[0] === "A" ? 11 : "TJQK".includes(c[0]) ? 10 : +c[0]);
function handValue(cards) {
  let t = 0, aces = 0;
  for (const c of cards) { t += cardVal(c); if (c[0] === "A") aces++; }
  while (t > 21 && aces) { t -= 10; aces--; }
  return { total: t, soft: aces > 0 && t <= 21 };
}
const isBJ = (cards) => cards.length === 2 && handValue(cards).total === 21;

function newShoe() {
  const cards = [];
  for (let d = 0; d < DECKS; d++) for (const s of "SHDC") for (const r of "A23456789TJQK") cards.push(r + s);
  const rnd = new Uint32Array(cards.length);
  crypto.getRandomValues(rnd);
  for (let i = cards.length - 1; i > 0; i--) { const j = rnd[i] % (i + 1); [cards[i], cards[j]] = [cards[j], cards[i]]; }
  return cards;
}
function draw(st) {
  if (!st.shoe?.length) st.shoe = newShoe();
  return st.shoe.pop();
}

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

  const ok = await refreshAll();
  if (!ok) return;

  sb.channel("bj")
    .on("postgres_changes", { event: "*", schema: "public", table: "bj_state" }, (p) => p.new?.id === "main" && setRow(p.new))
    .on("postgres_changes", { event: "*", schema: "public", table: "bj_seats" }, () => refreshSeats())
    .on("postgres_changes", { event: "*", schema: "public", table: "profiles" }, (p) => { if (p.new?.id) { profiles.set(p.new.id, p.new); render(); } })
    .on("postgres_changes", { event: "INSERT", schema: "public", table: "bj_actions" }, () => { if (isHost()) hostTick(); })
    .subscribe((st) => $("#bjLive").classList.toggle("on", st === "SUBSCRIBED"));

  setInterval(() => { refreshState(); refreshSeats(); }, 3000);
  setInterval(refreshProfiles, 20000);
  setInterval(heartbeat, 15000);
  setInterval(checkHost, 2000);
  setInterval(() => { if (isHost()) hostTick(); }, 500);
  setInterval(renderTimers, 200);
}

async function refreshAll() {
  const [st, se, pr] = await Promise.all([
    sb.from("bj_state").select("*").eq("id", "main").maybeSingle(),
    sb.from("bj_seats").select("*"),
    sb.from("profiles").select("*")
  ]);
  const err = st.error || se.error || pr.error;
  if (err) {
    console.error(err);
    $("#controls").innerHTML = `<div class="ctl-msg">Blackjack ist noch nicht eingerichtet. Bitte die neue <code>schema.sql</code> in Supabase ausführen.</div>`;
    return false;
  }
  seats = se.data || [];
  (pr.data || []).forEach((p) => profiles.set(p.id, p));
  setRow(st.data || { id: "main", host: null, version: 0, state: {} });
  return true;
}
async function refreshState() {
  const { data } = await sb.from("bj_state").select("*").eq("id", "main").maybeSingle();
  if (data) setRow(data);
}
async function refreshSeats() {
  const { data } = await sb.from("bj_seats").select("*");
  if (data) { seats = data; render(); }
}
async function refreshProfiles() {
  const { data } = await sb.from("profiles").select("*");
  if (data) { data.forEach((p) => profiles.set(p.id, p)); render(); }
}

function setRow(r) {
  if (row && r.version < row.version) return;
  row = r;
  const prevRound = S.round;
  S = r.state || {};
  if (S.round !== prevRound) localBet = null;
  if (localBet !== null && S.bets?.[mySeat()]?.amount === localBet) localBet = null;
  pending = false;
  render();
}

async function heartbeat() {
  const seat = mySeat();
  if (seat !== null) await sb.from("bj_seats").update({ seat }).eq("pid", ME);
}

async function checkHost() {
  if (mySeat() === null || !row) return;
  const hostSeated = seats.some((s) => s.pid === row.host);
  const stale = row.updated_at && now() - Date.parse(row.updated_at) > 10000;
  if (!row.host || !hostSeated || (stale && row.host !== ME)) {
    const { data } = await sb.rpc("bj_takeover", { p_id: ME });
    if (data) setRow(data);
  }
}

/* ═════════════ Profil & Platz ═════════════ */

async function ensureProfile() {
  let p = myProfile();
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
  let p = await ensureProfile();
  if (!p) { openNameDialog(seat); return; }
  const { error } = await sb.from("bj_seats").insert({ seat, pid: ME });
  if (error) { toast(String(error.code).startsWith("23") ? "Der Platz ist schon belegt" : "Hinsetzen fehlgeschlagen"); }
  await refreshSeats();
  checkHost();
}

async function leave() {
  const wasHost = row?.host === ME;
  await sb.from("bj_seats").delete().eq("pid", ME);
  if (wasHost) await sb.from("bj_state").update({ host: null }).eq("id", "main").eq("host", ME);
  localBet = null;
  await refreshSeats(); refreshState();
}

/* Namensdialog beim ersten Hinsetzen */
let sitAfterName = null;
let dlgFlair = "";
function openNameDialog(seat) {
  sitAfterName = seat;
  dlgFlair = localFlair();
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

/* ═════════════ Aktionen des Spielers ═════════════ */

async function act(type, amount) {
  const seat = mySeat();
  if (seat === null || !S.round || pending) return;
  if (type !== "bet") pending = true;
  const { error } = await sb.from("bj_actions").insert({ round: S.round, pid: ME, seat, type, amount: amount ?? null });
  if (error) { pending = false; toast("Aktion fehlgeschlagen"); }
  render();
}

function currentBet() {
  const seat = mySeat();
  if (localBet !== null) return localBet;
  return seat !== null && S.bets?.[seat]?.pid === ME ? S.bets[seat].amount : 0;
}

function addChip(v) {
  if (S.phase !== "betting") return;
  const bal = myProfile()?.balance ?? 0;
  const next = currentBet() + v;
  if (next > bal) return toast("So viel hast du nicht 😅");
  localBet = next;
  act("bet", next);
}

/* ═════════════ Dealer (läuft nur beim Host) ═════════════ */

function freshRound(st, t) {
  Object.assign(st, { phase: "betting", round: Math.round(t), deadline: null, bets: {}, ready: {}, hands: [], dealer: null, turn: null, done: [], settle: null });
}

function exposure(st, pid) {
  return (st.hands || []).filter((h) => h.pid === pid).reduce((a, h) => a + h.bet, 0);
}

function nextTurn(st, t) {
  const start = st.turn === null || st.turn === undefined ? 0 : st.turn + 1;
  for (let i = start; i < st.hands.length; i++) {
    const h = st.hands[i];
    if (h.status !== "play") continue;
    if (handValue(h.cards).total === 21) { h.status = "stand"; continue; }
    st.turn = i; st.deadline = t + T_TURN;
    return;
  }
  st.turn = null; st.deadline = null;
  st.phase = "dealer"; st.dealer.hidden = false; st.lastStep = t;
}

function deal(st, t) {
  const order = Object.keys(st.bets).map(Number).sort((a, b) => a - b)
    .filter((seat) => seats.some((s) => s.seat === seat && s.pid === st.bets[seat].pid));
  if (!order.length) { st.bets = {}; st.deadline = null; return; }
  st.shuffled = false;
  if (!st.shoe || st.shoe.length < 60) { st.shoe = newShoe(); st.shuffled = true; }
  st.hands = order.map((seat) => ({ seat, pid: st.bets[seat].pid, cards: [], bet: st.bets[seat].amount, status: "play" }));
  st.dealer = { cards: [], hidden: true };
  for (let r = 0; r < 2; r++) { for (const h of st.hands) h.cards.push(draw(st)); st.dealer.cards.push(draw(st)); }
  for (const h of st.hands) if (isBJ(h.cards)) h.status = "bj";
  st.phase = "playing"; st.turn = null;
  const up = st.dealer.cards[0];
  if ((rank(up) === "A" || cardVal(up) === 10) && isBJ(st.dealer.cards)) { st.dealer.hidden = false; finishRound(st, t); return; }
  nextTurn(st, t);
}

function playerAct(st, h, type, t) {
  const bal = profiles.get(h.pid)?.balance ?? 0;
  if (type === "hit") {
    if (h.splitAces) return;
    h.cards.push(draw(st));
    const tot = handValue(h.cards).total;
    if (tot > 21) { h.status = "bust"; nextTurn(st, t); }
    else if (tot === 21) { h.status = "stand"; nextTurn(st, t); }
    else st.deadline = t + T_TURN;
  } else if (type === "stand") {
    h.status = "stand"; nextTurn(st, t);
  } else if (type === "double") {
    if (h.cards.length !== 2 || h.splitAces || bal < exposure(st, h.pid) + h.bet) return;
    h.bet *= 2; h.doubled = true;
    h.cards.push(draw(st));
    h.status = handValue(h.cards).total > 21 ? "bust" : "stand";
    nextTurn(st, t);
  } else if (type === "split") {
    if (h.cards.length !== 2 || cardVal(h.cards[0]) !== cardVal(h.cards[1])) return;
    if (st.hands.filter((x) => x.seat === h.seat).length > 1) return;
    if (bal < exposure(st, h.pid) + h.bet) return;
    const aces = rank(h.cards[0]) === "A";
    const nh = { seat: h.seat, pid: h.pid, cards: [h.cards.pop()], bet: h.bet, status: "play", split: true };
    h.split = true;
    h.cards.push(draw(st)); nh.cards.push(draw(st));
    st.hands.splice(st.turn + 1, 0, nh);
    if (aces) { h.splitAces = nh.splitAces = true; h.status = nh.status = "stand"; nextTurn(st, t); }
    else if (handValue(h.cards).total === 21) { h.status = "stand"; nextTurn(st, t); }
    else st.deadline = t + T_TURN;
  }
}

function finishRound(st, t) {
  const d = handValue(st.dealer.cards).total;
  const dBJ = isBJ(st.dealer.cards);
  const deltas = {};
  for (const h of st.hands) {
    let res, delta;
    const tot = handValue(h.cards).total;
    if (h.status === "bust") { res = "lose"; delta = -h.bet; }
    else if (h.status === "bj" && !h.split) { if (dBJ) { res = "push"; delta = 0; } else { res = "bj"; delta = Math.floor(h.bet * 1.5); } }
    else if (dBJ) { res = "lose"; delta = -h.bet; }
    else if (d > 21 || tot > d) { res = "win"; delta = h.bet; }
    else if (tot === d) { res = "push"; delta = 0; }
    else { res = "lose"; delta = -h.bet; }
    h.result = res; h.delta = delta;
    deltas[h.pid] = (deltas[h.pid] || 0) + delta;
  }
  st.phase = "result"; st.deadline = t + T_RESULT; st.settle = deltas; st.turn = null; st.dealer.hidden = false;
}

function applyAction(st, a, t) {
  if (a.type === "tip") {
    st.thanks = { name: profiles.get(a.pid)?.name || "Gast", at: t, n: (st.thanks?.n || 0) + 1 };
    return;
  }
  const seated = seats.some((s) => s.seat === a.seat && s.pid === a.pid);
  if (a.type === "bet") {
    if (st.phase !== "betting" || !seated) return;
    const amt = Math.max(0, Math.floor(a.amount || 0));
    const bal = profiles.get(a.pid)?.balance ?? 0;
    if (amt === 0) { delete st.bets[a.seat]; delete st.ready[a.seat]; return; }
    if (amt < 10 || amt > bal) return;
    st.bets[a.seat] = { pid: a.pid, amount: amt };
    delete st.ready[a.seat];
    if (!st.deadline) st.deadline = t + T_BET;
  } else if (a.type === "ready") {
    if (st.phase === "betting" && st.bets[a.seat]?.pid === a.pid) st.ready[a.seat] = true;
  } else if (["hit", "stand", "double", "split"].includes(a.type)) {
    if (st.phase !== "playing" || st.turn === null) return;
    const h = st.hands[st.turn];
    if (h && h.seat === a.seat && h.pid === a.pid) playerAct(st, h, a.type, t);
  }
}

function advance(st, t) {
  let ch = false;
  if (!st.phase) { freshRound(st, t); ch = true; }
  if (st.phase === "betting") {
    for (const seat of Object.keys(st.bets)) {
      if (!seats.some((s) => s.seat === +seat && s.pid === st.bets[seat].pid)) { delete st.bets[seat]; delete st.ready[seat]; ch = true; }
    }
    const n = Object.keys(st.bets).length;
    if (!n && st.deadline) { st.deadline = null; ch = true; }
    const allReady = seats.length > 0 && seats.every((s) => st.bets[s.seat]?.pid === s.pid && st.ready[s.seat]);
    if (n && (allReady || (st.deadline && t >= st.deadline))) { deal(st, t); ch = true; }
  } else if (st.phase === "playing") {
    const h = st.hands[st.turn];
    const gone = h && !seats.some((s) => s.pid === h.pid);
    if ((st.deadline && t >= st.deadline) || gone) { if (h) { h.status = "stand"; h.auto = true; } nextTurn(st, t); ch = true; }
  } else if (st.phase === "dealer") {
    if (t - (st.lastStep || 0) >= T_DEALER) {
      st.lastStep = t;
      const live = st.hands.some((h) => h.status === "stand");
      if (live && handValue(st.dealer.cards).total < 17) st.dealer.cards.push(draw(st));
      else finishRound(st, t);
      ch = true;
    }
  } else if (st.phase === "result") {
    if (t >= st.deadline) { freshRound(st, t); ch = true; }
  }
  return ch;
}

async function hostTick() {
  if (hostBusy || !isHost()) return;
  hostBusy = true;
  try {
    const t = now();
    const st = JSON.parse(JSON.stringify(S || {}));
    let changed = false;
    if (!st.phase) { freshRound(st, t); changed = true; }

    // Verwaiste Plätze räumen
    for (const s of seats) {
      if (s.pid === ME || t - Date.parse(s.last_seen) < STALE_SEAT) continue;
      if (st.hands?.some((h) => h.pid === s.pid && h.status === "play")) continue;
      await sb.from("bj_seats").delete().eq("seat", s.seat).eq("pid", s.pid);
      seats = seats.filter((x) => x !== s);
    }

    const { data: acts } = await sb.from("bj_actions").select("*").eq("round", st.round).order("created_at");
    st.done = st.done || [];
    for (const a of acts || []) {
      if (st.done.includes(a.id)) continue;
      st.done.push(a.id);
      applyAction(st, a, t);
      changed = true;
    }
    if (advance(st, t)) changed = true;

    if (changed || Date.now() - lastWrite > 4000) {
      st.beat = (st.beat || 0) + 1;
      const { data } = await sb.from("bj_state").update({ state: st, version: row.version + 1 })
        .eq("id", "main").eq("version", row.version).eq("host", ME).select().maybeSingle();
      lastWrite = Date.now();
      if (data) setRow(data); else await refreshState();
    }

    if (S.phase === "result" && S.settle && !settled.has(S.round)) {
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

/* ═════════════ Gratis-Geld ═════════════ */

function berlinNow() {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Berlin", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23" }).formatToParts(new Date(now())).map((p) => [p.type, p.value]));
  return { date: `${parts.year}-${parts.month}-${parts.day}`, hour: +parts.hour };
}
const currentPeriod = () => { const b = berlinNow(); return `${b.date}-${b.hour >= 12 ? 2 : 1}`; };

async function claim() {
  const { data } = await sb.rpc("bj_claim", { p_id: ME });
  if (data?.ok) { toast("+1.000 € – viel Glück! 🍀"); burst("+1.000 €"); }
  else toast("Schon abgeholt – nächste Runde um " + (berlinNow().hour >= 12 ? "0:00" : "12:00") + " Uhr");
  refreshProfiles();
}

async function trash() {
  const btn = $("#trash");
  btn.classList.remove("shake"); void btn.offsetWidth; btn.classList.add("shake");
  if (!myProfile()) return toast("Nur Bananenschalen hier. 🍌");
  const { data } = await sb.rpc("bj_trash", { p_id: ME });
  if (data?.ok) { toast("Im Müll lagen 10 €! 🍌💶"); burst("+10 €"); }
  else if (data?.why === "limit") toast("Der Müll ist für heute leer. 🗑️");
  else toast("Nur Bananenschalen hier. 🍌");
  refreshProfiles();
}

let localThanks = null;
async function tip() {
  const p = myProfile();
  if (!p) return toast("Setz dich erst einmal an den Tisch.");
  if (p.balance < TIP) return toast("Für Trinkgeld reicht's gerade nicht 😅");
  if (!(await payTip(sb, ME))) return toast("Trinkgeld hat nicht geklappt");
  localThanks = { name: p.name, at: now(), n: Math.floor(Math.random() * 60) };
  burst("−" + TIP + " €");
  if (S.round) await sb.from("bj_actions").insert({ round: S.round, pid: ME, seat: mySeat() ?? -1, type: "tip", amount: TIP });
  refreshProfiles(); renderTimers();
}

function burst(text) {
  const el = document.createElement("div");
  el.className = "burst"; el.textContent = text;
  $("#wallet").appendChild(el);
  setTimeout(() => el.remove(), 1400);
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

const RESULT_TEXT = { win: "Gewonnen", lose: "Verloren", push: "Unentschieden", bj: "Blackjack!" };
const fmtDelta = (d) => (d > 0 ? "+" : d < 0 ? "−" : "±") + euro(Math.abs(d));

function totalBadge(cards) {
  const v = handValue(cards);
  return v.soft && v.total < 21 ? `${v.total - 10}/${v.total}` : String(v.total);
}

function render() {
  document.body.dataset.cardback = myProfile()?.card_back || "";
  if (!row) return;
  renderDealer();
  renderSeats();
  renderControls();
  renderSide();
  renderTimers();
}

function renderDealer() {
  const d = S.dealer;
  const box = $("#dealerCards");
  if (!d?.cards?.length) { box.innerHTML = ""; $("#dealerTotal").classList.add("hidden"); return; }
  box.innerHTML = d.cards.map((c, i) => cardHtml(c, `${S.round}-d-${i}${d.hidden && i === 1 ? "h" : ""}`, d.hidden && i === 1)).join("");
  const shown = d.hidden ? [d.cards[0]] : d.cards;
  const tot = handValue(shown).total;
  $("#dealerTotal").textContent = !d.hidden && isBJ(d.cards) ? "Blackjack" : tot > 21 ? `${tot} · Bust` : totalBadge(shown);
  $("#dealerTotal").classList.remove("hidden");
}

function renderSeats() {
  const box = $("#seats");
  const mine = mySeat();
  let html = "";
  for (let i = 0; i < SEATS; i++) {
    const s = seats.find((x) => x.seat === i);
    const p = s ? profiles.get(s.pid) || { name: "…" } : null;
    const hands = (S.hands || []).map((h, idx) => ({ h, idx })).filter(({ h }) => h.seat === i);
    const bet = S.phase === "betting" ? (i === mine && localBet !== null ? localBet : S.bets?.[i]?.amount || 0) : 0;
    const ready = S.phase === "betting" && S.ready?.[i];
    const turn = S.phase === "playing" && hands.some(({ idx }) => idx === S.turn);
    html += `<div class="seat${s ? "" : " empty"}${i === mine ? " mine" : ""}${turn ? " turn" : ""}" data-seat="${i}">`;
    html += `<div class="seat-hands">`;
    for (const { h, idx } of hands) {
      const cls = ["hand", idx === S.turn && S.phase === "playing" ? "active" : "", h.result ? "r-" + h.result : ""].join(" ");
      html += `<div class="${cls}">
        <div class="cards">${h.cards.map((c, ci) => cardHtml(c, `${S.round}-${idx}-${h.seat}-${ci}-${c}`)).join("")}</div>
        <div class="hand-meta">
          <span class="tot${h.status === "bust" ? " bust" : ""}">${h.status === "bj" ? "BJ" : totalBadge(h.cards)}</span>
          <span class="chip-stack">${euro(h.bet)}${h.doubled ? " ×2" : ""}</span>
        </div>
        ${h.result ? `<div class="res">${RESULT_TEXT[h.result]} <b>${fmtDelta(h.delta)}</b></div>` : ""}
      </div>`;
    }
    if (!hands.length && bet) html += `<div class="bet-spot"><span class="chip-stack big">${euro(bet)}</span>${ready ? `<span class="ready">bereit</span>` : ""}</div>`;
    html += `</div>`;
    if (s) {
      html += `<div class="seat-player">${avatarHtml(p, "md")}<div class="sp-text"><span class="sp-name">${nameHtml(p)}</span><span class="sp-bal">${euro(p.balance)}</span></div>${row.host === s.pid ? `<span class="dealer-btn" title="Dieser Browser verteilt gerade die Karten">D</span>` : ""}</div>`;
      if (turn) html += `<div class="turn-bar"><i data-deadline></i></div>`;
    } else {
      html += `<button class="sit-btn" data-sit="${i}" ${mine !== null ? "disabled" : ""}>${mine !== null ? "Frei" : "Platz nehmen"}</button>`;
    }
    html += `</div>`;
  }
  box.innerHTML = html;
  box.querySelectorAll("[data-sit]").forEach((b) => (b.onclick = () => sit(+b.dataset.sit)));
}

function renderControls() {
  const box = $("#controls");
  const seat = mySeat();
  const p = myProfile();
  const phase = S.phase || "betting";
  if (seat === null) {
    const full = seats.length >= SEATS;
    box.innerHTML = `<div class="ctl-msg">${full ? "Der Tisch ist voll – du schaust zu." : "Klick auf <b>Platz nehmen</b>, um mitzuspielen."}</div>`;
    return;
  }
  const leaveBtn = `<button class="btn ghost" id="cLeave">Aufstehen</button>`;
  if (phase === "betting") {
    const bet = currentBet();
    const bal = p?.balance ?? 0;
    const ready = S.ready?.[seat];
    box.innerHTML = `
      <div class="ctl-row">
        <div class="ctl-label">Dein Einsatz <b>${euro(bet)}</b></div>
        <div class="bchips">${CHIPS.map((v) => `<button class="bchip c${v}" data-chip="${v}" ${bet + v > bal ? "disabled" : ""}>${v}</button>`).join("")}</div>
      </div>
      <div class="ctl-row">
        <button class="btn" id="cClear" ${bet ? "" : "disabled"}>Löschen</button>
        <button class="btn primary" id="cReady" ${bet && !ready ? "" : "disabled"}>${ready ? "Bereit ✓" : "Fertig"}</button>
        ${leaveBtn}
      </div>
      ${bal < 10 && !bet ? `<div class="ctl-hint">Pleite? Manchmal lohnt es sich, genauer hinzuschauen. 👀</div>` : ""}`;
    box.querySelectorAll("[data-chip]").forEach((b) => (b.onclick = () => addChip(+b.dataset.chip)));
    $("#cClear").onclick = () => { localBet = 0; act("bet", 0); };
    $("#cReady").onclick = () => act("ready");
  } else if (phase === "playing" && S.hands?.[S.turn]?.pid === ME && S.hands[S.turn].seat === seat) {
    const h = S.hands[S.turn];
    const bal = p?.balance ?? 0;
    const exp = S.hands.filter((x) => x.pid === ME).reduce((a, x) => a + x.bet, 0);
    const canDouble = h.cards.length === 2 && !h.splitAces && bal >= exp + h.bet;
    const canSplit = h.cards.length === 2 && cardVal(h.cards[0]) === cardVal(h.cards[1]) && S.hands.filter((x) => x.seat === seat).length < 2 && bal >= exp + h.bet;
    box.innerHTML = `
      <div class="ctl-row"><div class="ctl-label">Du bist dran · <b>${totalBadge(h.cards)}</b></div></div>
      <div class="ctl-row actions">
        <button class="btn primary" data-a="hit" ${h.splitAces || pending ? "disabled" : ""}>Karte</button>
        <button class="btn" data-a="stand" ${pending ? "disabled" : ""}>Halten</button>
        <button class="btn" data-a="double" ${canDouble && !pending ? "" : "disabled"}>Verdoppeln</button>
        <button class="btn" data-a="split" ${canSplit && !pending ? "" : "disabled"}>Teilen</button>
      </div>`;
    box.querySelectorAll("[data-a]").forEach((b) => (b.onclick = () => act(b.dataset.a)));
    return;
  } else {
    const turnH = S.hands?.[S.turn];
    const who = turnH ? profiles.get(turnH.pid)?.name || "…" : "";
    const msg = phase === "playing" ? `${escapeHtml(who)} ist dran …` : phase === "dealer" ? "Der Dealer spielt …" : resultLine();
    box.innerHTML = `<div class="ctl-row"><div class="ctl-msg">${msg}</div>${leaveBtn}</div>`;
  }
  $("#cLeave") && ($("#cLeave").onclick = leave);
}

function resultLine() {
  const mine = (S.hands || []).filter((h) => h.pid === ME);
  if (!mine.length) return "Nächste Runde gleich …";
  const d = mine.reduce((a, h) => a + (h.delta || 0), 0);
  return d > 0 ? `Du gewinnst <b>${euro(d)}</b> 🎉` : d < 0 ? `Du verlierst <b>${euro(-d)}</b>` : "Unentschieden – Einsatz zurück";
}

function renderSide() {
  const p = myProfile();
  const w = $("#wallet");
  const keep = [...w.querySelectorAll(".burst")];
  if (!p) {
    w.innerHTML = `<span class="label">Dein Konto</span><div class="wallet-empty">Setz dich an den Tisch – beim ersten Mal gibt's <b>1.000 €</b>.</div>`;
  } else {
    const canClaim = p.last_claim !== currentPeriod();
    const next = berlinNow().hour >= 12 ? "0:00" : "12:00";
    w.innerHTML = `
      <div class="wallet-top">${avatarHtml(p, "md")}<div class="sp-text"><span class="sp-name">${nameHtml(p)}</span><span class="label">Kontostand</span></div></div>
      <div class="wallet-bal">${euro(p.balance)}</div>
      ${canClaim ? `<button class="btn primary block" id="claimBtn">🎁 1.000 € abholen</button>` : `<div class="wallet-next">Nächste 1.000 € ab ${next} Uhr</div>`}
      <button class="btn ghost block tip-btn" id="tipBtn" ${p.balance < TIP ? "disabled" : ""}>🪙 Croupier ${TIP} € Trinkgeld geben</button>
      <a class="wallet-edit" href="index.html">Profil bearbeiten</a>`;
    $("#tipBtn").onclick = tip;
    if (canClaim) $("#claimBtn").onclick = claim;
  }
  keep.forEach((k) => w.appendChild(k));
  $("#lbList").innerHTML = leaderboardHtml([...profiles.values()], ME, 20);

  const phaseText = { betting: Object.keys(S.bets || {}).length ? "Einsätze bitte" : "Warte auf Einsätze", playing: "Spieler am Zug", dealer: "Dealer spielt", result: "Auszahlung" };
  $("#phase").textContent = seats.length ? phaseText[S.phase] || "" : "Tisch ist frei";
  $("#shoeInfo").textContent = S.shoe ? `${S.shoe.length} Karten im Schuh${S.shuffled && S.phase === "playing" ? " · neu gemischt" : ""}` : "";
}

function renderTimers() {
  const say = currentThanks(S.thanks, localThanks, now());
  const bub = $("#dealerSay");
  bub.textContent = say;
  bub.classList.toggle("show", Boolean(say));
  const dl = S.deadline;
  const total = S.phase === "betting" ? T_BET : S.phase === "playing" ? T_TURN : S.phase === "result" ? T_RESULT : 0;
  const left = dl ? Math.max(0, dl - now()) : 0;
  const frac = dl && total ? Math.min(1, left / total) : 0;
  document.querySelectorAll("[data-deadline]").forEach((el) => (el.style.width = frac * 100 + "%"));
  const cd = $("#countdown");
  if (S.phase === "betting" && dl) { cd.textContent = Math.ceil(left / 1000) + " s"; cd.classList.remove("hidden"); }
  else cd.classList.add("hidden");
}

/* ═════════════ Start ═════════════ */
$("#trash").onclick = trash;
init();
