// Übungsmodus ohne Supabase: eine kleine Datenbank im Browser mit derselben Bedienung.
// Nur für Blackjack, wenn keine Online-Verbindung eingerichtet ist. Daten bleiben auf diesem Gerät.

const KEY = "4221-localdb";
const PK = { profiles: ["id"], site_config: ["id"], bj_seats: ["seat"], bj_state: ["id"], bj_actions: ["id"], bj_payouts: ["round", "pid"], pk_seats: ["seat"], pk_state: ["id"], pk_actions: ["id"],
  casino_state: ["id"], casino_present: ["game", "pid"], casino_actions: ["id"], duel_games: ["id"], game_rewards: ["ref", "pid"], inventory: ["pid","kind","item"], shop_items: ["kind","item"], player_stats: ["pid"] };
const SEATS_T = ["bj_seats", "pk_seats"];
const iso = () => new Date().toISOString();
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2) + Date.now().toString(36));

function berlin(d = new Date()) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Berlin", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23" }).formatToParts(d).map((p) => [p.type, p.value]));
  return { date: `${parts.year}-${parts.month}-${parts.day}`, hour: +parts.hour };
}
const period = () => { const b = berlin(); return `${b.date}-${b.hour >= 12 ? 2 : 1}`; };

let db = { profiles: [], bj_seats: [], bj_state: [{ id: "main", host: null, version: 0, state: {}, updated_at: iso() }], bj_actions: [], bj_payouts: [],
  pk_seats: [], pk_state: [{ id: "main", host: null, version: 0, state: {}, updated_at: iso() }], pk_actions: [],
  casino_state: ["roulette", "crash"].map((id) => ({ id, host: null, version: 0, state: {}, updated_at: iso() })), casino_present: [], casino_actions: [], duel_games: [], game_rewards: [], inventory: [], site_config: [], player_stats: [],
  shop_items: [
    ["flair","krone",5000,"👑"],["flair","diamant",4000,"💎"],["flair","pokal",3000,"🏆"],["flair","drache",4500,"🐉"],["flair","einhorn",3500,"🦄"],["flair","dreizack",2500,"🔱"],["flair","lilie",2500,"⚜️"],["flair","geldsack",2000,"💰"],["flair","flamme",1500,"🔥"],["flair","eis",1200,"🧊"],["flair","stern",1000,"⭐"],["flair","zylinder",1800,"🎩"],
    ["frame","bronze",5000,null],["frame","silver",10000,null],["frame","gold",20000,null],["frame","platin",50000,null],
    ["cardback","green",2500,null],["cardback","navy",2500,null],["cardback","red",2500,null],["cardback","carbon",2500,null],["cardback","lvm",10000,null],
    ["board","green",2500,null],["board","wood",2500,null],["board","blue",2500,null],["board","gray",2500,null],["board","lvm",10000,null],
    ["ticker","day",25000,null]
  ].map(([kind,item,price,glyph]) => ({ kind, item, price, glyph })) };
try { const saved = JSON.parse(localStorage.getItem(KEY)); if (saved?.profiles) db.profiles = saved.profiles; } catch { /* egal */ }
const persist = () => { try { localStorage.setItem(KEY, JSON.stringify({ profiles: db.profiles })); } catch { /* egal */ } };

const listeners = [];
function emit(table, type, row) {
  for (const l of listeners) {
    if (l.table !== table || (l.event !== "*" && l.event !== type)) continue;
    if (l.filter) { const [c, v] = l.filter.split("=eq."); if (String(row[c]) !== v) continue; }
    setTimeout(() => l.cb({ new: { ...row }, eventType: type }), 0);
  }
}

function defaults(t) {
  if (t === "profiles") return { flair: null, avatar: null, balance: 1000, last_claim: period(), trash_day: null, trash_count: 0, frame: "", card_back: "", chess_board: "", banner_until: null, title: "", is_admin: false, created_at: iso(), updated_at: iso() };
  if (SEATS_T.includes(t)) return { sat_at: iso(), last_seen: iso() };
  if (t === "bj_actions" || t === "pk_actions" || t === "casino_actions") return { id: uid(), created_at: iso(), data: null };
  if (t === "casino_present") return { last_seen: iso() };
  if (t === "duel_games") return { version: 0, finished: false, state: {}, created_at: iso(), updated_at: iso() };
  return {};
}
const clone = (x) => JSON.parse(JSON.stringify(x));

