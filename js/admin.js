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
  return true;
}

async function load() {
  const { data, error } = await sb.from("profiles").select("*");
  if (error) return toast("Profile konnten nicht geladen werden");
  list = (data || []).sort((a, b) => b.balance - a.balance);
  render();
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
        <button class="btn ${confirmDel === p.id ? "primary" : "danger"}" data-do="delete">${confirmDel === p.id ? "Wirklich löschen?" : "Löschen"}</button>
      </div>
      ${ed ? `<form class="adm-edit" data-form="${ed}">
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
      form.querySelector("input").focus();
      form.onsubmit = (e) => { e.preventDefault(); save(id, form.dataset.form, form.querySelector("input").value); };
    }
  });
}

async function action(id, what) {
  if (what === "cancel") { editing = null; return render(); }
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
  const { error } = kind === "name"
    ? await sb.rpc("admin_rename", { p_pin: pin, p_id: id, p_name: value.trim() })
    : await sb.rpc("admin_set_balance", { p_pin: pin, p_id: id, p_balance: Math.max(0, Math.round(+value || 0)) });
  if (error) return toast("Speichern fehlgeschlagen: " + error.message);
  editing = null;
  toast(kind === "name" ? "Umbenannt" : "Kontostand gespeichert");
  load();
}

$("#search").addEventListener("input", render);
$("#logout").onclick = () => { pin = null; store.set(null); location.reload(); };
$("#loginForm").addEventListener("submit", (e) => { e.preventDefault(); login($("#pin").value.trim()); });

(async () => {
  if (!supabaseConfigured()) { $("#noDb").classList.remove("hidden"); $("#loginForm").classList.add("hidden"); return; }
  sb = await getSupabase();
  const saved = store.get();
  if (saved) login(saved);
})();
