// Shop: Flairs, Rahmen (nur der Reihe nach), Kartenrücken, Schachbretter, Lauftext-Tag.
// Preise kommen aus der Datenbank (shop_items), gekauft/angelegt wird über RPCs.
import { getSupabase, supabaseConfigured, clientId, toast, escapeHtml } from "./common.js";

const $ = (s) => document.querySelector(s);
const ME = clientId();
const eur = (n) => Number(n).toLocaleString("de-DE") + " €";

// Optik der Gegenstände (Preise kommen aus der DB)
const FLAIRS = { krone:"👑", diamant:"💎", pokal:"🏆", drache:"🐉", einhorn:"🦄", dreizack:"🔱", lilie:"⚜️", geldsack:"💰", flamme:"🔥", eis:"🧊", stern:"⭐", zylinder:"🎩" };
const FLAIR_NAME = { krone:"Krone", diamant:"Diamant", pokal:"Pokal", drache:"Drache", einhorn:"Einhorn", dreizack:"Dreizack", lilie:"Lilie", geldsack:"Geldsack", flamme:"Flamme", eis:"Eiswürfel", stern:"Stern", zylinder:"Zylinder" };
const FRAME_NAME = { bronze:"Bronze", silver:"Silber", gold:"Gold", platin:"Platin ✨" };
const CB = { green:["Grün","cb-green"], navy:["Navy","cb-navy"], red:["Rot-Rauten","cb-red"], carbon:["Carbon","cb-carbon"], lvm:["LVM-Grün","cb-lvm"] };
const BOARDS = { green:["Grün (chess.com)","#edeed1","#6a9b41"], wood:["Holz","#f0d9b5","#b58863"], blue:["Blau","#dee3e6","#4b7399"], gray:["Grau","#e8e8e8","#8f8f8f"], lvm:["LVM-Grün","#e7f3ea","#008a3e"] };
const FRAME_ORDER = ["bronze","silver","gold","platin"];

let sb = null, prices = {}, owned = new Set(), prof = null;

const priceOf = (kind, item) => prices[kind + "/" + item] ?? 0;
const has = (kind, item) => owned.has(kind + "/" + item);

async function load() {
  sb = await getSupabase();
  const [items, inv, p] = await Promise.all([
    sb.from("shop_items").select("*"),
    sb.from("inventory").select("*").eq("pid", ME),
    sb.from("profiles").select("*").eq("id", ME).maybeSingle()
  ]);
  if (items.error || p.error) { toast("Shop nicht verfügbar – bitte die neue schema.sql ausführen"); $("#noOnline").classList.remove("hidden"); return; }
  prices = {}; (items.data || []).forEach((x) => (prices[x.kind + "/" + x.item] = x.price));
  owned = new Set((inv.data || []).map((x) => x.kind + "/" + x.item));
  prof = p.data;
  render();
}

function render() {
  $("#bal").textContent = prof ? eur(prof.balance) : "–";
  renderFlairs(); renderFrames(); renderCardbacks(); renderBoards(); renderTicker();
}

function card(inner) { const d = document.createElement("div"); d.className = "shop-card"; d.innerHTML = inner; return d; }

function buyBtn(kind, item, extra = "") {
  const price = priceOf(kind, item);
  return `<button class="btn primary" data-buy="${kind}:${item}" ${extra}>${eur(price)}</button>`;
}

function renderFlairs() {
  const box = $("#flairs"); box.innerHTML = "";
  for (const item of Object.keys(FLAIRS)) {
    const equipped = prof?.flair === FLAIRS[item];
    const el = card(`
      <div class="vis flair-chip">${FLAIRS[item]}</div>
      <div class="cname">${FLAIR_NAME[item]}</div>
      ${has("flair", item)
        ? `<div class="state own">Im Besitz</div>${equipped ? `<button class="btn" data-equip="flair:" >Abnehmen</button>` : `<button class="btn primary" data-equip="flair:${item}">Anlegen</button>`}`
        : `<div class="cprice">${eur(priceOf("flair", item))}</div>${buyBtn("flair", item)}`}`);
    if (equipped) el.classList.add("on");
    box.appendChild(el);
  }
  wire(box);
}

function renderFrames() {
  const box = $("#frames"); box.innerHTML = "";
  FRAME_ORDER.forEach((item, i) => {
    const equipped = prof?.frame === item;
    const prevOwned = i === 0 || has("frame", FRAME_ORDER[i - 1]);
    let action;
    if (has("frame", item)) action = `<div class="state own">Im Besitz</div>${equipped ? `<button class="btn" data-equip="frame:">Abnehmen</button>` : `<button class="btn primary" data-equip="frame:${item}">Anlegen</button>`}`;
    else if (!prevOwned) action = `<div class="cprice">${eur(priceOf("frame", item))}</div><div class="state">Erst ${FRAME_NAME[FRAME_ORDER[i - 1]].replace(" ✨", "")} kaufen</div>`;
    else action = `<div class="cprice">${eur(priceOf("frame", item))}</div>${buyBtn("frame", item)}`;
    const el = card(`<div class="vis frame-prev f-${item}">A</div><div class="cname">${FRAME_NAME[item]}</div>${action}`);
    if (equipped) el.classList.add("on");
    if (!has("frame", item) && !prevOwned) el.classList.add("locked");
    box.appendChild(el);
  });
  wire(box);
}

