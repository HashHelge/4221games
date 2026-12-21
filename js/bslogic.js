// Schiffe versenken: 10×10, Index = Reihe * 10 + Spalte. Schiffe dürfen sich nicht berühren (auch nicht diagonal).
export const N = 10;
export const FLEET = [
  { name: "Flugzeugträger", len: 5 },
  { name: "Schlachtschiff", len: 4 },
  { name: "Kreuzer", len: 3 },
  { name: "U-Boot", len: 3 },
  { name: "Zerstörer", len: 2 }
];
export const TOTAL = FLEET.reduce((a, s) => a + s.len, 0);

export function shipCells(start, len, horiz) {
  const r = Math.floor(start / N), c = start % N;
  if (horiz ? c + len > N : r + len > N) return null;
  return Array.from({ length: len }, (_, k) => (horiz ? start + k : start + k * N));
}

export function around(i) {
  const r = Math.floor(i / N), c = i % N, out = [];
  for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) {
    if (!dr && !dc) continue;
    const rr = r + dr, cc = c + dc;
    if (rr >= 0 && rr < N && cc >= 0 && cc < N) out.push(rr * N + cc);
  }
  return out;
}
const cross = (i) => around(i).filter((j) => Math.floor(j / N) === Math.floor(i / N) || j % N === i % N);

// ships: [{ len, cells }] (null = noch nicht gesetzt)
export function canPlace(ships, cells, skip = -1) {
  if (!cells) return false;
  const blocked = new Set();
  ships.forEach((s, k) => { if (s && k !== skip) for (const i of s.cells) { blocked.add(i); around(i).forEach((j) => blocked.add(j)); } });
  return cells.every((i) => !blocked.has(i));
}

export function randomFleet() {
  for (let attempt = 0; attempt < 200; attempt++) {
    const ships = [];
    let ok = true;
    for (const f of FLEET) {
      let placed = false;
      for (let t = 0; t < 300 && !placed; t++) {
        const cells = shipCells(Math.floor(Math.random() * N * N), f.len, Math.random() < 0.5);
        if (canPlace(ships, cells)) { ships.push({ len: f.len, cells }); placed = true; }
      }
      if (!placed) { ok = false; break; }
    }
    if (ok) return ships;
  }
  throw new Error("Keine Aufstellung gefunden");
}

export const isComplete = (ships) => ships.length === FLEET.length && ships.every(Boolean);

// shots: Schüsse auf diese Flotte
export function fleetStatus(ships, shots) {
  const hit = new Set(shots);
  return ships.map((s) => ({ ...s, sunk: s.cells.every((i) => hit.has(i)), hits: s.cells.filter((i) => hit.has(i)).length }));
}
export const allSunk = (ships, shots) => fleetStatus(ships, shots).every((s) => s.sunk);
export const isHit = (ships, i) => ships.some((s) => s.cells.includes(i));

// Felder rund um versenkte Schiffe (dort kann nichts mehr sein)
export function waterAroundSunk(ships, shots) {
  const out = new Set();
  for (const s of fleetStatus(ships, shots)) if (s.sunk) for (const i of s.cells) around(i).forEach((j) => out.add(j));
  for (const s of ships) for (const i of s.cells) out.delete(i);
  return out;
}

/* ───────── Bot: sucht, dann versenkt er gezielt ───────── */
// view: [{ i, hit, sunkCells: [...]|null }] – was der Bot über seine eigenen Schüsse weiß
export function botShot(view, level = "normal") {
  const shot = new Set(view.map((v) => v.i));
  const sunkCells = new Set(view.flatMap((v) => v.sunkCells || []));
  const excluded = new Set(shot);
  for (const i of sunkCells) around(i).forEach((j) => excluded.add(j));
  const free = [];
  for (let i = 0; i < N * N; i++) if (!excluded.has(i)) free.push(i);
  const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
  if (!free.length) { for (let i = 0; i < N * N; i++) if (!shot.has(i)) return i; }

  const open = view.filter((v) => v.hit && !sunkCells.has(v.i)).map((v) => v.i);
  const sloppy = level === "easy" && Math.random() < 0.35;
  if (open.length && !sloppy) {
    if (open.length >= 2) {
      const sameRow = open.every((i) => Math.floor(i / N) === Math.floor(open[0] / N));
      const sorted = [...open].sort((a, b) => a - b);
      const step = sameRow ? 1 : N;
      const ends = [sorted[0] - step, sorted[sorted.length - 1] + step].filter((i) => i >= 0 && i < N * N && (!sameRow || Math.floor(i / N) === Math.floor(sorted[0] / N)) && !excluded.has(i));
      if (ends.length) return pick(ends);
    }
    const cand = [...new Set(open.flatMap(cross))].filter((i) => !excluded.has(i));
    if (cand.length) return pick(cand);
  }
  if (level !== "easy") {
    const parity = free.filter((i) => (Math.floor(i / N) + (i % N)) % 2 === 0);
    if (parity.length) return pick(parity);
  }
  return pick(free);
}
