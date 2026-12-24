// Geld für Imposter, Schach, Vier gewinnt, Schiffe versenken:
// Sieg 250 €, Niederlage 100 €, Remis 175 €. Die Datenbank (game_payout) bucht pro Spiel und Person nur einmal
// und hat ein Tageslimit. Jeder Browser einer Partie stößt die Auszahlung für ALLE Spieler an – so kommt das
// Geld auch an, wenn jemand den Tab schon zugemacht hat. Danach erscheint eine Karte mit allen Beträgen.
import { getSupabase, supabaseConfigured, clientId, escapeHtml } from "./common.js";
import { createLocalClient } from "./localdb.js";
import { askName } from "./wallet.js";

let client = null;
async function db() {
  if (!client) client = supabaseConfigured() ? await getSupabase() : createLocalClient();
  return client;
}

const done = new Set();
const RES = { win: "Sieg", lose: "Niederlage", draw: "Remis" };
const eur = (n) => Number(n).toLocaleString("de-DE") + " €";

function savedName() {
  try { return localStorage.getItem("4221-name") || ""; } catch { return ""; }
}

// Eigener Name für Spiele ohne Namensabfrage (gegen Bots): Profil → gespeicherter Name → nachfragen
async function myName(sb, me) {
  const { data } = await sb.from("profiles").select("name").eq("id", me).maybeSingle();
  if (data?.name) return data.name;
  if (savedName()) return savedName();
  const r = await askName();
  return r?.name || null;
}

/**
 * game: 'schach' | 'c4' | 'bs' | 'imposter'
 * ref: eindeutige Kennung der Partie/Runde
 * players: [{ pid, name, result: 'win'|'lose'|'draw' }]  – name darf fehlen, dann wird der eigene ermittelt
 */
export async function payout(game, ref, players) {
  const key = game + "|" + ref;
  if (done.has(key) || !players?.length) return;
  done.add(key);
  const me = clientId();
  try {
    const sb = await db();
    const list = [];
    for (const p of players) {
      let name = p.name;
      if (p.pid === me && !name) name = await myName(sb, me);
      if (p.pid === me && !name) return; // Namensabfrage abgebrochen
      list.push({ pid: p.pid, name: name || "Spieler", result: p.result });
    }
    const { data, error } = await sb.rpc("game_payout", { p_game: game, p_ref: String(ref), p_players: list });
    if (error || !data?.ok) {
      console.error(error || data);
      const missing = /game_payout|function|PGRST202|42883/i.test(error?.message + " " + error?.code);
      return showCard({ error: missing
        ? "Die Auszahlung ist in der Datenbank noch nicht eingerichtet. Bitte die neue schema.sql in Supabase ausführen."
        : "Auszahlung fehlgeschlagen: " + (error?.message || data?.why || "unbekannt") });
    }
    let balance = null;
    if (data.players.some((x) => x.pid === me)) {
      const r = await sb.from("profiles").select("balance").eq("id", me).maybeSingle();
      balance = r.data?.balance ?? null;
    }
    showCard({ rows: data.players, me, balance, limit: data.limit });
  } catch (e) {
    console.error(e);
    showCard({ error: "Auszahlung fehlgeschlagen: " + (e.message || e) });
  }
}

// Alte Schnittstelle (nur eigener Spieler)
export const claimReward = (game, ref, result) => payout(game, ref, [{ pid: clientId(), result }]);

let hideTimer;
function showCard({ rows, me, balance, limit, error }) {
  document.querySelector(".payout")?.remove();
  clearTimeout(hideTimer);
  const el = document.createElement("div");
  el.className = "payout";
  el.setAttribute("role", "status");
  if (error) {
    el.innerHTML = `<div class="po-head"><span class="label">Auszahlung</span><button class="po-x" aria-label="Schließen">×</button></div>
      <p class="po-err">${escapeHtml(error)}</p>`;
  } else {
    const order = { win: 0, draw: 1, lose: 2 };
    const sorted = [...rows].sort((a, b) => (order[a.result] - order[b.result]) || (a.pid === me ? -1 : b.pid === me ? 1 : 0));
    const mine = rows.find((r) => r.pid === me);
    el.innerHTML = `<div class="po-head"><span class="label">Auszahlung</span><button class="po-x" aria-label="Schließen">×</button></div>
      <ul class="po-list">${sorted.map((r) => `
        <li class="${r.pid === me ? "me" : ""} ${r.result}">
          <span class="po-name">${escapeHtml(r.name || "Spieler")}${r.pid === me ? " <small>(du)</small>" : ""}</span>
          <span class="po-res">${RES[r.result] || ""}</span>
          ${r.why === "limit" ? `<span class="po-amt none">Tageslimit</span>` : `<b class="po-amt">+${eur(r.amount)}</b>`}
        </li>`).join("")}</ul>
      ${mine?.why === "limit" ? `<p class="po-foot">Du hast heute schon ${limit} Partien bezahlt bekommen – morgen gibt's wieder Geld.</p>` : ""}
      ${mine?.new ? `<p class="po-foot">Neues Konto angelegt – inklusive 1.000 € Startguthaben.</p>` : ""}
      ${balance !== null ? `<p class="po-foot">Dein Kontostand: <b>${eur(balance)}</b></p>` : ""}`;
  }
  document.body.appendChild(el);
  requestAnimationFrame(() => el.classList.add("show"));
  const close = () => { el.classList.remove("show"); setTimeout(() => el.remove(), 300); };
  el.querySelector(".po-x").onclick = close;
  let left = 14000;
  const arm = () => { clearTimeout(hideTimer); hideTimer = setTimeout(close, left); };
  el.onmouseenter = () => clearTimeout(hideTimer);
  el.onmouseleave = () => { left = 5000; arm(); };
  arm();
}