function renderCardbacks() {
  const box = $("#cardbacks"); box.innerHTML = "";
  for (const item of Object.keys(CB)) {
    const [name, cls] = CB[item];
    const equipped = prof?.card_back === item;
    const el = card(`
      <div class="vis cb ${cls}">${item === "lvm" ? "4221" : ""}</div>
      <div class="cname">${name}</div>
      ${has("cardback", item)
        ? `<div class="state own">Im Besitz</div>${equipped ? `<button class="btn" data-equip="cardback:">Abnehmen</button>` : `<button class="btn primary" data-equip="cardback:${item}">Anlegen</button>`}`
        : `<div class="cprice">${eur(priceOf("cardback", item))}</div>${buyBtn("cardback", item)}`}`);
    if (equipped) el.classList.add("on");
    box.appendChild(el);
  }
  wire(box);
}

function renderBoards() {
  const box = $("#boards"); box.innerHTML = "";
  for (const item of Object.keys(BOARDS)) {
    const [name, l, d] = BOARDS[item];
    const equipped = prof?.chess_board === item;
    let cells = "";
    for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) cells += `<i style="background:${((r + c) % 2) ? d : l}"></i>`;
    const el = card(`
      <div class="vis board-prev">${cells}</div>
      <div class="cname">${name}</div>
      ${has("board", item)
        ? `<div class="state own">Im Besitz</div>${equipped ? `<button class="btn" data-equip="board:">Abnehmen</button>` : `<button class="btn primary" data-equip="board:${item}">Anlegen</button>`}`
        : `<div class="cprice">${eur(priceOf("board", item))}</div>${buyBtn("board", item)}`}`);
    if (equipped) el.classList.add("on");
    box.appendChild(el);
  }
  wire(box);
}

function renderTicker() {
  const box = $("#tickerBox");
  const until = prof?.banner_until ? new Date(prof.banner_until) : null;
  const active = until && until > new Date();
  if (active) {
    box.innerHTML = `
      <p style="margin:0">Dein Lauftext-Pass gilt noch bis <b>${until.toLocaleString("de-DE")}</b>. Schreib, was im Hauptmenü laufen soll:</p>
      <textarea id="tickerText" maxlength="400" rows="3" placeholder="Dein Lauftext …"></textarea>
      <div class="row"><button class="btn primary" id="tickerSave">Lauftext setzen</button></div>`;
    $("#tickerSave").onclick = async () => {
      const t = $("#tickerText").value.trim();
      const { data, error } = await sb.rpc("banner_user_set", { p_id: ME, p_text: t });
      if (error || !data?.ok) return toast("Hat nicht geklappt" + (data?.why === "kein_pass" ? " – Pass abgelaufen" : ""));
      toast("Lauftext gesetzt – läuft jetzt im Hauptmenü");
    };
  } else {
    box.innerHTML = `
      <p style="margin:0">Noch kein aktiver Pass. Kauf dir das Recht, einen Tag lang den Lauftext zu bestimmen.</p>
      <div class="row"><button class="btn primary" id="tickerBuy">${eur(priceOf("ticker", "day"))} · Tagespass kaufen</button></div>`;
    $("#tickerBuy").onclick = () => buy("ticker", "day");
  }
}

function wire(box) {
  box.querySelectorAll("[data-buy]").forEach((b) => (b.onclick = () => { const [k, i] = b.dataset.buy.split(":"); buy(k, i); }));
  box.querySelectorAll("[data-equip]").forEach((b) => (b.onclick = () => { const [k, i] = b.dataset.equip.split(":"); equip(k, i || ""); }));
}

async function buy(kind, item) {
  const { data, error } = await sb.rpc("shop_buy", { p_id: ME, p_kind: kind, p_item: item });
  if (error) return toast("Kauf fehlgeschlagen: " + error.message);
  if (!data?.ok) {
    const msg = { geld: "Dafür reicht dein Guthaben nicht", besitz: "Hast du schon", reihenfolge: "Erst die Stufe davor kaufen", profil: "Leg zuerst ein Profil an" }[data?.why] || "Kauf nicht möglich";
    return toast(msg);
  }
  toast("Gekauft 🎉");
  await load();
}

async function equip(kind, item) {
  const { data, error } = await sb.rpc("shop_equip", { p_id: ME, p_kind: kind, p_item: item });
  if (error || !data?.ok) return toast("Hat nicht geklappt");
  toast(item ? "Angelegt" : "Abgenommen");
  await load();
}

if (!supabaseConfigured()) {
  $("#noOnline").classList.remove("hidden");
  $("#bal").textContent = "–";
} else {
  load();
}
