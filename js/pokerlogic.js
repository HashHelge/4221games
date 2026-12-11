// Texas Hold'em No-Limit: Spielregeln (ohne Oberfläche). Wird vom Host-Browser ausgeführt.
import { bestHand, compare } from "./pokereval.js";

export const SEATS = 6;
export const SB = 10;
export const BB = 20;
export const T_ACT = 25000;     // Bedenkzeit pro Aktion
export const T_SHOW = 7000;     // Showdown anzeigen
export const T_FOLDWIN = 4000;  // alle anderen haben gepasst
export const T_NEXT = 2500;     // Pause, bevor die erste Hand startet
export const T_RUNOUT = 1300;   // Karten aufdecken, wenn alle all-in sind

const canAct = (p) => p && !p.folded && !p.allin;
const live = (p) => p && !p.folded;
const seatsOf = (st) => Object.keys(st.players || {}).map(Number).sort((a, b) => a - b);
export const potTotal = (st) => Object.values(st.players || {}).reduce((a, p) => a + p.total, 0);

function nextSeat(st, from, pred) {
  const list = seatsOf(st);
  for (let k = 1; k <= SEATS; k++) {
    const s = (from + k) % SEATS;
    if (list.includes(s) && pred(st.players[s])) return s;
  }
  return null;
}

export function newDeck() {
  const cards = [];
  for (const s of "SHDC") for (const r of "23456789TJQKA") cards.push(r + s);
  const rnd = new Uint32Array(cards.length);
  crypto.getRandomValues(rnd);
  for (let i = cards.length - 1; i > 0; i--) { const j = rnd[i] % (i + 1); [cards[i], cards[j]] = [cards[j], cards[i]]; }
  return cards;
}

export function toWaiting(st, t) {
  Object.assign(st, { phase: "waiting", round: Math.round(t) * 10 + 2, players: {}, board: [], deck: [], turn: null, deadline: null,
    currentBet: 0, minRaise: BB, result: null, settle: null, runout: false, done: [], nextAt: null });
}

// eligible: [{ seat, pid, balance }] – nur wer mindestens den Big Blind hat
export function startHand(st, eligible, t) {
  const elig = eligible.filter((e) => e.balance >= BB).sort((a, b) => a.seat - b.seat);
  if (elig.length < 2) return false;
  const prev = st.button ?? -1;
  const btn = (elig.find((e) => e.seat > prev) || elig[0]).seat;
  Object.assign(st, { phase: "preflop", round: Math.round(t) * 10 + 1, button: btn, deck: newDeck(), board: [], players: {},
    result: null, settle: null, runout: false, done: [], nextAt: null, currentBet: BB, minRaise: BB });
  for (const e of elig) st.players[e.seat] = { pid: e.pid, start: e.balance, stack: e.balance, bet: 0, total: 0, cards: [], folded: false, allin: false, acted: false, last: "" };
  const heads = elig.length === 2;
  const sb = heads ? btn : nextSeat(st, btn, live);
  const bb = nextSeat(st, sb, live);
  st.sb = sb; st.bb = bb;
  post(st, sb, SB, "Small Blind");
  post(st, bb, BB, "Big Blind");
  for (let r = 0; r < 2; r++) for (const s of seatsOf(st)) st.players[s].cards.push(st.deck.pop());
  st.currentBet = Math.max(...Object.values(st.players).map((p) => p.bet));
  st.turn = null;
  continueFrom(st, bb, t);
  return true;
}

function post(st, seat, amt, label) {
  const p = st.players[seat];
  const a = Math.min(amt, p.stack);
  p.stack -= a; p.bet += a; p.total += a;
  if (!p.stack) p.allin = true;
  p.last = label;
}

export const toCall = (st, seat) => Math.max(0, st.currentBet - (st.players[seat]?.bet || 0));
export const minRaiseTo = (st) => (st.currentBet || 0) + (st.minRaise || BB);
export const maxTo = (st, seat) => { const p = st.players[seat]; return p ? p.bet + p.stack : 0; };

