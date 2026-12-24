// Schneeflocken über der ganzen Seite. An/aus steuert das Admin-Tool (site_config.snow).
// Wird von theme.js auf jeder Seite nachgeladen. Rein dekorativ: liegt unter Dialogen
// und lässt Klicks durch. Bei "Bewegung reduzieren" im Betriebssystem bleibt es aus.
import { getSupabase, supabaseConfigured } from "./common.js";

const REDUCED = window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;

async function snowOn() {
  // Übungsmodus / Tabelle fehlt: standardmäßig an, passend zur Jahreszeit.
  if (!supabaseConfigured()) return true;
  try {
    const sb = await getSupabase();
    const { data, error } = await sb.from("site_config").select("snow").eq("id", 1).maybeSingle();
    if (error) return true;
    return data?.snow !== false;
  } catch { return true; }
}

function start() {
  if (document.getElementById("snowCanvas")) return;
  const canvas = document.createElement("canvas");
  canvas.id = "snowCanvas";
  Object.assign(canvas.style, {
    position: "fixed", inset: "0", width: "100%", height: "100%",
    pointerEvents: "none", zIndex: "30"
  });
  canvas.setAttribute("aria-hidden", "true");
  document.body.appendChild(canvas);
  const ctx = canvas.getContext("2d");

  // Flockenfarbe passend zum Modus: im Dunkelmodus weiß, im Hellmodus ein weiches Blaugrau,
  // damit die Flocken auf hellem Hintergrund sichtbar sind.
  let flakeColor = "#ffffff";
  function updateColor() {
    const t = root.getAttribute("data-theme")
      || (window.matchMedia && matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
    flakeColor = t === "dark" ? "#ffffff" : "#8aa4bd";
  }
  var root = document.documentElement;
  updateColor();
  new MutationObserver(updateColor).observe(root, { attributes: true, attributeFilter: ["data-theme"] });
  if (window.matchMedia) matchMedia("(prefers-color-scheme: dark)").addEventListener("change", updateColor);

  let w = 0, h = 0, dpr = Math.min(window.devicePixelRatio || 1, 2);
  let flakes = [];
  function resize() {
    w = window.innerWidth; h = window.innerHeight;
    canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    // Menge an die Fläche koppeln, aber deckeln (Handy -> weniger, großer Schirm -> mehr)
    const target = Math.min(90, Math.round((w * h) / 16000));
    if (flakes.length < target) {
      while (flakes.length < target) flakes.push(makeFlake(true));
    } else {
      flakes.length = target;
    }
  }
  function makeFlake(anywhere) {
    return {
      x: Math.random() * w,
      y: anywhere ? Math.random() * h : -10,
      r: 1 + Math.random() * 2.6,          // Radius
      sp: 0.3 + Math.random() * 0.9,       // Fallgeschwindigkeit
      drift: -0.5 + Math.random(),         // seitliches Treiben
      sway: Math.random() * Math.PI * 2,   // Phase fürs Pendeln
      op: 0.4 + Math.random() * 0.5
    };
  }

  let raf = null, last = performance.now();
  function frame(now) {
    const dt = Math.min(48, now - last) / 16.67; // in ~60-fps-Schritten, robust gegen Ruckler
    last = now;
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = flakeColor;
    for (const f of flakes) {
      f.y += f.sp * dt;
      f.sway += 0.01 * dt;
      f.x += (f.drift + Math.sin(f.sway) * 0.5) * dt;
      if (f.y > h + 6) { Object.assign(f, makeFlake(false), { x: Math.random() * w }); }
      if (f.x < -6) f.x = w + 6; else if (f.x > w + 6) f.x = -6;
      ctx.globalAlpha = f.op;
      ctx.beginPath();
      ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    raf = requestAnimationFrame(frame);
  }

  resize();
  window.addEventListener("resize", resize);
  // Im Hintergrund-Tab anhalten, spart Akku
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) { if (raf) cancelAnimationFrame(raf); raf = null; }
    else if (!raf) { last = performance.now(); raf = requestAnimationFrame(frame); }
  });
  raf = requestAnimationFrame(frame);
}

(async () => {
  if (REDUCED) return;
  if (await snowOn()) start();
})();
