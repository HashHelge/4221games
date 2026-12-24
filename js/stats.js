// Versteckte Statistik-Seite (Aufruf über das Profilbild im Hauptmenü).
import { getSupabase, supabaseConfigured, clientId, escapeHtml } from "./common.js";
import { euro } from "./profile.js";

const $ = (s) => document.querySelector(s);
const ME = clientId();
const n = (v) => Number(v || 0);
const num = (v) => n(v).toLocaleString("de-DE");
const mult = (v) => (Math.round(n(v) * 100) / 100).toLocaleString("de-DE") + "×";
const HANDS = ["–", "Höchste Karte", "Ein Paar", "Zwei Paare", "Drilling", "Straße", "Flush", "Full House", "Vierling", "Straight Flush"];

const GROUPS = [
  ["Blackjack", [["blackjack_won", "Gewonnen", euro], ["blackjack_bestwin", "Bester Gewinn", euro], ["blackjack_winrounds", "Gewonnene Runden", num], ["blackjack_rounds", "Runden gespielt", num]]],
  ["Poker", [["poker_won", "Gewonnen", euro], ["poker_besthand", "Beste Hand", (v) => HANDS[n(v)] || "–"], ["poker_winrounds", "Gewonnene Runden", num], ["poker_rounds", "Runden gespielt", num]]],
  ["Roulette", [["roulette_won", "Gewonnen", euro], ["roulette_bestwin", "Bester Gewinn", euro], ["roulette_rounds", "Runden gespielt", num]]],
  ["Crash", [["crash_bestmult", "Bester Multiplikator", mult], ["crash_won", "Gewonnen", euro], ["crash_rounds", "Runden gespielt", num]]],
  ["Plinko", [["plinko_balls", "Kugeln geworfen", num], ["plinko_bestmult", "Bester Multiplikator", mult], ["plinko_won", "Gewinn gesamt", euro]]],
  ["Schach", [["schach_wins", "Siege", num], ["schach_games", "Partien", num]]],
  ["Vier gewinnt", [["c4_wins", "Siege", num], ["c4_games", "Partien", num]]],
  ["Schiffe versenken", [["bs_wins", "Siege", num], ["bs_games", "Partien", num]]],
  ["Imposter", [["imposter_wins", "Siege", num], ["imposter_games", "Partien", num]]]
];

async function load() {
  const sb = await getSupabase();
  const [st, p] = await Promise.all([
    sb.from("player_stats").select("data").eq("pid", ME).maybeSingle(),
    sb.from("profiles").select("*").eq("id", ME).maybeSingle()
  ]);
  if (p.error) { $("#noOnline").classList.remove("hidden"); return; }
  const stats = st.data?.data || {};
  const prof = p.data || {};
  $("#pname").textContent = prof.name ? prof.name + "s Statistik" : "Deine Statistik";
  const won = ["blackjack_won", "poker_won", "roulette_won", "crash_won", "plinko_won"].reduce((a, k) => a + n(stats[k]), 0);
  $("#psub").textContent = `Kontostand ${euro(prof.balance)} · insgesamt ${euro(won)} in Spielen gewonnen`;

  $("#body").innerHTML = GROUPS.map(([title, cards]) => {
    const cells = cards.map(([key, label, f]) => `
      <div class="stat-card"><div class="sv">${f(stats[key])}</div><div class="sl">${escapeHtml(label)}</div></div>`).join("");
    return `<div class="stat-sec-title">${escapeHtml(title)}</div><div class="stat-grid">${cells}</div>`;
  }).join("");
}

if (!supabaseConfigured()) { $("#noOnline").classList.remove("hidden"); }
else load();
