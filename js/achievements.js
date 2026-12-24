// Erfolge: je Spiel drei Ränge. Der erreichte Rang gibt einen Titel, den man hinter den Namen legen kann.
// Grundlage sind die Zähler in player_stats (siehe schema.sql).
export const ACHIEVEMENTS = [
  { game: "Blackjack",         key: "blackjack_won", unit: "€",      fmt: "money", tiers: [[10000, "Kartenhai"], [50000, "Blackjack-Profi"], [100000, "Blackjack-König"]] },
  { game: "Poker",             key: "poker_won",     unit: "€",      fmt: "money", tiers: [[10000, "Bluffer"], [50000, "Poker-Hai"], [100000, "Poker-Legende"]] },
  { game: "Roulette",          key: "roulette_won",  unit: "€",      fmt: "money", tiers: [[10000, "Glücksritter"], [50000, "Rouletteur"], [100000, "Kesselkönig"]] },
  { game: "Crash",             key: "crash_bestmult", unit: "×",     fmt: "mult",  tiers: [[5, "Mitflieger"], [15, "Höhenflieger"], [30, "Raketenmann"]] },
  { game: "Plinko",            key: "plinko_balls",  unit: "Kugeln", fmt: "int",   tiers: [[100, "Kugelwerfer"], [500, "Kugelblitz"], [2000, "Plinko-Meister"]] },
  { game: "Schach",            key: "schach_wins",   unit: "Siege",  fmt: "int",   tiers: [[5, "Bauernführer"], [25, "Turmbauer"], [50, "Großmeister"]] },
  { game: "Vier gewinnt",      key: "c4_wins",       unit: "Siege",  fmt: "int",   tiers: [[5, "Viererkette"], [25, "Reihenmeister"], [50, "Vier-gewinnt-König"]] },
  { game: "Schiffe versenken", key: "bs_wins",       unit: "Siege",  fmt: "int",   tiers: [[3, "Seemann"], [10, "Kapitän"], [25, "Admiral"]] },
  { game: "Imposter",          key: "imposter_wins", unit: "Siege",  fmt: "int",   tiers: [[3, "Verdächtig"], [10, "Meister der Täuschung"], [25, "Schattenagent"]] }
];

export const statVal = (stats, key) => Number(stats?.[key] || 0);

export function fmtVal(v, fmt) {
  if (fmt === "money") return Number(v).toLocaleString("de-DE") + " €";
  if (fmt === "mult") return (Math.round(v * 100) / 100).toLocaleString("de-DE") + "×";
  return Number(v).toLocaleString("de-DE");
}

// Alle freigeschalteten Titel (für die Titelauswahl)
export function earnedTitles(stats) {
  const out = [];
  for (const a of ACHIEVEMENTS) {
    const v = statVal(stats, a.key);
    for (const [need, title] of a.tiers) if (v >= need) out.push(title);
  }
  return out;
}
