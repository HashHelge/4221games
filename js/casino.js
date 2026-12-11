// Gemeinsames für Blackjack und Poker: Trinkgeld für den Croupier
export const TIP = 50;

const THANKS = [
  "Danke, {n}! 🙏",
  "Vielen Dank, {n} – sehr großzügig! 🎩",
  "Merci, {n}! Die nächste Karte wird gut. 😉",
  "{n}, du bist ein Schatz! 💚",
  "Oh, danke {n}! Das kommt in die Kaffeekasse. ☕",
  "Herzlichen Dank, {n}! Viel Glück weiterhin. 🍀"
];
export const thanksLine = (th) => THANKS[(th.n || 0) % THANKS.length].replace("{n}", th.name || "Gast");

// Zieht 50 € vom Konto ab (prüft die Datenbank). Gibt true zurück, wenn es geklappt hat.
export async function payTip(sb, pid) {
  const { data, error } = await sb.rpc("casino_tip", { p_id: pid });
  return !error && data?.ok === true;
}

// Welche Dankeszeile gerade über dem Croupier stehen soll (5 Sekunden lang)
export function currentThanks(fromState, local, nowMs) {
  const list = [fromState, local].filter((x) => x && nowMs - x.at < 5000);
  list.sort((a, b) => b.at - a.at);
  return list[0] ? thanksLine(list[0]) : "";
}
