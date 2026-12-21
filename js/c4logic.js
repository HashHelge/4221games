// Vier gewinnt: 7 Spalten × 6 Reihen. Feld: Array mit 42 Zellen (0 = leer, 1/2 = Spieler), Index = Reihe * 7 + Spalte, Reihe 0 oben.
export const COLS = 7, ROWS = 6;
export const emptyBoard = () => Array(COLS * ROWS).fill(0);
const ORDER = [3, 2, 4, 1, 5, 0, 6];

export function dropRow(b, c) {
  for (let r = ROWS - 1; r >= 0; r--) if (!b[r * COLS + c]) return r;
  return -1;
}
export const validCols = (b) => ORDER.filter((c) => !b[c]);
export const isFull = (b) => b.every((x) => x);

export function findWin(b) {
  const dirs = [[0, 1], [1, 0], [1, 1], [1, -1]];
  for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
    const p = b[r * COLS + c];
    if (!p) continue;
    for (const [dr, dc] of dirs) {
      const line = [r * COLS + c];
      for (let k = 1; k < 4; k++) {
        const rr = r + dr * k, cc = c + dc * k;
        if (rr < 0 || rr >= ROWS || cc < 0 || cc >= COLS || b[rr * COLS + cc] !== p) break;
        line.push(rr * COLS + cc);
      }
      if (line.length === 4) return { p, line };
    }
  }
  return null;
}

/* ───────── Bot ───────── */
const WINDOWS = [];
for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++)
  for (const [dr, dc] of [[0, 1], [1, 0], [1, 1], [1, -1]]) {
    const w = [];
    for (let k = 0; k < 4; k++) { const rr = r + dr * k, cc = c + dc * k; if (rr < 0 || rr >= ROWS || cc < 0 || cc >= COLS) break; w.push(rr * COLS + cc); }
    if (w.length === 4) WINDOWS.push(w);
  }

function evaluate(b, p) {
  const o = 3 - p;
  let s = 0;
  for (let r = 0; r < ROWS; r++) { if (b[r * COLS + 3] === p) s += 3; else if (b[r * COLS + 3] === o) s -= 3; }
  for (const w of WINDOWS) {
    let mine = 0, theirs = 0;
    for (const i of w) { if (b[i] === p) mine++; else if (b[i] === o) theirs++; }
    if (mine && theirs) continue;
    if (mine === 3) s += 5; else if (mine === 2) s += 2;
    if (theirs === 3) s -= 4; else if (theirs === 2) s -= 1;
  }
  return s;
}

function negamax(b, depth, alpha, beta, p) {
  const moves = validCols(b);
  if (!moves.length) return 0;
  // sofort gewinnbar?
  for (const c of moves) { const r = dropRow(b, c); b[r * COLS + c] = p; const w = findWinAt(b, r, c); b[r * COLS + c] = 0; if (w) return 100000 + depth; }
  if (depth === 0) return evaluate(b, p);
  let best = -Infinity;
  for (const c of moves) {
    const r = dropRow(b, c);
    b[r * COLS + c] = p;
    const v = -negamax(b, depth - 1, -beta, -alpha, 3 - p);
    b[r * COLS + c] = 0;
    if (v > best) best = v;
    if (v > alpha) alpha = v;
    if (alpha >= beta) break;
  }
  return best;
}

// Schnelle Gewinnprüfung nur um den letzten Stein herum
export function findWinAt(b, r, c) {
  const p = b[r * COLS + c];
  for (const [dr, dc] of [[0, 1], [1, 0], [1, 1], [1, -1]]) {
    let n = 1;
    for (const s of [1, -1]) {
      let rr = r + dr * s, cc = c + dc * s;
      while (rr >= 0 && rr < ROWS && cc >= 0 && cc < COLS && b[rr * COLS + cc] === p) { n++; rr += dr * s; cc += dc * s; }
    }
    if (n >= 4) return true;
  }
  return false;
}

export const LEVELS = { easy: { depth: 2, random: 0.35 }, mid: { depth: 5, random: 0.08 }, hard: { depth: 8, random: 0 } };

export function botMove(board, p, level = "mid") {
  const L = LEVELS[level] || LEVELS.mid;
  const b = board.slice();
  const moves = validCols(b);
  if (moves.length === 1) return moves[0];
  // Eigener Sieg zuerst, dann Gegnersieg verhindern (leichter Bot übersieht das manchmal)
  for (const who of [p, 3 - p]) {
    for (const c of moves) {
      const r = dropRow(b, c); b[r * COLS + c] = who;
      const w = findWinAt(b, r, c); b[r * COLS + c] = 0;
      if (w && !(who !== p && level === "easy" && Math.random() < 0.3)) return c;
    }
  }
  if (Math.random() < L.random) return moves[Math.floor(Math.random() * moves.length)];
  let best = -Infinity, bestCols = [];
  for (const c of moves) {
    const r = dropRow(b, c);
    b[r * COLS + c] = p;
    const v = -negamax(b, L.depth - 1, -Infinity, Infinity, 3 - p);
    b[r * COLS + c] = 0;
    if (v > best) { best = v; bestCols = [c]; } else if (v === best) bestCols.push(c);
  }
  return bestCols[Math.floor(Math.random() * bestCols.length)];
}
