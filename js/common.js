import { SUPABASE_URL, SUPABASE_KEY } from "./config.js";

// Lauftext im Hauptmenü, wenn die Datenbank (noch) keinen hat oder im Übungsmodus.
// Dauerhaft ändern lässt er sich im Admin-Tool.
export const BANNER_DEFAULT =
  "Liebes Team 4221, 2027 steht vor der Tür! Ich wünsche euch allen ein frohes neues Jahr und dass ihr all eure Ziele für dieses Jahr erreicht. Auch 2027 ist einiges für 4221-Games geplant — falls ihr Vorschläge habt, schickt sie mir gerne privat bei Teams. Und vergesst auf keinen Fall, den DDV anzusprechen! 👆🏻 Gruß Helge";

let client = null;

export function supabaseConfigured() {
  return Boolean(SUPABASE_URL && SUPABASE_KEY);
}

export async function getSupabase() {
  if (!supabaseConfigured()) return null;
  if (client) return client;
  const { createClient } = await import("https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm");
  client = createClient(SUPABASE_URL, SUPABASE_KEY);
  return client;
}

let memId = null;
export function clientId() {
  let id = null;
  try { id = localStorage.getItem("4221-client"); } catch {}
  if (!id) {
    id = memId || (crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2) + Date.now().toString(36));
    memId = id;
    try { localStorage.setItem("4221-client", id); } catch {}
  }
  return id;
}

let toastTimer;
export function toast(msg) {
  let el = document.querySelector(".toast");
  if (!el) {
    el = document.createElement("div");
    el.className = "toast";
    document.body.appendChild(el);
  }
  el.textContent = msg;
  el.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("show"), 2400);
}

export function shuffle(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// Zeigt genau einen Bildschirm (section[data-view]) innerhalb von <main>
export function showSection(id) {
  document.querySelectorAll("main section[data-view]").forEach((s) => s.classList.toggle("hidden", s.id !== id));
  window.scrollTo({ top: 0 });
}

export function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

// Zeitstempel aus der Datenbank sicher lesen (auch mit Mikrosekunden, z. B. "2026-12-21T13:57:01.123456+00:00")
export function ts(s) {
  if (s === null || s === undefined || s === "") return NaN;
  if (typeof s === "number") return s;
  const m = /^(\d{4}-\d\d-\d\d)[T ](\d\d:\d\d:\d\d)(\.\d+)?(Z|[+-]\d\d(?::?\d\d)?)?$/.exec(String(s).trim());
  if (!m) return Date.parse(s);
  const frac = m[3] ? m[3].slice(0, 4).padEnd(4, "0") : "";
  let tz = m[4] || "Z";
  if (/^[+-]\d\d$/.test(tz)) tz += ":00";
  else if (/^[+-]\d{4}$/.test(tz)) tz = tz.slice(0, 3) + ":" + tz.slice(3);
  return Date.parse(`${m[1]}T${m[2]}${frac}${tz}`);
}
