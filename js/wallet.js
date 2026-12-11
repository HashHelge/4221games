// Konto-Karte, 1.000-€-Bonus, Trinkgeld und Namensabfrage für die Casino-Seiten
import { toast, escapeHtml } from "./common.js";
import { myId, localName, localFlair, avatarHtml, nameHtml, euro, FLAIRS } from "./profile.js";
import { TIP, payTip } from "./casino.js";

export function berlinNow(ms = Date.now()) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Berlin", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23" }).formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return { date: `${parts.year}-${parts.month}-${parts.day}`, hour: +parts.hour };
}
export const currentPeriod = (ms) => { const b = berlinNow(ms); return `${b.date}-${b.hour >= 12 ? 2 : 1}`; };
export const nextClaimText = (ms) => (berlinNow(ms).hour >= 12 ? "0:00" : "12:00");

export function burst(container, text) {
  const el = document.createElement("div");
  el.className = "burst"; el.textContent = text;
  container.appendChild(el);
  setTimeout(() => el.remove(), 1400);
}

export async function claimBonus(sb, el) {
  const { data } = await sb.rpc("bj_claim", { p_id: myId() });
  if (data?.ok) { toast("+1.000 € – viel Glück! 🍀"); burst(el, "+1.000 €"); }
  else toast("Schon abgeholt – nächste Runde um " + nextClaimText() + " Uhr");
}

// Zeichnet die Konto-Karte. opts: { sb, now, onTip (optional), note (optional), refresh }
export function renderWallet(el, profile, opts) {
  const keep = [...el.querySelectorAll(".burst")];
  if (!profile) {
    el.innerHTML = `<span class="label">Dein Konto</span><div class="wallet-empty">Beim ersten Einsatz gibt's <b>1.000 €</b> Startguthaben – dasselbe Geld wie an allen Casino-Tischen.</div>`;
  } else {
    const canClaim = profile.last_claim !== currentPeriod(opts.now());
    el.innerHTML = `
      <div class="wallet-top">${avatarHtml(profile, "md")}<div class="sp-text"><span class="sp-name">${nameHtml(profile)}</span><span class="label">Kontostand</span></div></div>
      <div class="wallet-bal">${euro(profile.balance)}</div>
      ${canClaim ? `<button class="btn primary block" data-w="claim">🎁 1.000 € abholen</button>` : `<div class="wallet-next">Nächste 1.000 € ab ${nextClaimText(opts.now())} Uhr</div>`}
      ${opts.note ? `<div class="wallet-next">${opts.note}</div>` : ""}
      ${opts.onTip ? `<button class="btn ghost block tip-btn" data-w="tip" ${profile.balance < TIP ? "disabled" : ""}>🪙 Croupier ${TIP} € Trinkgeld geben</button>` : ""}
      <a class="wallet-edit" href="index.html">Profil bearbeiten</a>`;
    const c = el.querySelector('[data-w="claim"]');
    if (c) c.onclick = async () => { await claimBonus(opts.sb, el); opts.refresh?.(); };
    const t = el.querySelector('[data-w="tip"]');
    if (t) t.onclick = () => opts.onTip();
  }
  keep.forEach((k) => el.appendChild(k));
}

export async function giveTip(sb, profile, el) {
  if (!profile) { toast("Mach erst einen Einsatz, dann kannst du Trinkgeld geben."); return false; }
  if (profile.balance < TIP) { toast("Für Trinkgeld reicht's gerade nicht 😅"); return false; }
  if (!(await payTip(sb, myId()))) { toast("Trinkgeld hat nicht geklappt"); return false; }
  burst(el, "−" + TIP + " €");
  return true;
}

// Fragt beim ersten Mal nach Name und Flair und legt das Profil an (1.000 € Startguthaben).
export function askName() {
  return new Promise((resolve) => {
    let flair = localFlair();
    const wrap = document.createElement("div");
    wrap.className = "modal";
    wrap.innerHTML = `
      <form class="panel stack" style="gap:14px;width:min(420px,92vw)">
        <h2 style="margin:0;font-size:22px;letter-spacing:-0.02em">Wie heißt du?</h2>
        <p style="margin:0;color:var(--muted);font-size:14px">So erscheinst du an den Tischen und in der Bestenliste. Profilbild und mehr kannst du später auf der Startseite einstellen.</p>
        <input type="text" maxlength="20" placeholder="z. B. Anna" autocomplete="nickname" required value="${escapeHtml(localName())}">
        <span class="label">Flair</span>
        <div class="flair-grid"></div>
        <div class="row" style="justify-content:flex-end">
          <button type="button" class="btn ghost" data-x>Abbrechen</button>
          <button type="submit" class="btn primary">Los geht's</button>
        </div>
      </form>`;
    const grid = wrap.querySelector(".flair-grid");
    const paint = () => {
      grid.innerHTML = "";
      for (const f of ["", ...FLAIRS.slice(0, 14)]) {
        const b = document.createElement("button");
        b.type = "button"; b.className = "flair-btn" + (flair === f ? " on" : ""); b.textContent = f || "–";
        b.onclick = () => { flair = f; paint(); };
        grid.appendChild(b);
      }
    };
    paint();
    const close = (v) => { wrap.remove(); resolve(v); };
    wrap.querySelector("[data-x]").onclick = () => close(null);
    wrap.querySelector("form").onsubmit = (e) => {
      e.preventDefault();
      const name = wrap.querySelector("input").value.trim().slice(0, 20);
      if (!name) return;
      try { localStorage.setItem("4221-name", name); localStorage.setItem("4221-flair", flair); } catch { /* egal */ }
      close({ name, flair });
    };
    document.body.appendChild(wrap);
    wrap.querySelector("input").focus();
  });
}

export async function ensureProfile(sb, profiles) {
  const me = myId();
  if (profiles.get(me)) return profiles.get(me);
  const { data } = await sb.from("profiles").select("*").eq("id", me).maybeSingle();
  if (data) { profiles.set(me, data); return data; }
  let name = localName(), flair = localFlair();
  if (!name) {
    const r = await askName();
    if (!r) return null;
    ({ name, flair } = r);
  }
  const ins = await sb.from("profiles").insert({ id: me, name, flair: flair || null }).select().maybeSingle();
  if (ins.data) { profiles.set(me, ins.data); toast("Willkommen! Du bekommst 1.000 € Startguthaben 🎉"); return ins.data; }
  const again = await sb.from("profiles").select("*").eq("id", me).maybeSingle();
  if (again.data) profiles.set(me, again.data);
  return again.data;
}