// a: { seat, pid, type: fold|check|call|raise|allin, amount }
export function applyAction(st, a, t) {
  if (!["preflop", "flop", "turn", "river"].includes(st.phase) || st.runout) return false;
  const p = st.players[a.seat];
  if (!p || p.pid !== a.pid || st.turn !== a.seat || !canAct(p)) return false;
  const need = toCall(st, a.seat);
  if (a.type === "fold") {
    p.folded = true; p.last = "Fold";
  } else if (a.type === "check") {
    if (need > 0) return false;
    p.last = "Check";
  } else if (a.type === "call") {
    if (need === 0) { p.last = "Check"; }
    else { const x = Math.min(need, p.stack); p.stack -= x; p.bet += x; p.total += x; if (!p.stack) p.allin = true; p.last = p.allin ? "All-in" : "Call"; }
  } else if (a.type === "raise" || a.type === "allin") {
    const max = p.bet + p.stack;
    let target = a.type === "allin" ? max : Math.min(Math.floor(a.amount || 0), max);
    if (target <= st.currentBet) {
      if (a.type !== "allin" && target !== max) return false;
      const x = p.stack; p.stack = 0; p.bet += x; p.total += x; p.allin = true; p.last = "All-in";
    } else {
      const raiseBy = target - st.currentBet;
      if (raiseBy < st.minRaise && target !== max) return false;
      const x = target - p.bet;
      const wasBet = st.currentBet === 0;
      p.stack -= x; p.bet = target; p.total += x;
      if (!p.stack) p.allin = true;
      if (raiseBy >= st.minRaise) st.minRaise = raiseBy;
      st.currentBet = target;
      for (const s of seatsOf(st)) if (s !== a.seat && canAct(st.players[s])) st.players[s].acted = false;
      p.last = p.allin ? "All-in" : wasBet ? "Bet" : "Raise";
    }
  } else return false;
  p.acted = true;
  continueFrom(st, a.seat, t);
  return true;
}

function continueFrom(st, from, t) {
  const players = Object.values(st.players);
  if (players.filter(live).length === 1) return foldWin(st, t);
  const pending = (p) => canAct(p) && (!p.acted || p.bet < st.currentBet);
  if (!players.some(pending)) return endStreet(st, t);
  st.turn = nextSeat(st, from, pending);
  st.deadline = t + T_ACT;
}

function dealStreet(st) {
  if (st.phase === "preflop") { st.board.push(st.deck.pop(), st.deck.pop(), st.deck.pop()); st.phase = "flop"; }
  else if (st.phase === "flop") { st.board.push(st.deck.pop()); st.phase = "turn"; }
  else if (st.phase === "turn") { st.board.push(st.deck.pop()); st.phase = "river"; }
}

function endStreet(st, t) {
  for (const p of Object.values(st.players)) { p.bet = 0; p.acted = false; if (!p.folded && !p.allin) p.last = ""; }
  st.currentBet = 0; st.minRaise = BB; st.turn = null; st.deadline = null;
  if (st.phase === "river") return showdown(st, t);
  const actors = Object.values(st.players).filter(canAct).length;
  dealStreet(st);
  if (actors <= 1) { st.runout = true; st.lastStep = t; return; }
  st.turn = nextSeat(st, st.button, canAct);
  st.deadline = t + T_ACT;
}

function foldWin(st, t) {
  const seats = seatsOf(st);
  const w = seats.find((s) => live(st.players[s]));
  const pot = potTotal(st);
  const won = { [w]: pot };
  finish(st, won, { winners: [{ seat: w, amount: pot, hand: null }], fold: true, reveal: false }, t + T_FOLDWIN);
}

