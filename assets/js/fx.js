/* Cinematic background: rising electric-blue flame embers, neon-green sparks and occasional
 * forked lightning. A single canvas replaces the 3 canvases + rain DOM nodes the old pages each ran.
 * - Pauses when the tab is hidden (saves battery)
 * - Respects prefers-reduced-motion (renders one static frame)
 * - Caps device pixel ratio and scales particle count to screen area */
import { prefersReducedMotion } from "./util.js";

export function startFx(canvas) {
  const ctx = canvas.getContext("2d", { alpha: true });
  let w = 0, h = 0, dpr = 1, embers = [], bolts = [], flash = 0, raf = 0, last = 0, nextBolt = 2500;
  const reduced = prefersReducedMotion();

  function resize() {
    dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    w = innerWidth; h = innerHeight;
    canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
    canvas.style.width = w + "px"; canvas.style.height = h + "px";
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const count = Math.round(Math.min(110, Math.max(28, (w * h) / 16000)));
    embers = Array.from({ length: count }, () => spawn(true));
  }

  function spawn(anywhere) {
    const green = Math.random() < 0.14;
    return {
      x: Math.random() * w,
      y: anywhere ? Math.random() * h : h + 20 + Math.random() * 60,
      r: 0.6 + Math.random() * (green ? 1.6 : 2.6),
      vy: 0.25 + Math.random() * 0.9,
      vx: (Math.random() - 0.5) * 0.35,
      wobble: Math.random() * Math.PI * 2,
      hue: green ? 140 + Math.random() * 15 : 195 + Math.random() * 25,
      a: 0.25 + Math.random() * 0.55,
    };
  }

  function makeBolt() {
    const x = w * (0.1 + Math.random() * 0.8);
    const pts = [[x, -10]];
    let cx = x, cy = -10;
    const end = h * (0.35 + Math.random() * 0.4);
    while (cy < end) { cy += 14 + Math.random() * 26; cx += (Math.random() - 0.5) * 46; pts.push([cx, cy]); }
    const branches = [];
    for (let i = 2; i < pts.length - 2; i++) {
      if (Math.random() < 0.18) {
        const b = [pts[i]]; let bx = pts[i][0], by = pts[i][1];
        for (let j = 0; j < 4; j++) { by += 12 + Math.random() * 18; bx += (Math.random() - 0.4) * 40 * (Math.random() < 0.5 ? -1 : 1); b.push([bx, by]); }
        branches.push(b);
      }
    }
    return { pts, branches, life: 1 };
  }

  function strokePath(pts, width, color) {
    ctx.beginPath(); ctx.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
    ctx.lineWidth = width; ctx.strokeStyle = color; ctx.stroke();
  }

  function frame(ts) {
    raf = requestAnimationFrame(frame);
    const dt = Math.min(50, ts - (last || ts)); last = ts;
    ctx.clearRect(0, 0, w, h);

    if (flash > 0) { ctx.fillStyle = `rgba(80,170,255,${flash * 0.07})`; ctx.fillRect(0, 0, w, h); flash -= dt / 400; }

    ctx.globalCompositeOperation = "lighter";
    for (const e of embers) {
      e.wobble += dt * 0.002;
      e.y -= e.vy * dt * 0.06;
      e.x += (e.vx + Math.sin(e.wobble) * 0.15) * dt * 0.06;
      const fade = Math.min(1, e.y / (h * 0.9));
      if (e.y < -20) Object.assign(e, spawn(false));
      const rad = e.r * 4;
      const g = ctx.createRadialGradient(e.x, e.y, 0, e.x, e.y, rad);
      g.addColorStop(0, `hsla(${e.hue},100%,72%,${e.a * fade})`);
      g.addColorStop(0.4, `hsla(${e.hue},100%,55%,${e.a * fade * 0.35})`);
      g.addColorStop(1, "transparent");
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(e.x, e.y, rad, 0, Math.PI * 2); ctx.fill();
    }

    nextBolt -= dt;
    if (nextBolt <= 0) { bolts.push(makeBolt()); flash = 1; nextBolt = 5000 + Math.random() * 9000; }
    ctx.lineCap = "round"; ctx.lineJoin = "round";
    for (const b of bolts) {
      const a = Math.max(0, b.life);
      ctx.shadowBlur = 18; ctx.shadowColor = `rgba(60,170,255,${a})`;
      strokePath(b.pts, 5, `rgba(30,140,255,${a * 0.35})`);
      strokePath(b.pts, 1.6, `rgba(210,240,255,${a})`);
      for (const br of b.branches) strokePath(br, 1, `rgba(120,200,255,${a * 0.7})`);
      b.life -= dt / (b.life > 0.6 ? 90 : 260); // quick strike, slower fade
    }
    ctx.shadowBlur = 0;
    bolts = bolts.filter(b => b.life > 0);
    ctx.globalCompositeOperation = "source-over";
  }

  function start() { if (!raf && !document.hidden) { last = 0; raf = requestAnimationFrame(frame); } }
  function stop() { cancelAnimationFrame(raf); raf = 0; }

  resize();
  addEventListener("resize", () => { resize(); if (reduced) frame(performance.now()), stop(); }, { passive: true });
  if (reduced) { frame(performance.now()); stop(); return; }
  document.addEventListener("visibilitychange", () => (document.hidden ? stop() : start()));
  start();
}
