// Belohnungen für Imposter, Schach, Vier gewinnt, Schiffe versenken:
// Sieg 250 €, Niederlage 100 €, Remis 175 €. Die Datenbank zahlt pro Spiel nur einmal und hat ein Tageslimit.
import { getSupabase, supabaseConfigured, toast, clientId } from "./common.js";
import { createLocalClient } from "./localdb.js";
import { askName } from "./wallet.js";

let client = null;
async function db() {
  if (!client) client = supabaseConfigured() ? await getSupabase() : createLocalClient();
  return client;
}

const claimed = new Set();

async function ensureProfile(sb, me) {
  const { data } = await sb.from("profiles").select("id").eq("id", me).maybeSingle();
  if (data) return true;
  let name = null, flair = null;
  try { name = localStorage.getItem("4221-name"); flair = localStorage.getItem("4221-flair"); } catch { /* egal */ }
  if (!name) {
    const r = await askName();
    if (!r) return false;
    ({ name, flair } = r);
  }
  const { error } = await sb.from("profiles").insert({ id: me, name, flair: flair || null });
  if (!error) toast("Willkommen! Du bekommst 1.000 € Startguthaben 🎉");
  return !error || String(error.code).startsWith("23");
}

// game: 'schach' | 'c4' | 'bs' | 'imposter'; result: 'win' | 'lose' | 'draw'
export async function claimReward(game, ref, result) {
  const key = game + "|" + ref;
  if (claimed.has(key)) return;
  claimed.add(key);
  try {
    const sb = await db();
    const me = clientId();
    if (!(await ensureProfile(sb, me))) return;
    const { data, error } = await sb.rpc("game_reward", { p_id: me, p_game: game, p_ref: String(ref), p_result: result });
    if (error) { console.error(error); return; }
    if (data?.ok) {
      const what = result === "win" ? "für den Sieg 🏆" : result === "draw" ? "fürs Unentschieden 🤝" : "fürs Mitspielen 💪";
      setTimeout(() => toast(`+${data.amount} € ${what}`), 600);
    } else if (data?.why === "limit") {
      setTimeout(() => toast(`Tageslimit erreicht – heute gibt's für dieses Spiel kein Geld mehr (max. ${data.limit} Spiele).`), 600);
    }
  } catch (e) { console.error(e); }
}
