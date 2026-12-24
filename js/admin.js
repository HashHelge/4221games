import { getSupabase, supabaseConfigured, toast, escapeHtml } from "./common.js";
import { avatarHtml, nameHtml, euro } from "./profile.js";

const $ = (s) => document.querySelector(s);
const KEY = "4221-admin-pin";
let sb = null;
let pin = null;
let list = [];
let editing = null;   // { id, kind: "name" | "balance" }
let confirmDel = null;

const store = {
  get() { try { return sessionStorage.getItem(KEY); } catch { return null; } },
  set(v) { try { v ? sessionStorage.setItem(KEY, v) : sessionStorage.removeItem(KEY); } catch { /* egal */ } }
};

async function login(p) {
  const { data, error } = await sb.rpc("admin_login", { p_pin: p });
  if (error) { toast("Admin-Funktionen fehlen – bitte die neue schema.sql ausführen"); return false; }
  if (data !== true) { toast("Falsche PIN (oder noch keine PIN eingerichtet)"); return false; }
  pin = p; store.set(p);
  $("#login").classList.add("hidden");
  $("#panel").classList.remove("hidden");
  load();
  loadBanner();
  return true;
}

async function load() {
  const { data, error } = await sb.from("profiles").select("*");
  if (error) return toast("Profile konnten nicht geladen werden");
  list = (data || []).sort((a, b) => b.balance - a.balance);
  render();
  loadLog();
}

function render() {
  const q = $("#search").value.trim().toLowerCase();
  const rows = list.filter((p) => !q || p.name.toLowerCase().includes(q) || p.id.toLowerCase().includes(q));
  const total = list.reduce((a, p) => a + p.balance, 0);
  $("#stats").textContent = `${list.length} Konten · zusammen ${euro(total)}`;
  $("#list").innerHTML = rows.map((p) => {
    const ed = editing?.id === p.id ? editing.kind : null;
    const created = p.created_at ? new Date(p.created_at).toLocaleDateString("de-DE") : "–";
    return `<div class="adm-row" data-id="${escapeHtml(p.id)}">
      ${avatarHtml(p, "md")}
      <div class="adm-who"><b>${nameHtml(p)}</b><small>seit ${created} · ${escapeHtml(p.id.slice(0, 8))}…</small></div>
      <div class="adm-bal">${euro(p.balance)}</div>
      <div class="adm-actions">
        <button class="btn" data-do="name">Umbenennen</button>
        <button class="btn" data-do="balance">Kontostand</button>
        <button class="btn" data-do="kick">Vom Tisch</button>
        <button class="btn" data-do="msg">Nachricht</button>
        <button class="btn${p.is_admin ? " primary" : ""}" data-do="admin">${p.is_admin ? "Admin entfernen" : "Zum Admin machen"}</button>
        <button class="btn" data-do="log">Protokoll</button>
        <button class="btn ${confirmDel === p.id ? "primary" : "danger"}" data-do="delete">${confirmDel === p.id ? "Wirklich löschen?" : "Löschen"}</button>
      </div>
      ${ed === "msg" ? `<form class="adm-edit" data-form="msg">
        <textarea maxlength="2000" rows="4" placeholder="Nachricht an ${escapeHtml(p.name)} …" required style="flex:1 1 220px;resize:vertical;font:inherit"></textarea>
        <button class="btn primary" type="submit">Senden</button>
        <button class="btn ghost" type="button" data-do="cancel">Abbrechen</button>
      </form>` : ed ? `<form class="adm-edit" data-form="${ed}">
        <input type="${ed === "balance" ? "number" : "text"}" ${ed === "balance" ? 'min="0" step="10"' : 'maxlength="20"'} value="${escapeHtml(ed === "balance" ? String(p.balance) : p.name)}" required>
        <button class="btn primary" type="submit">Speichern</button>
        <button class="btn ghost" type="button" data-do="cancel">Abbrechen</button>
      </form>` : ""}
    </div>`;
  }).join("") || `<div class="adm-row"><span></span><span class="adm-stats">Keine Konten gefunden.</span></div>`;

  $("#list").querySelectorAll(".adm-row[data-id]").forEach((rowEl) => {
    const id = rowEl.dataset.id;
    rowEl.querySelectorAll("[data-do]").forEach((b) => (b.onclick = () => action(id, b.dataset.do)));
    const form = rowEl.querySelector("form");
    if (form) {
      const field = form.querySelector("input, textarea");
      field.focus();
      form.onsubmit = (e) => { e.preventDefault(); save(id, form.dataset.form, field.value); };
    }
  });
}

async function action(id, what) {
  if (what === "cancel") { editing = null; return render(); }
  if (what === "log") { logPid = id; loadLog(); $("#logSec").scrollIntoView({ behavior: "smooth" }); return; }
  if (what === "admin") {
    const p = list.find((x) => x.id === id);
    const { data, error } = await sb.rpc("admin_set_admin", { p_pin: pin, p_id: id, p_on: !p?.is_admin });
    if (error || !data?.ok) return toast("Fehlgeschlagen: " + (error?.message || ""));
    toast(!p?.is_admin ? "Ist jetzt Admin 🔑" : "Admin-Rang entfernt");
    return load();
  }
  if (what === "kick") {
    const { data, error } = await sb.rpc("admin_kick", { p_pin: pin, p_id: id });
    if (error) return toast("Fehlgeschlagen: " + error.message);
    toast(data?.removed ? "Vom Tisch entfernt" : "Saß an keinem Tisch");
    return;
  }
  if (what === "delete") {
    if (confirmDel !== id) { confirmDel = id; render(); setTimeout(() => { if (confirmDel === id) { confirmDel = null; render(); } }, 4000); return; }
    confirmDel = null;
    const { error } = await sb.rpc("admin_delete", { p_pin: pin, p_id: id });
    if (error) return toast("Löschen fehlgeschlagen: " + error.message);
    toast("Konto gelöscht");
    return load();
  }
  editing = { id, kind: what };
  render();
}

