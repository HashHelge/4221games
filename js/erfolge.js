// Erfolge-Seite: Fortschritt je Rang, Titel anlegen.
import { getSupabase, supabaseConfigured, clientId, toast, escapeHtml } from "./common.js";
import { ACHIEVEMENTS, statVal, fmtVal } from "./achievements.js";

const $ = (s) => document.querySelector(s);
const ME = clientId();
let sb = null, stats = {}, prof = null;

async function load() {
  sb = await getSupabase();
  const [st, p] = await Promise.all([
    sb.from("player_stats").select("data").eq("pid", ME).maybeSingle(),
    sb.from("profiles").select("*").eq("id", ME).maybeSingle()
  ]);
  if (p.error) { $("#noOnline").classList.remove("hidden"); toast("Erfolge nicht verfügbar – bitte die neue schema.sql ausführen"); return; }
  stats = st.data?.data || {};
  prof = p.data || {};
  render();
}

function render() {
  $("#curTitle").textContent = prof?.title || "– keiner –";
  const html = ACHIEVEMENTS.map((a) => {
    const v = statVal(stats, a.key);
    const rows = a.tiers.map(([need, title]) => {
      const done = v >= need;
      const pct = Math.max(0, Math.min(100, (v / need) * 100));
      const equipped = prof?.title === title;
      return `<div class="ach-row${done ? " done" : ""}">
        <div class="ach-info">
          <div class="ach-title">${done ? "🏅 " : ""}${escapeHtml(title)}${equipped ? ` <span class="ach-eq">angelegt</span>` : ""}</div>
          <div class="ach-need">${done ? "geschafft" : fmtVal(v, a.fmt) + " / " + fmtVal(need, a.fmt)}</div>
          <div class="ach-bar"><span style="width:${pct}%"></span></div>
        </div>
        <div class="ach-act">
          ${done ? (equipped ? `<button class="btn" data-title="">Abnehmen</button>` : `<button class="btn primary" data-title="${escapeHtml(title)}">Als Titel</button>`) : ""}
        </div>
      </div>`;
    }).join("");
    return `<section class="ach-game"><div class="ach-head"><h2>${escapeHtml(a.game)}</h2><span class="ach-cur">${fmtVal(v, a.fmt)}</span></div>${rows}</section>`;
  }).join("");
  $("#list").innerHTML = html;
  $("#list").querySelectorAll("[data-title]").forEach((b) => (b.onclick = () => setTitle(b.dataset.title)));
}

async function setTitle(title) {
  const { data, error } = await sb.rpc("title_set", { p_id: ME, p_title: title });
  if (error || !data?.ok) return toast("Hat nicht geklappt");
  prof.title = title;
  toast(title ? "Titel angelegt" : "Titel abgenommen");
  render();
}

if (!supabaseConfigured()) { $("#noOnline").classList.remove("hidden"); }
else load();
