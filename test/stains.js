// Stains: paint left on the page because the next frame did not clear it.
//
// Each frame clears what the last one said it painted (_dirtyPrev, a union
// of _markDirty and _cursorBounds). Paint that lands outside that rect stays
// on the canvas for good. This drives the real painters through a canvas
// that follows save/restore, translate and scale, and measures how far, in
// px, anything painted inside the canvas's region fell outside what the next
// frame clears. 0 is clean.
const goldens = require("./goldens");

// A 2D context that keeps the box of all it paints, in page coordinates.
function boxCtx() {
  const state = { globalAlpha: 1, lineWidth: 1, shadowBlur: 0, shadowColor: "", fillStyle: "#000", strokeStyle: "#000", font: "16px x" };
  let m = [1, 1, 0, 0], stack = [], path = [];
  const box = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  const at = (x, y) => [x * m[0] + m[2], y * m[1] + m[3]];
  const grow = (pts, pad) => {
    if (!(state.globalAlpha > 0.004)) return;
    for (const [x, y] of pts) {
      if (x - pad < box.x0) box.x0 = x - pad;
      if (y - pad < box.y0) box.y0 = y - pad;
      if (x + pad > box.x1) box.x1 = x + pad;
      if (y + pad > box.y1) box.y1 = y + pad;
    }
  };
  const rect = (x, y, w, h) => [at(x, y), at(x + w, y + h)];
  const known = {
    save() { stack.push([m.slice(), Object.assign({}, state)]); },
    restore() { const s = stack.pop(); if (s) { m = s[0]; Object.assign(state, s[1]); } },
    translate(x, y) { m = [m[0], m[1], m[2] + x * m[0], m[3] + y * m[1]]; },
    scale(x, y) { m = [m[0] * x, m[1] * y, m[2], m[3]]; },
    setTransform() { /* the region's origin: page coordinates stay page coordinates */ },
    beginPath() { path = []; },
    moveTo(x, y) { path.push(at(x, y)); },
    lineTo(x, y) { path.push(at(x, y)); },
    arcTo(x1, y1, x2, y2) { path.push(at(x1, y1), at(x2, y2)); },
    quadraticCurveTo(x1, y1, x2, y2) { path.push(at(x1, y1), at(x2, y2)); },
    bezierCurveTo(x1, y1, x2, y2, x, y) { path.push(at(x1, y1), at(x2, y2), at(x, y)); },
    arc(x, y, r) { path.push(at(x - r, y - r), at(x + r, y + r)); },
    rect(x, y, w, h) { path.push(...rect(x, y, w, h)); },
    roundRect(x, y, w, h) { path.push(...rect(x, y, w, h)); },
    fill() { grow(path, 0); },
    stroke() { grow(path, state.lineWidth / 2); },
    fillRect(x, y, w, h) { grow(rect(x, y, w, h), 0); },
    strokeRect(x, y, w, h) { grow(rect(x, y, w, h), state.lineWidth / 2); },
    measureText: (t) => ({ width: 8 * String(t).length, actualBoundingBoxAscent: 8, actualBoundingBoxDescent: 2 }),
    createLinearGradient: () => ({ addColorStop() {} }), createRadialGradient: () => ({ addColorStop() {} }), createConicGradient: () => ({ addColorStop() {} }),
    createPattern: () => ({ setTransform() {} }), getLineDash: () => [], isPointInPath: () => false,
    getImageData: () => ({ data: new Uint8ClampedArray(4), width: 1, height: 1 }),
  };
  const ctx = new Proxy({}, {
    get(_, p) { return p in known ? known[p] : p in state ? state[p] : p === "canvas" ? { width: 0, height: 0 } : () => {}; },
    set(_, p, v) { state[p] = v; return true; },
  });
  return { ctx, box, reset() { box.x0 = box.y0 = Infinity; box.x1 = box.y1 = -Infinity; } };
}

// The most px any frame painted past what the next one clears, over a jump
// from `from` to `to` ([x, top]). `caps` holds Caps Lock on. `each`, if
// given, sees the engine and the painted box after every frame.
function stain(T, Plugin, look, from, to, { caps = false, frames = 60, ms = 8, each } = {}) {
  return goldens.pinned((clock) => {
    const e = goldens.makeGoldenEngine(T, Plugin, look, []);
    const rec = boxCtx();
    e.ctx = rec.ctx;
    e._capsOn = caps;
    let worst = 0;
    const step = (c) => {
      clock.t += ms;
      rec.reset();
      goldens.frame(e, c);
      const b = rec.box, r = e._canvasRect, d = e._dirtyPrev;
      if (r && b.x1 > b.x0) {
        // Outside the region nothing is painted: the canvas ends there.
        const x0 = Math.max(b.x0, r.x), y0 = Math.max(b.y0, r.y), x1 = Math.min(b.x1, r.x + r.w), y1 = Math.min(b.y1, r.y + r.h);
        if (x1 > x0 && y1 > y0) worst = Math.max(worst, d ? Math.max(d.x - x0, d.y - y0, x1 - (d.x + d.w), y1 - (d.y + d.h)) : Infinity);
      }
      if (each) each(e, b);
    };
    const a = goldens.caretAt(from[0], from[1], 10, "a"), z = goldens.caretAt(to[0], to[1], 400, "z");
    for (let i = 0; i < 40; i++) step(a);
    for (let i = 0; i < frames; i++) step(z);
    return Math.max(0, worst);
  });
}

module.exports = { boxCtx, stain };
