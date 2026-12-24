// Online-Spiele zu zweit (Vier gewinnt, Schiffe versenken): anlegen, offene Spiele, beitreten, Züge speichern
import { getSupabase, supabaseConfigured, clientId, ts } from "./common.js";
import { askName } from "./wallet.js";

export const ME = clientId();
let sb = null;
export async function duelDb() { if (!sb && supabaseConfigured()) sb = await getSupabase(); return sb; }

export async function myName() {
  let n = null;
  try { n = localStorage.getItem("4221-name"); } catch { /* egal */ }
  if (n) return n;
  const r = await askName();
  return r?.name || null;
}

function genCode() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let c = "";
  for (let i = 0; i < 5; i++) c += chars[Math.floor(Math.random() * chars.length)];
  return c;
}

export async function createDuel(game, state, opts = {}) {
  const db = await duelDb();
  const name = opts.name || (await myName());
  if (!name) return null;
  for (let i = 0; i < 4; i++) {
    const id = genCode();
    const row = { id, game, state, p1: opts.p1 ?? ME, p1_name: opts.p1_name ?? name, p2: opts.p2 ?? null, p2_name: opts.p2_name ?? null };
    const { data, error } = await db.from("duel_games").insert(row).select().maybeSingle();
    if (!error) return data;
    if (!String(error.code).startsWith("23")) throw error;
  }
  return null;
}

export async function loadDuel(id) {
  const db = await duelDb();
  const { data } = await db.from("duel_games").select("*").eq("id", id).maybeSingle();
  return data;
}

// Tritt als zweiter Spieler bei, wenn der Platz frei ist
export async function joinDuel(id) {
  const db = await duelDb();
  let row = await loadDuel(id);
  if (!row) return null;
  if (row.p1 !== ME && row.p2 !== ME && !row.p2) {
    const name = await myName();
    if (!name) return row;
    const { data } = await db.from("duel_games").update({ p2: ME, p2_name: name, version: row.version + 1 })
      .eq("id", id).is("p2", null).select().maybeSingle();
    if (data) row = data; else row = await loadDuel(id);
  }
  return row;
}

export async function listOpen(game) {
  const db = await duelDb();
  const { data } = await db.from("duel_games").select("*").eq("game", game).eq("finished", false);
  return (data || [])
    .filter((r) => !r.p2 && Date.now() - ts(r.created_at) < 3 * 3600 * 1000)
    .sort((a, b) => ts(b.created_at) - ts(a.created_at))
    .slice(0, 8);
}

// Speichert einen neuen Zustand, nur wenn niemand dazwischen etwas geändert hat
export async function saveDuel(row, state, extra = {}) {
  const db = await duelDb();
  const { data, error } = await db.from("duel_games").update({ state, version: row.version + 1, ...extra })
    .eq("id", row.id).eq("version", row.version).select().maybeSingle();
  if (error) console.error(error);
  return data || null;
}

export async function deleteDuel(id) {
  const db = await duelDb();
  await db.from("duel_games").delete().eq("id", id).is("p2", null);
}

// Live-Updates + Sicherheitsabfrage alle 3 Sekunden
export function watchDuel(id, onRow) {
  let stop = false, ch = null;
  duelDb().then((db) => {
    if (stop) return;
    ch = db.channel("duel-" + id)
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "duel_games", filter: "id=eq." + id }, (p) => onRow(p.new))
      .subscribe();
  });
  const poll = setInterval(async () => { const r = await loadDuel(id); if (r && !stop) onRow(r); }, 3000);
  return () => { stop = true; clearInterval(poll); if (ch) duelDb().then((db) => db.removeChannel(ch)); };
}

export const mySide = (row) => (row?.p1 === ME ? 1 : row?.p2 === ME ? 2 : 0);

// Direkt-Beitritt wie im Casino: vorhandenes wartendes Spiel übernehmen, sonst selbst eins eröffnen.
// Gibt { row, role } zurück (role 1 = wartet auf Gegner, role 2 = direkt losgespielt).
export async function quickMatch(game, makeState, opts = {}) {
  const name = opts.name || (await myName());
  if (!name) return null;
  const open = await listOpen(game);
  for (const r of open) {
    if (r.p1 === ME) continue;
    const joined = await joinDuel(r.id);
    if (joined && joined.p2 === ME) return { row: joined, role: 2 };
  }
  const row = await createDuel(game, makeState(), { name });
  return row ? { row, role: 1 } : null;
}