function showdown(st, t) {
  const seats = seatsOf(st);
  const contenders = seats.filter((s) => live(st.players[s]));
  const hands = {};
  for (const s of contenders) hands[s] = bestHand([...st.players[s].cards, ...st.board]);
  // Töpfe nach Einsatzhöhe (Seitentöpfe bei All-in)
  const levels = [...new Set(seats.map((s) => st.players[s].total).filter((x) => x > 0))].sort((a, b) => a - b);
  const pots = [];
  let prev = 0;
  for (const L of levels) {
    let amount = 0;
    for (const s of seats) { const tt = st.players[s].total; amount += Math.min(tt, L) - Math.min(tt, prev); }
    const elig = contenders.filter((s) => st.players[s].total >= L);
    if (amount > 0) { if (elig.length) pots.push({ amount, elig }); else if (pots.length) pots[pots.length - 1].amount += amount; }
    prev = L;
  }
  const won = {};
  const order = (s) => (s - st.button + SEATS - 1) % SEATS; // erster links vom Button bekommt Rest-Chips
  for (const pot of pots) {
    let best = null, winners = [];
    for (const s of pot.elig) {
      const c = best ? compare(hands[s].score, best) : 1;
      if (c > 0) { best = hands[s].score; winners = [s]; } else if (c === 0) winners.push(s);
    }
    winners.sort((a, b) => order(a) - order(b));
    const share = Math.floor(pot.amount / winners.length);
    let rest = pot.amount - share * winners.length;
    for (const s of winners) { won[s] = (won[s] || 0) + share + (rest > 0 ? 1 : 0); if (rest > 0) rest--; }
  }
  const winners = Object.entries(won).map(([s, amount]) => ({ seat: +s, amount, hand: hands[s].name }));
  const names = Object.fromEntries(Object.entries(hands).map(([s, h]) => [s, h.name]));
  finish(st, won, { winners, fold: false, reveal: true, hands: names, pots: pots.map((p) => p.amount) }, t + T_SHOW);
}

function finish(st, won, result, deadline) {
  const deltas = {};
  for (const s of seatsOf(st)) {
    const p = st.players[s];
    deltas[p.pid] = (deltas[p.pid] || 0) + (won[s] || 0) - p.total;
    p.stack += won[s] || 0;
  }
  st.phase = "showdown"; st.turn = null; st.runout = false;
  st.result = result; st.settle = deltas; st.deadline = deadline;
}

// ctx: { eligible: [{seat,pid,balance}], seated: Set<pid> }
export function advance(st, ctx, t) {
  let ch = false;
  if (!st.phase) { toWaiting(st, t); ch = true; }
  if (st.phase === "waiting") {
    const n = ctx.eligible.filter((e) => e.balance >= BB).length;
    if (n >= 2) {
      if (!st.nextAt) { st.nextAt = t + T_NEXT; ch = true; }
      else if (t >= st.nextAt) { startHand(st, ctx.eligible, t); ch = true; }
    } else if (st.nextAt) { st.nextAt = null; ch = true; }
    return ch;
  }
  if (st.phase === "showdown") {
    if (t >= st.deadline) {
      if (!startHand(st, ctx.eligible, t)) toWaiting(st, t);
      ch = true;
    }
    return ch;
  }
  if (st.runout) {
    if (t - (st.lastStep || 0) >= T_RUNOUT) {
      st.lastStep = t;
      if (st.phase === "river") showdown(st, t); else dealStreet(st);
      ch = true;
    }
    return ch;
  }
  // Wer gegangen ist, passt automatisch
  if (st.turn !== null) {
    const p = st.players[st.turn];
    const gone = p && !ctx.seated.has(p.pid);
    if (gone || (st.deadline && t >= st.deadline)) {
      const type = !gone && toCall(st, st.turn) === 0 ? "check" : "fold";
      applyAction(st, { seat: st.turn, pid: p.pid, type }, t);
      if (p.last === "Fold" && !gone) p.last = "Fold (Zeit)";
      ch = true;
    }
  }
  return ch;
}