class Q {
  constructor(t) { this.t = t; this.op = "select"; this.f = []; }
  select() { if (this.op !== "select") this.ret = true; return this; }
  insert(p) { this.op = "insert"; this.p = p; return this; }
  update(p) { this.op = "update"; this.p = p; return this; }
  delete() { this.op = "delete"; return this; }
  upsert(p) { this.op = "upsert"; this.p = p; return this; }
  eq(c, v) { this.f.push([c, v]); return this; }
  is(c, v) { this.f.push([c, v]); return this; }
  order(c, o) { this.o = [c, o?.ascending !== false]; return this; }
  limit(n) { this.l = n; return this; }
  maybeSingle() { this.single = true; return this; }
  then(res, rej) { return Promise.resolve().then(() => this.run()).then(res, rej); }
  run() {
    const T = db[this.t], m = (r) => this.f.every(([c, v]) => r[c] === v || (v === null && r[c] == null));
    let rows;
    if (this.op === "select") {
      rows = T.filter(m).map(clone);
      if (this.o) rows.sort((a, b) => (a[this.o[0]] > b[this.o[0]] ? 1 : -1) * (this.o[1] ? 1 : -1));
      if (this.l) rows = rows.slice(0, this.l);
    } else if (this.op === "insert") {
      const row = { ...defaults(this.t), ...this.p };
      const dup = T.some((r) => PK[this.t].every((k) => r[k] === row[k])) || (SEATS_T.includes(this.t) && T.some((r) => r.pid === row.pid));
      if (dup) return { data: null, error: { code: "23505", message: "duplicate" } };
      T.push(row); rows = [clone(row)]; emit(this.t, "INSERT", row);
    } else if (this.op === "upsert") {
      const ex = T.find((r) => PK[this.t].every((k) => r[k] === this.p[k]));
      if (ex) { Object.assign(ex, this.p); if (this.t === "casino_present") ex.last_seen = iso(); rows = [clone(ex)]; emit(this.t, "UPDATE", ex); }
      else { const row = { ...defaults(this.t), ...this.p }; T.push(row); rows = [clone(row)]; emit(this.t, "INSERT", row); }
    } else if (this.op === "update") {
      rows = [];
      for (const r of T.filter(m)) {
        Object.assign(r, this.p);
        if (SEATS_T.includes(this.t) || this.t === "casino_present") r.last_seen = iso(); else r.updated_at = iso();
        rows.push(clone(r)); emit(this.t, "UPDATE", r);
      }
    } else {
      rows = T.filter(m).map(clone);
      db[this.t] = T.filter((r) => !m(r));
      rows.forEach((r) => emit(this.t, "DELETE", r));
    }
    if (this.t === "profiles" && this.op !== "select") persist();
    return { data: this.single ? rows[0] ?? null : rows, error: null };
  }
}

