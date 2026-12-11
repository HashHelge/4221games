// ─────────────────────────────────────────────────────────────
//  Kollegen-Bots. Neuer Bot = neuer Eintrag hier + Datei in bots/.
//  Bild: Datei unter "image" ablegen (quadratisch, z. B. 400×400 px).
//  Fehlt das Bild, werden die Initialen angezeigt.
// ─────────────────────────────────────────────────────────────
import { analyse } from "./engine.js";

export const BOTS = [
  {
    id: "denkorsch",
    name: "Denkorsch Bot",
    person: "Dennis",
    initials: "DB",
    data: "bots/denkorsch.json",
    image: "img/bots/denkorsch.png",
    tint: "#2f6d3f",
    bio: "Spielt Dennis' Eröffnungen nach seinen Lichess-Partien und danach auf seinem Niveau.",
    say: {
      intro: "Mit Weiß gibt's bei mir 1. d4. Immer.",
      start: "Viel Glück! 😉",
      win: "GG! Nächstes Mal vielleicht. 😎",
      lose: "Gut gespielt! Revanche?",
      draw: "Remis – fair."
    }
  }
];

const cache = new Map();
export async function loadBot(bot) {
  if (cache.has(bot.id)) return cache.get(bot.id);
  const res = await fetch(bot.data);
  if (!res.ok) throw new Error("Bot-Daten nicht gefunden: " + bot.data);
  const data = await res.json();
  cache.set(bot.id, data);
  return data;
}

// Spielstärke aus der Wertungszahl ableiten (Lichess-Schnellschach)
export function strength(rating) {
  const r = Math.max(800, Math.min(2600, rating || 1500));
  return {
    depth: r >= 2200 ? 12 : r >= 1800 ? 10 : r >= 1400 ? 8 : 6,
    temperature: Math.round(10 + (2500 - r) * 0.09),   // je höher, desto „menschlicher“ die Fehler
    slip: Math.max(0, Math.min(0.15, (2300 - r) / 5000)) // Chance auf einen spürbar schwächeren Zug
  };
}

const bookKey = (fen) => fen.split(" ").slice(0, 3).join(" ");
const pickWeighted = (items, weight) => {
  const total = items.reduce((a, x) => a + weight(x), 0);
  let r = Math.random() * total;
  for (const x of items) { r -= weight(x); if (r <= 0) return x; }
  return items[items.length - 1];
};

// Wählt den nächsten Zug: erst Eröffnungsbuch, sonst Engine mit menschlicher Unschärfe.
export async function chooseMove(fen, data, Chess) {
  const entries = data.book?.[bookKey(fen)];
  if (entries?.length) {
    const g = new Chess(fen);
    const legal = new Set(g.moves({ verbose: true }).map((m) => m.from + m.to + (m.promotion || "")));
    const ok = entries.filter(([uci]) => legal.has(uci) || legal.has(uci + "q"));
    if (ok.length) {
      const [uci] = pickWeighted(ok, ([, n]) => n);
      return { uci, source: "book", seen: ok.reduce((a, [, n]) => a + n, 0) };
    }
  }

  const st = strength(data.rating);
  const cands = await analyse(fen, st.depth, Chess);
  if (!cands.length) return null;
  const best = cands[0].score;
  // Nur Züge, die nicht katastrophal sind (bzw. bei Matt-Chancen den besten)
  let pool = cands.filter((c) => best - c.score <= (Math.abs(best) > 50000 ? 0 : 300));
  if (pool.length > 1 && Math.random() < st.slip) {
    return { ...pool[1 + Math.floor(Math.random() * (pool.length - 1))], source: "engine" };
  }
  const pick = pickWeighted(pool, (c) => Math.exp((c.score - best) / st.temperature));
  return { ...pick, source: "engine" };
}
