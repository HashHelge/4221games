// Engine für die Schach-Bots.
// Bevorzugt Stockfish 10 (läuft im Hintergrund im Browser), sonst eine kleine eigene Engine.

const STOCKFISH_URL = "https://cdnjs.cloudflare.com/ajax/libs/stockfish.js/10.0.2/stockfish.js";
const MULTIPV = 5;

let sf = null;          // { worker, listeners }
let sfReady = null;     // Promise<boolean>

function bootStockfish() {
  if (sfReady) return sfReady;
  sfReady = new Promise((resolve) => {
    let worker;
    try {
      const src = `importScripts(${JSON.stringify(STOCKFISH_URL)});`;
      worker = new Worker(URL.createObjectURL(new Blob([src], { type: "text/javascript" })));
    } catch (e) { console.warn("Stockfish nicht startbar", e); return resolve(false); }
    const listeners = new Set();
    worker.onmessage = (e) => { const line = typeof e.data === "string" ? e.data : ""; listeners.forEach((fn) => fn(line)); };
    worker.onerror = (e) => { e.preventDefault?.(); console.warn("Stockfish nicht verfügbar – nutze Ersatz-Engine"); resolve(false); };
    const timer = setTimeout(() => { console.warn("Stockfish antwortet nicht"); resolve(false); }, 15000);
    const onLine = (line) => {
      if (line === "uciok") {
        worker.postMessage(`setoption name MultiPV value ${MULTIPV}`);
        worker.postMessage("isready");
      } else if (line === "readyok") {
        clearTimeout(timer); listeners.delete(onLine);
        sf = { worker, listeners };
        resolve(true);
      }
    };
    listeners.add(onLine);
    worker.postMessage("uci");
  });
  return sfReady;
}

function stockfishAnalyse(fen, depth) {
  return new Promise((resolve) => {
    const lines = new Map();
    const parse = (line) => {
      if (line.startsWith("info") && line.includes(" pv ")) {
        const k = +(/ multipv (\d+)/.exec(line)?.[1] || 1);
        const cp = / score cp (-?\d+)/.exec(line);
        const mate = / score mate (-?\d+)/.exec(line);
        const pv = / pv (\S+)/.exec(line);
        if (!pv) return;
        const score = cp ? +cp[1] : mate ? (+mate[1] > 0 ? 100000 - +mate[1] * 100 : -100000 - +mate[1] * 100) : 0;
        lines.set(k, { uci: pv[1], score });
      } else if (line.startsWith("bestmove")) {
        sf.listeners.delete(parse);
        clearTimeout(guard);
        const out = [...lines.values()].sort((a, b) => b.score - a.score);
        if (!out.length) { const bm = line.split(" ")[1]; if (bm && bm !== "(none)") out.push({ uci: bm, score: 0 }); }
        resolve(out);
      }
    };
    const guard = setTimeout(() => sf.worker.postMessage("stop"), 12000);
    sf.listeners.add(parse);
    sf.worker.postMessage("ucinewgame");
    sf.worker.postMessage(`position fen ${fen}`);
    sf.worker.postMessage(`go depth ${depth}`);
  });
}

/* ───────── Kleine Ersatz-Engine (falls Stockfish nicht lädt) ───────── */

