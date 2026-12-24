// Zeigt Admin-Nachrichten als Popup, sobald der Spieler die Seite öffnet.
// Nach dem Wegklicken wird die Nachricht als gelesen markiert und kommt nicht wieder.
// Wird von theme.js auf jeder Seite nachgeladen.
import { getSupabase, supabaseConfigured, clientId } from "./common.js";

if (supabaseConfigured()) init();

async function init() {
  let msgs = [];
  try {
    const sb = await getSupabase();
    const { data, error } = await sb.rpc("msg_fetch", { p_id: clientId() });
    if (error || !data?.length) return;
    msgs = data;
    showNext(sb, msgs, 0);
  } catch { /* offline: nichts */ }
}

function showNext(sb, msgs, i) {
  if (i >= msgs.length) return;
  const m = msgs[i];
  const overlay = document.createElement("div");
  overlay.className = "modal msg-modal";
  overlay.innerHTML = `
    <div class="panel msg-box" role="alertdialog" aria-modal="true" aria-label="Nachricht">
      <div class="msg-head">
        <span class="label">Nachricht</span>
        ${msgs.length > 1 ? `<span class="msg-count">${i + 1} / ${msgs.length}</span>` : ""}
      </div>
      <p class="msg-body"></p>
      <button class="btn primary block msg-ok" style="padding:14px">Verstanden</button>
    </div>`;
  overlay.querySelector(".msg-body").textContent = m.body;   // als Text, nie als HTML
  document.body.appendChild(overlay);
  requestAnimationFrame(() => overlay.classList.add("show"));

  const close = async () => {
    overlay.classList.remove("show");
    setTimeout(() => overlay.remove(), 200);
    try { await sb.rpc("msg_ack", { p_id: clientId(), p_ids: [m.id] }); } catch { /* egal */ }
    showNext(sb, msgs, i + 1);
  };
  overlay.querySelector(".msg-ok").onclick = close;
  overlay.addEventListener("click", (e) => { if (e.target === overlay) close(); });
}