async function save(id, kind, value) {
  if (kind === "msg") {
    const body = value.trim();
    if (!body) return;
    const { error } = await sb.rpc("admin_message", { p_pin: pin, p_id: id, p_body: body });
    if (error) return toast("Senden fehlgeschlagen: " + error.message);
    editing = null; render();
    return toast("Nachricht gesendet – erscheint beim nächsten Öffnen");
  }
  const { error } = kind === "name"
    ? await sb.rpc("admin_rename", { p_pin: pin, p_id: id, p_name: value.trim() })
    : await sb.rpc("admin_set_balance", { p_pin: pin, p_id: id, p_balance: Math.max(0, Math.round(+value || 0)) });
  if (error) return toast("Speichern fehlgeschlagen: " + error.message);
  editing = null;
  toast(kind === "name" ? "Umbenannt" : "Kontostand gespeichert");
  load();
}

/* ── Kontoprotokoll ── */
const NORMAL = new Set(["Neues Konto", "Gratis-1000", "Mülleimer", "Trinkgeld", "Plinko", "Spiele-Belohnung", "Blackjack", "Poker", "Roulette", "Crash", "Admin"]);
const BIG = 20000;
let logPid = null, logRows = [];

async function loadLog() {
  const { data, error } = await sb.rpc("admin_log", { p_pin: pin, p_pid: logPid, p_limit: 500 });
  if (error) {
    $("#logBody").innerHTML = `<tr><td colspan="5">Protokoll nicht verfügbar – bitte die neue schema.sql ausführen.</td></tr>`;
    return;
  }
  logRows = data || [];
  renderLog();
}

const isFlag = (r) => !NORMAL.has(r.via) || (r.via !== "Admin" && Math.abs(r.delta) >= BIG);

function renderLog() {
  const names = new Map(list.map((p) => [p.id, p.name]));
  const who = (r) => names.get(r.pid) || r.name || r.pid.slice(0, 8);
  $("#logFilter").innerHTML = logPid
    ? `<span class="adm-chip">nur ${escapeHtml(names.get(logPid) || logPid.slice(0, 8))}<button id="logAll" aria-label="Filter entfernen">×</button></span>` : "";
  const all = $("#logAll"); if (all) all.onclick = () => { logPid = null; loadLog(); };
  const rows = $("#logFlagOnly").checked ? logRows.filter(isFlag) : logRows;
  $("#logBody").innerHTML = rows.map((r) => {
    const t = new Date(r.at).toLocaleString("de-DE", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" });
    const d = Number(r.delta);
    return `<tr class="${isFlag(r) ? "flag" : ""}">
      <td>${t}</td>
      <td><button class="linky" data-pid="${escapeHtml(r.pid)}">${escapeHtml(who(r))}</button></td>
      <td>${escapeHtml(r.via || "?")}</td>
      <td class="num ${d >= 0 ? "plus" : "minus"}">${d >= 0 ? "+" : "−"}${euro(Math.abs(d))}</td>
      <td class="num">${euro(Number(r.new_balance))}</td>
    </tr>`;
  }).join("") || `<tr><td colspan="5" class="adm-stats">Noch keine Einträge${$("#logFlagOnly").checked ? " mit Auffälligkeiten" : ""}.</td></tr>`;
  $("#logBody").querySelectorAll("[data-pid]").forEach((b) => (b.onclick = () => { logPid = b.dataset.pid; loadLog(); }));
}
$("#logFlagOnly").addEventListener("change", renderLog);
$("#logReload").onclick = () => loadLog();

/* ── Lauftext im Hauptmenü ── */
async function loadBanner() {
  const { data, error } = await sb.from("site_config").select("banner,snow").eq("id", 1).maybeSingle();
  if (error) { $("#bannerState").textContent = "nicht verfügbar – schema.sql ausführen"; $("#snowToggle").disabled = true; return; }
  $("#bannerText").value = data?.banner || "";
  $("#snowToggle").checked = data?.snow !== false;
  showBannerState();
}
function showBannerState() {
  const t = $("#bannerText").value.trim();
  $("#bannerState").textContent = t ? "wird angezeigt" : "ausgeblendet";
}
async function saveBanner(text) {
  const { error } = await sb.rpc("admin_set_banner", { p_pin: pin, p_text: text });
  if (error) return toast("Speichern fehlgeschlagen: " + error.message);
  $("#bannerText").value = text;
  showBannerState();
  toast(text ? "Lauftext gespeichert" : "Lauftext ausgeblendet");
}
$("#bannerText").addEventListener("input", showBannerState);
$("#bannerSave").onclick = () => saveBanner($("#bannerText").value.trim());
$("#bannerClear").onclick = () => saveBanner("");
$("#snowToggle").addEventListener("change", async (e) => {
  const on = e.target.checked;
  const { error } = await sb.rpc("admin_set_snow", { p_pin: pin, p_on: on });
  if (error) { e.target.checked = !on; return toast("Speichern fehlgeschlagen: " + error.message); }
  toast(on ? "Schneeflocken an" : "Schneeflocken aus");
});

$("#search").addEventListener("input", render);
$("#logout").onclick = () => { pin = null; store.set(null); location.reload(); };
$("#loginForm").addEventListener("submit", (e) => { e.preventDefault(); login($("#pin").value.trim()); });

(async () => {
  if (!supabaseConfigured()) { $("#noDb").classList.remove("hidden"); $("#loginForm").classList.add("hidden"); return; }
  sb = await getSupabase();
  const saved = store.get();
  if (saved) login(saved);
})();