const VAL = { p: 100, n: 320, b: 330, r: 500, q: 900, k: 0 };
// Figurentabellen aus Sicht von Weiß, Index 0 = a8
const PST = {
  p: [0,0,0,0,0,0,0,0, 50,50,50,50,50,50,50,50, 10,10,20,30,30,20,10,10, 5,5,10,25,25,10,5,5, 0,0,0,20,20,0,0,0, 5,-5,-10,0,0,-10,-5,5, 5,10,10,-20,-20,10,10,5, 0,0,0,0,0,0,0,0],
  n: [-50,-40,-30,-30,-30,-30,-40,-50, -40,-20,0,0,0,0,-20,-40, -30,0,10,15,15,10,0,-30, -30,5,15,20,20,15,5,-30, -30,0,15,20,20,15,0,-30, -30,5,10,15,15,10,5,-30, -40,-20,0,5,5,0,-20,-40, -50,-40,-30,-30,-30,-30,-40,-50],
  b: [-20,-10,-10,-10,-10,-10,-10,-20, -10,0,0,0,0,0,0,-10, -10,0,5,10,10,5,0,-10, -10,5,5,10,10,5,5,-10, -10,0,10,10,10,10,0,-10, -10,10,10,10,10,10,10,-10, -10,5,0,0,0,0,5,-10, -20,-10,-10,-10,-10,-10,-10,-20],
  r: [0,0,0,0,0,0,0,0, 5,10,10,10,10,10,10,5, -5,0,0,0,0,0,0,-5, -5,0,0,0,0,0,0,-5, -5,0,0,0,0,0,0,-5, -5,0,0,0,0,0,0,-5, -5,0,0,0,0,0,0,-5, 0,0,0,5,5,0,0,0],
  q: [-20,-10,-10,-5,-5,-10,-10,-20, -10,0,0,0,0,0,0,-10, -10,0,5,5,5,5,0,-10, -5,0,5,5,5,5,0,-5, 0,0,5,5,5,5,0,-5, -10,5,5,5,5,5,0,-10, -10,0,5,0,0,0,0,-10, -20,-10,-10,-5,-5,-10,-10,-20],
  k: [-30,-40,-40,-50,-50,-40,-40,-30, -30,-40,-40,-50,-50,-40,-40,-30, -30,-40,-40,-50,-50,-40,-40,-30, -30,-40,-40,-50,-50,-40,-40,-30, -20,-30,-30,-40,-40,-30,-30,-20, -10,-20,-20,-20,-20,-20,-20,-10, 20,20,0,0,0,0,20,20, 20,30,10,0,0,10,30,20]
};

function evaluate(g) {
  let s = 0;
  const b = g.board();
  for (let r = 0; r < 8; r++) for (let f = 0; f < 8; f++) {
    const p = b[r][f];
    if (!p) continue;
    const idx = p.color === "w" ? r * 8 + f : (7 - r) * 8 + f;
    const v = VAL[p.type] + PST[p.type][idx];
    s += p.color === "w" ? v : -v;
  }
  return g.turn() === "w" ? s : -s;
}

function ordered(g) {
  return g.moves({ verbose: true }).sort((a, b) => (b.captured ? VAL[b.captured] * 10 - VAL[b.piece] : 0) - (a.captured ? VAL[a.captured] * 10 - VAL[a.piece] : 0));
}

function quiesce(g, alpha, beta, depth) {
  const stand = evaluate(g);
  if (depth === 0 || stand >= beta) return stand;
  if (stand > alpha) alpha = stand;
  for (const m of ordered(g)) {
    if (!m.captured && !m.promotion) continue;
    g.move(m);
    const sc = -quiesce(g, -beta, -alpha, depth - 1);
    g.undo();
    if (sc >= beta) return sc;
    if (sc > alpha) alpha = sc;
  }
  return alpha;
}

function search(g, depth, alpha, beta) {
  if (g.isCheckmate()) return -100000;
  if (g.isDraw()) return 0;
  if (depth === 0) return quiesce(g, alpha, beta, 4);
  let best = -Infinity;
  for (const m of ordered(g)) {
    g.move(m);
    const sc = -search(g, depth - 1, -beta, -alpha);
    g.undo();
    if (sc > best) best = sc;
    if (sc > alpha) alpha = sc;
    if (alpha >= beta) break;
  }
  return best;
}

function builtinAnalyse(fen, Chess, depth = 2) {
  const g = new Chess(fen);
  const out = [];
  for (const m of ordered(g)) {
    g.move(m);
    const sc = -search(g, depth - 1, -Infinity, Infinity);
    g.undo();
    out.push({ uci: m.from + m.to + (m.promotion || ""), score: sc });
  }
  return out.sort((a, b) => b.score - a.score).slice(0, MULTIPV);
}

/* ───────── Öffentliche Schnittstelle ───────── */

export async function engineKind() {
  return (await bootStockfish()) ? "stockfish" : "builtin";
}

// Liefert bis zu 5 Kandidatenzüge mit Bewertung (Centipawns aus Sicht der Seite am Zug), beste zuerst.
export async function analyse(fen, depth, Chess) {
  if (await bootStockfish()) return stockfishAnalyse(fen, depth);
  await new Promise((r) => setTimeout(r, 20)); // Oberfläche erst zeichnen lassen
  return builtinAnalyse(fen, Chess, 2);
}

export function warmUp() { bootStockfish(); }
