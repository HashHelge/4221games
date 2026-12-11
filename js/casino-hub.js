import { getSupabase, supabaseConfigured } from "./common.js";
import { createLocalClient } from "./localdb.js";
import { myId, leaderboardHtml } from "./profile.js";
import { renderWallet } from "./wallet.js";
import { HORSE_SVG } from "./horse.js";

const $ = (s) => document.querySelector(s);
const ME = myId();
const profiles = new Map();
let sb;

function liveText(n, word) {
  return n ? `${n} ${n === 1 ? "spielt" : "spielen"} gerade${word ? " " + word : ""}` : "Gerade frei – setz dich dazu";
}

async function refresh() {
  const [pr, bj, pk, pres] = await Promise.all([
    sb.from("profiles").select("*"),
    sb.from("bj_seats").select("pid"),
    sb.from("pk_seats").select("pid"),
    sb.from("casino_present").select("*")
  ]);
  (pr.data || []).forEach((p) => profiles.set(p.id, p));
  const counts = {
    bj: (bj.data || []).length,
    pk: (pk.data || []).filter((x) => x.pid !== "practice-bot").length,
    roulette: (pres.data || []).filter((x) => x.game === "roulette" && Date.now() - Date.parse(x.last_seen) < 30000).length,
    crash: (pres.data || []).filter((x) => x.game === "crash" && Date.now() - Date.parse(x.last_seen) < 30000).length
  };
  document.querySelectorAll("[data-live]").forEach((el) => {
    const n = counts[el.dataset.live] || 0;
    el.textContent = liveText(n);
    el.classList.toggle("quiet", !n);
  });
  renderWallet($("#wallet"), profiles.get(ME), { sb, now: () => Date.now(), refresh });
  $("#lbList").innerHTML = leaderboardHtml([...profiles.values()].filter((x) => x.id !== "practice-bot"), ME, 20);
}

(async () => {
  $("#csHorse").innerHTML = HORSE_SVG;
  sb = supabaseConfigured() ? await getSupabase() : createLocalClient();
  await refresh();
  setInterval(refresh, 8000);
})();
