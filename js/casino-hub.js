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
  // Mini-Plinko
  const rows = 8, sp = 16;
  let svg = `<svg viewBox="0 0 ${sp * 11} ${sp * 10.4}" aria-hidden="true">`;
  for (let r = 0; r < rows; r++) for (let j = 0; j < r + 3; j++) svg += `<circle cx="${sp * 5.5 + (j - (r + 2) / 2) * sp}" cy="${sp * 0.8 + r * sp}" r="2.2" fill="#fff"/>`;
  const cols = ["#ff003f", "#ff4a2c", "#ff8a1a", "#ffb000", "#ffc000", "#ffb000", "#ff8a1a", "#ff4a2c", "#ff003f"];
  cols.forEach((c, k) => { svg += `<rect x="${sp * 5.5 + (k - 4) * sp - 6.5}" y="${sp * 8.5}" width="13" height="10" rx="2.5" fill="${c}"/>`; });
  svg += `<circle cx="${sp * 5.5 + sp / 2}" cy="${sp * 3.4}" r="4.5" fill="#ff3d6e"/></svg>`;
  $("#csPlinko").innerHTML = svg;
  sb = supabaseConfigured() ? await getSupabase() : createLocalClient();
  await refresh();
  setInterval(refresh, 8000);
})();