function rpc(name, a = {}) {
  const st = db.bj_state[0];
  const prof = (id) => db.profiles.find((p) => p.id === id);
  const statRow = (pid) => { let r = db.player_stats.find((x) => x.pid === pid); if (!r) { r = { pid, data: {} }; db.player_stats.push(r); } return r; };
  const bump = (pid, k, inc) => { const r = statRow(pid); r.data[k] = (r.data[k] || 0) + inc; };
  const smax = (pid, k, v) => { const r = statRow(pid); r.data[k] = Math.max(r.data[k] || 0, v); };
  const touchProfile = (p) => { p.updated_at = iso(); emit("profiles", "UPDATE", p); persist(); };
  let data = null;
  if (name === "bj_now") data = Date.now();
  else if (name === "pk_takeover") {
    const ps = db.pk_state[0];
    const seated = (id) => db.pk_seats.some((s) => s.pid === id);
    if (seated(a.p_id) && (!ps.host || ps.host === a.p_id || !seated(ps.host) || Date.now() - Date.parse(ps.updated_at) > 10000)) {
      ps.host = a.p_id; ps.version++; ps.updated_at = iso(); emit("pk_state", "UPDATE", ps);
    }
    data = clone(ps);
  } else if (name === "casino_takeover") {
    const cs = db.casino_state.find((x) => x.id === a.p_game);
    const here = (id) => db.casino_present.some((x) => x.game === a.p_game && x.pid === id && Date.now() - Date.parse(x.last_seen) < 30000);
    if (cs && here(a.p_id) && (!cs.host || cs.host === a.p_id || !here(cs.host) || Date.now() - Date.parse(cs.updated_at) > 10000)) {
      cs.host = a.p_id; cs.version++; cs.updated_at = iso(); emit("casino_state", "UPDATE", cs);
    }
    data = cs ? clone(cs) : null;
  } else if (name === "plinko_drop") {
    const M = [16, 9, 2, 1.4, 1.4, 1.2, 1.1, 1, 0.5, 1, 1.1, 1.2, 1.4, 1.4, 2, 9, 16];
    const p = prof(a.p_id);
    if (![10, 50, 100, 200, 500, 1000].includes(a.p_bet) || !(a.p_count >= 1 && a.p_count <= 10)) data = { ok: false, why: "input" };
    else if (!p) data = { ok: false, why: "profile" };
    else if (p.balance < a.p_bet * a.p_count) data = { ok: false, why: "money" };
    else {
      const balls = [];
      let total = 0;
      for (let i = 0; i < a.p_count; i++) {
        let path = "", k = 0;
        for (let r = 0; r < 16; r++) { if (Math.random() < 0.5) path += "L"; else { path += "R"; k++; } }
        const pay = Math.floor(a.p_bet * M[k]);
        total += pay;
        balls.push({ path, bucket: k, mult: M[k], payout: pay });
      }
      p.balance = p.balance - a.p_bet * a.p_count + total; touchProfile(p);
      bump(a.p_id, "plinko_balls", a.p_count);
      smax(a.p_id, "plinko_bestmult", Math.max(...balls.map((b) => b.mult)));
      if (total > a.p_bet * a.p_count) bump(a.p_id, "plinko_won", total - a.p_bet * a.p_count);
      data = { ok: true, balance: p.balance, balls };
    }
  } else if (name === "game_reward") {
    const amt = { win: 250, lose: 100, draw: 175 }[a.p_result] || 0;
    const p = prof(a.p_id), today = berlin().date, lim = a.p_game === "imposter" ? 20 : 10;
    const used = db.game_rewards.filter((x) => x.pid === a.p_id && x.game === a.p_game && x.day === today).length;
    if (!amt) data = { ok: false, why: "input" };
    else if (!p) data = { ok: false, why: "profile" };
    else if (used >= lim) data = { ok: false, why: "limit", limit: lim };
    else if (db.game_rewards.some((x) => x.ref === a.p_ref && x.pid === a.p_id)) data = { ok: false, why: "done" };
    else { db.game_rewards.push({ ref: a.p_ref, pid: a.p_id, game: a.p_game, amount: amt, day: today }); p.balance += amt; touchProfile(p); data = { ok: true, amount: amt, balance: p.balance, left: lim - used - 1 }; }
  } else if (name === "game_payout") {
    // Spiegel von public.game_payout in schema.sql
    const today = berlin().date, lim = a.p_game === "imposter" ? 20 : 10, players = [];
    for (const x of a.p_players || []) {
      let amt = { win: 250, lose: 100, draw: 175 }[x.result] || 0;
      if (!x.pid || !amt) continue;
      const old = db.game_rewards.find((r) => r.ref === a.p_ref && r.pid === x.pid);
      let why = "paid", created = false;
      if (old) amt = old.amount;
      else {
        let p = prof(x.pid);
        if (!p) { p = { id: x.pid, name: String(x.name || "").trim().slice(0, 24) || "Spieler", ...defaults("profiles") }; db.profiles.push(p); emit("profiles", "INSERT", p); persist(); created = true; }
        const used = db.game_rewards.filter((r) => r.pid === x.pid && r.game === a.p_game && r.day === today).length;
        if (used >= lim) { why = "limit"; amt = 0; }
        else { db.game_rewards.push({ ref: a.p_ref, pid: x.pid, game: a.p_game, amount: amt, day: today }); p.balance += amt; touchProfile(p); bump(x.pid, a.p_game + "_games", 1); if (x.result === "win") bump(x.pid, a.p_game + "_wins", 1); }
      }
      players.push({ pid: x.pid, name: x.name, result: x.result, amount: amt, why, new: created });
    }
    data = { ok: true, limit: lim, players };
  } else if (name === "shop_buy") {
    const it = db.shop_items.find((x) => x.kind === a.p_kind && x.item === a.p_item);
    const frank = (f) => ({ bronze: 1, silver: 2, gold: 3, platin: 4 }[f] || 0);
    if (!it) data = { ok: false, why: "unbekannt" };
    else {
      const p = prof(a.p_id);
      const ownsIt = db.inventory.some((x) => x.pid === a.p_id && x.kind === a.p_kind && x.item === a.p_item);
      if (a.p_kind !== "ticker" && ownsIt) data = { ok: false, why: "besitz" };
      else if (a.p_kind === "frame" && frank(a.p_item) > 1 && !db.inventory.some((x) => x.pid === a.p_id && x.kind === "frame" && frank(x.item) === frank(a.p_item) - 1)) data = { ok: false, why: "reihenfolge" };
      else if (!p) data = { ok: false, why: "profil" };
      else if (p.balance < it.price) data = { ok: false, why: "geld", fehlt: it.price - p.balance };
      else {
        p.balance -= it.price;
        if (a.p_kind === "ticker") { const base = p.banner_until && new Date(p.banner_until) > new Date() ? new Date(p.banner_until) : new Date(); p.banner_until = new Date(base.getTime() + 864e5).toISOString(); }
        else { db.inventory.push({ pid: a.p_id, kind: a.p_kind, item: a.p_item, created_at: iso() }); }
        touchProfile(p);
        data = { ok: true, balance: p.balance };
      }
    }
  } else if (name === "shop_equip") {
    const owns = a.p_item === "" || db.inventory.some((x) => x.pid === a.p_id && x.kind === a.p_kind && x.item === a.p_item);
    const p = prof(a.p_id);
    if (!owns) data = { ok: false, why: "besitz" };
    else if (!p) data = { ok: false, why: "profil" };
    else {
      if (a.p_kind === "flair") p.flair = a.p_item === "" ? null : (db.shop_items.find((x) => x.kind === "flair" && x.item === a.p_item)?.glyph || null);
      else if (a.p_kind === "frame") p.frame = a.p_item;
      else if (a.p_kind === "cardback") p.card_back = a.p_item;
      else if (a.p_kind === "board") p.chess_board = a.p_item;
      touchProfile(p);
      data = { ok: true };
    }
  } else if (name === "banner_user_set") {
    const p = prof(a.p_id);
    if (!p || !p.banner_until || new Date(p.banner_until) < new Date()) data = { ok: false, why: "kein_pass" };
    else { const cfg = db.site_config[0] || (db.site_config.push({ id: 1, banner: "", snow: true }), db.site_config[0]); cfg.banner = (a.p_text || "").slice(0, 400); data = { ok: true }; }
  } else if (name === "casino_tip") {
    const p = prof(a.p_id);
    if (p && p.balance >= 50) { p.balance -= 50; touchProfile(p); data = { ok: true, balance: p.balance }; } else data = { ok: false };
  }
  else if (name === "bj_takeover") {
    const seated = (id) => db.bj_seats.some((s) => s.pid === id);
    if (seated(a.p_id) && (!st.host || st.host === a.p_id || !seated(st.host) || Date.now() - Date.parse(st.updated_at) > 10000)) {
      st.host = a.p_id; st.version++; st.updated_at = iso(); emit("bj_state", "UPDATE", st);
    }
    data = clone(st);
  } else if (name === "bj_claim") {
    const p = prof(a.p_id), per = period();
    if (p && p.last_claim !== per) { p.balance += 1000; p.last_claim = per; touchProfile(p); data = { ok: true, balance: p.balance }; }
    else data = { ok: false };
  } else if (name === "bj_trash") {
    const p = prof(a.p_id), today = berlin().date;
    if (!p) data = { ok: false, why: "profile" };
    else if (p.balance >= 10) data = { ok: false, why: "rich" };
    else if (p.trash_day === today && p.trash_count >= 2) data = { ok: false, why: "limit" };
    else { p.trash_count = p.trash_day === today ? p.trash_count + 1 : 1; p.trash_day = today; p.balance += 10; touchProfile(p); data = { ok: true, balance: p.balance }; }
  } else if (name === "bj_settle") {
    const g = a.p_round < 1e13 ? "blackjack" : (a.p_round % 10 === 1 || a.p_round % 10 === 2) ? "poker" : a.p_round % 10 === 3 ? "roulette" : a.p_round % 10 === 4 ? "crash" : null;
    for (const [pid, d] of Object.entries(a.p_deltas || {})) {
      if (db.bj_payouts.some((x) => x.round === a.p_round && x.pid === pid)) continue;
      db.bj_payouts.push({ round: a.p_round, pid, delta: d });
      const p = prof(pid);
      if (p) { p.balance = Math.max(0, p.balance + d); touchProfile(p); }
      if (g) { bump(pid, g + "_rounds", 1); if (d > 0) { bump(pid, g + "_won", d); bump(pid, g + "_winrounds", 1); smax(pid, g + "_bestwin", d); } }
    }
  } else if (name === "title_set") {
    const p = prof(a.p_id); if (p) { p.title = (a.p_title || "").slice(0, 40); touchProfile(p); }
    data = { ok: true };
  } else if (name === "stat_poker_hand") {
    smax(a.p_id, "poker_besthand", Math.max(0, Math.min(9, a.p_rank | 0)));
  }
  return Promise.resolve({ data, error: null });
}

export function createLocalClient() {
  return {
    from: (t) => new Q(t),
    rpc,
    channel() {
      const mine = [];
      const ch = {
        on(_, opt, cb) { mine.push({ table: opt.table, event: opt.event, filter: opt.filter, cb }); return ch; },
        subscribe(cb) { listeners.push(...mine); cb && setTimeout(() => cb("SUBSCRIBED"), 0); return ch; }
      };
      return ch;
    },
    removeChannel() {}
  };
}
