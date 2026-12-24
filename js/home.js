import { getSupabase, supabaseConfigured, toast, BANNER_DEFAULT } from "./common.js";
import { FLAIRS, myId, localName, localFlair, fetchProfile, saveProfile, imageToAvatar, avatarHtml, nameHtml, euro, leaderboardHtml, transferLink } from "./profile.js";

const $ = (s) => document.querySelector(s);
let profile = null;
let draft = { avatar: undefined, flair: "" };

function renderCard() {
  const p = profile || (localName() ? { name: localName(), flair: localFlair() } : null);
  $("#pcAvatar").innerHTML = avatarHtml(p || { name: "?" }, "lg");
  $("#pcName").innerHTML = p ? nameHtml(p) : "Noch kein Profil";
  $("#pcBal").textContent = profile && profile.balance != null ? "Kontostand: " + euro(profile.balance) : (p ? "" : "Leg los: Name, Flair und Bild einstellen");
  $("#pcEdit").textContent = p ? "Profil bearbeiten" : "Profil anlegen";
  $("#pcAdmin").hidden = !profile?.is_admin;
}

function renderDraftAvatar() {
  const av = draft.avatar === undefined ? profile?.avatar : draft.avatar;
  $("#pfAvatar").innerHTML = avatarHtml({ name: $("#pfName").value || "?", avatar: av }, "xl");
}

function renderFlairs() {
  const box = $("#pfFlairs");
  box.innerHTML = "";
  const none = document.createElement("button");
  none.type = "button"; none.className = "flair-btn" + (draft.flair ? "" : " on"); none.textContent = "–"; none.title = "Kein Flair";
  none.onclick = () => { draft.flair = ""; renderFlairs(); };
  box.appendChild(none);
  for (const f of FLAIRS) {
    const b = document.createElement("button");
    b.type = "button"; b.className = "flair-btn" + (draft.flair === f ? " on" : ""); b.textContent = f;
    b.onclick = () => { draft.flair = f; renderFlairs(); };
    box.appendChild(b);
  }
}

function openEditor() {
  draft = { avatar: undefined, flair: profile?.flair ?? localFlair() };
  $("#pfName").value = profile?.name || localName();
  $("#pfLink").value = transferLink();
  $("#pfOffline").classList.toggle("hidden", supabaseConfigured());
  $("#pfFile").disabled = !supabaseConfigured();
  renderFlairs(); renderDraftAvatar();
  $("#profileModal").classList.remove("hidden");
  $("#pfName").focus();
}
const closeEditor = () => $("#profileModal").classList.add("hidden");

$("#pcEdit").onclick = openEditor;
$("#pfClose").onclick = closeEditor;
$("#profileModal").addEventListener("click", (e) => { if (e.target.id === "profileModal") closeEditor(); });
document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeEditor(); });
$("#pfName").addEventListener("input", renderDraftAvatar);
$("#pfFile").addEventListener("change", async (e) => {
  try { draft.avatar = await imageToAvatar(e.target.files[0]); renderDraftAvatar(); }
  catch (err) { toast(err.message); }
  e.target.value = "";
});
$("#pfNoPic").onclick = () => { draft.avatar = null; renderDraftAvatar(); };
$("#pfCopy").onclick = async () => {
  try { await navigator.clipboard.writeText($("#pfLink").value); toast("Link kopiert"); }
  catch { $("#pfLink").select(); }
};
$("#profileForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const name = $("#pfName").value.trim();
  if (!name) return toast("Bitte gib einen Namen ein");
  $("#pfSave").disabled = true;
  try {
    const saved = await saveProfile({ name, flair: draft.flair, avatar: draft.avatar });
    if (saved && supabaseConfigured()) profile = saved;
    renderCard(); closeEditor(); toast("Profil gespeichert");
    loadBoard();
  } catch (err) {
    console.error(err); toast("Speichern fehlgeschlagen: " + err.message);
  } finally { $("#pfSave").disabled = false; }
});

async function loadBoard() {
  if (!supabaseConfigured()) { $("#homeLbList").innerHTML = `<div class="lb-empty">Die Bestenliste braucht die Online-Verbindung.</div>`; return; }
  const sb = await getSupabase();
  const { data, error } = await sb.from("profiles").select("id,name,flair,avatar,balance,frame,title,is_admin");
  if (error) { $("#homeLbList").innerHTML = `<div class="lb-empty">Bestenliste nicht verfügbar. Bitte die neue schema.sql in Supabase ausführen.</div>`; return; }
  $("#homeLbList").innerHTML = leaderboardHtml(data || [], myId(), 5);
}

async function loadBanner() {
  // Online: der in der Datenbank gespeicherte Text (leer → ausgeblendet).
  // Übungsmodus oder Tabelle fehlt noch: der Standardtext, damit das Menü schon stimmt.
  let text = BANNER_DEFAULT;
  if (supabaseConfigured()) {
    try {
      const sb = await getSupabase();
      const { data, error } = await sb.from("site_config").select("banner").eq("id", 1).maybeSingle();
      if (!error) text = (data?.banner ?? "").trim();
    } catch { /* offline: Standardtext */ }
  }
  const ticker = $("#ticker");
  if (!text) { ticker.hidden = true; return; }
  $("#tickerText").textContent = text;
  $("#tickerText2").textContent = text;
  // Tempo an die Länge koppeln, damit langer Text nicht zu schnell durchläuft
  ticker.style.setProperty("--ticker-dur", Math.max(24, Math.round(text.length * 0.22)) + "s");
  ticker.hidden = false;
}

(async () => {
  renderCard();
  loadBanner();
  try { profile = await fetchProfile(); } catch { /* offline */ }
  renderCard();
  loadBoard();
})();
