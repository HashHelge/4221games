// Profil: Name, Flair (Emoji), Profilbild, Kontostand. Gilt für die ganze Seite.
import { getSupabase, supabaseConfigured, clientId, escapeHtml } from "./common.js";

const NAME_KEY = "4221-name";
const FLAIR_KEY = "4221-flair";
const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { /* egal */ } }
};

export const FLAIRS = ["😎", "🔥", "🍀", "🎲", "♠️", "♥️", "💎", "🚀", "🦊", "🐻", "🐼", "🦁", "🐸", "🦄", "🍕", "☕", "🍺", "⚽", "🎯", "🎸", "🌈", "⭐", "🤠", "🧠", "😴", "🤑", "🙈"];

// Profil von einem anderen Gerät übernehmen: Link …?profil=ID
(function adoptFromUrl() {
  try {
    const u = new URL(location.href);
    const id = u.searchParams.get("profil");
    if (id && /^[\w-]{8,64}$/.test(id)) {
      localStorage.setItem("4221-client", id);
      u.searchParams.delete("profil");
      history.replaceState(null, "", u.pathname + (u.search || "") + u.hash);
    }
  } catch { /* egal */ }
})();

export const myId = () => clientId();
export const localName = () => store.get(NAME_KEY) || "";
export const localFlair = () => store.get(FLAIR_KEY) || "";
export const transferLink = () => location.origin + location.pathname.replace(/[^/]*$/, "") + "index.html?profil=" + encodeURIComponent(myId());

export async function fetchProfile(id = myId()) {
  const sb = await getSupabase();
  if (!sb) return null;
  const { data, error } = await sb.from("profiles").select("*").eq("id", id).maybeSingle();
  if (error) throw error;
  if (data) { store.set(NAME_KEY, data.name); store.set(FLAIR_KEY, data.flair || ""); }
  return data;
}

// Legt das Profil an, falls es noch keins gibt (dabei gibt's die ersten 1000 €).
export async function ensureProfile(name = localName(), flair = localFlair()) {
  const sb = await getSupabase();
  if (!sb) return null;
  const existing = await fetchProfile();
  if (existing) return existing;
  if (!name) return null;
  const { data, error } = await sb.from("profiles").insert({ id: myId(), name, flair: flair || null }).select().maybeSingle();
  if (error && !String(error.code).startsWith("23")) throw error;
  return data || fetchProfile();
}

export async function saveProfile({ name, flair, avatar }) {
  name = (name || "").trim().slice(0, 20);
  if (!name) throw new Error("Name fehlt");
  const remember = () => { store.set(NAME_KEY, name); store.set(FLAIR_KEY, flair || ""); };
  if (!supabaseConfigured()) { remember(); return { id: myId(), name, flair, avatar: null, balance: null }; }
  const sb = await getSupabase();
  const patch = { name, flair: flair || null };
  if (avatar !== undefined) patch.avatar = avatar;
  const existing = await fetchProfile();
  const { data, error } = existing
    ? await sb.from("profiles").update(patch).eq("id", myId()).select().maybeSingle()
    : await sb.from("profiles").insert({ id: myId(), ...patch }).select().maybeSingle();
  if (error) throw error;
  remember();
  return data;
}

// Bild quadratisch zuschneiden und verkleinern (160×160 JPEG, ca. 10 KB)
export function imageToAvatar(file, size = 160) {
  return new Promise((resolve, reject) => {
    if (!file || !/^image\//.test(file.type)) return reject(new Error("Bitte ein Bild wählen"));
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      const s = Math.min(img.naturalWidth, img.naturalHeight);
      const c = document.createElement("canvas");
      c.width = c.height = size;
      const ctx = c.getContext("2d");
      ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, size, size);
      ctx.drawImage(img, (img.naturalWidth - s) / 2, (img.naturalHeight - s) / 2, s, s, 0, 0, size, size);
      URL.revokeObjectURL(url);
      resolve(c.toDataURL("image/jpeg", 0.85));
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("Bild konnte nicht gelesen werden")); };
    img.src = url;
  });
}

const safeAvatar = (a) => (typeof a === "string" && /^data:image\/(jpeg|png|webp);base64,[\w+/=]+$/.test(a) ? a : null);

const FRAMES = ["bronze", "silver", "gold", "platin"];
export function avatarHtml(p, cls = "") {
  const name = p?.name || "?";
  const img = safeAvatar(p?.avatar);
  const frame = FRAMES.includes(p?.frame) ? " framed f-" + p.frame : "";
  return `<span class="pavatar ${cls}${frame}">${img ? `<img src="${img}" alt="">` : `<b>${escapeHtml(name.trim().charAt(0).toUpperCase() || "?")}</b>`}</span>`;
}

export function nameHtml(p) {
  return `${escapeHtml(p?.name || "?")}${p?.flair ? ` <span class="flair">${escapeHtml(p.flair)}</span>` : ""}${p?.is_admin ? ` <span class="flair" title="Admin">🔑</span>` : ""}${p?.title ? ` <span class="ptitle">${escapeHtml(p.title)}</span>` : ""}`;
}

export const euro = (n) => (Number(n) || 0).toLocaleString("de-DE") + " €";

// Bestenliste rendern (Krone für Platz 1)
export function leaderboardHtml(profiles, me = myId(), limit = 20) {
  const list = [...profiles].sort((a, b) => b.balance - a.balance || a.name.localeCompare(b.name)).slice(0, limit);
  if (!list.length) return `<div class="lb-empty">Noch niemand am Tisch gewesen.</div>`;
  return list.map((p, i) => `
    <div class="lb-row${p.id === me ? " me" : ""}${i === 0 ? " first" : ""}">
      <span class="lb-rank">${i === 0 ? "👑" : i + 1}</span>
      ${avatarHtml(p, "sm")}
      <span class="lb-name">${nameHtml(p)}</span>
      <span class="lb-bal">${euro(p.balance)}</span>
    </div>`).join("");
}
