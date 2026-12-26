// Part of the plugin class, by effect (HANDOFF §1.17): the methods below are
// gathered into effectsMethods (effects.ts) and assigned onto
// CursorSmithPlugin.prototype, so every `this.x` read and every test reach
// them exactly as before. `this` is the plugin.
//
// Caps Lock and Shift (1.7.7, "a caps lock or when shift is pressed effect.
// invert color of cursor and make it a bit bigger ... desktop only"; then
// "we need to make it work for all efects"): while Caps Lock is on, or
// Shift is held on its own, the cursor and every effect it throws off flip
// to their opposite colors - the whole canvas's hue turned half the wheel
// (_capsCanvas), a white or gray cursor to the accent (capsColor, through
// getBaseColor and gradientStops) - and the cursor grows a little from its
// foot (_capsGrow, round the painters' bodies). It eases in and out
// (CAPS_EASE_MS) rather than jumping. Shift with Ctrl, Alt or Cmd is a
// shortcut, not a capital: no look then. In Vim, Caps Lock shows in every
// mode (in Normal mode it is the warning you want), Shift only in insert
// and replace (it runs commands in the others). The mouse reads Caps Lock
// too, so it is right after coming back from another app. Phones report
// neither key, and the setting is hidden there.
//
// Backspace and Delete (1.7.7, "add backspace and delete inverted colors on
// appearence too ... so even if you dont pick an eater it works"): the same
// flip while you delete - for a moment after each Backspace or Delete (held,
// it stays), and for as long as an eater has the cursor. The flip is its
// own eased channel (flipAmount), wanted by either; the grow is Caps Lock
// and Shift's alone (capsAmount). On a phone too (the delete arrives as an
// input event there).
import { Platform } from "obsidian";
import { capsColor } from "../util/color";
import type { Quad, QuadKey } from "../types";
import type CursorSmithPlugin from "../plugin";

// How much bigger the cursor grows (a Line: much thicker, barely taller -
// grown 15% from its foot it reached into the line above), and the ease's
// time constant: about 80 ms to get there.
export const CAPS_GROW = 0.15;
export const CAPS_GROW_LINE_W = 0.5, CAPS_GROW_LINE_H = 0.06;
export const CAPS_EASE_MS = 28;
// How long the flip stays after a Backspace or Delete (a held key repeats
// well inside it).
export const DELETE_INVERT_MS = 300;
// A white or gray cursor's stand-in when Obsidian's accent cannot be read.
const CAPS_FALLBACK = "#ffb000";

// The look's amount, eased toward `on` over `dt` ms. Pure.
export function capsEase(amt: number, on: boolean, dt: number): number {
  const target = on ? 1 : 0;
  const next = target + (amt - target) * Math.exp(-Math.max(0, dt) / CAPS_EASE_MS);
  return Math.abs(next - target) < 0.01 ? target : next;
}

// How the cursor is grown, `k` of the way in: a Box or an Underline the
// same both ways from its foot; a Line thicker and a little taller, from
// its middle. Pure.
export function capsScale(k: number, line: boolean) {
  return line
    ? { sx: 1 + CAPS_GROW_LINE_W * k, sy: 1 + CAPS_GROW_LINE_H * k, foot: false }
    : { sx: 1 + CAPS_GROW * k, sy: 1 + CAPS_GROW * k, foot: true };
}

// What a key event says: Caps Lock on, Shift held on its own. Pure.
export function capsKeys(e: { shiftKey: boolean; ctrlKey: boolean; altKey: boolean; metaKey: boolean; getModifierState?: (k: string) => boolean }) {
  return {
    caps: typeof e.getModifierState === "function" && !!e.getModifierState("CapsLock"),
    shift: !!e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey,
  };
}

export const effectsCapsMethods = {
  // Every keydown and keyup (plugin.ts): the keys' state, and a frame when
  // it changed (the release of Shift is a keyup, which wakes nothing else).
  _capsKey(this: CursorSmithPlugin, e: KeyboardEvent) {
    if (Platform.isMobile) return;
    const k = capsKeys(e);
    if (k.caps === this._capsOn && k.shift === this._shiftHeld) return;
    this._capsOn = k.caps;
    this._shiftHeld = k.shift;
    this._capsChanged();
  },

  // The keys changed: when (the ease starts there, not at the last frame
  // drawn - after a while idle that was a jump straight to the end, which
  // the frame governor took for nothing moving, and the frame went
  // unpainted: Shift could not be tapped), and a frame.
  _capsChanged(this: CursorSmithPlugin) {
    this._capsChangeT = performance.now();
    this._markActivity("key");
  },

  // The mouse moving or pressed (plugin.ts): Caps Lock as it is now - it
  // may have changed in another app. Not Shift: a Shift-click selects.
  _capsPointer(this: CursorSmithPlugin, e: MouseEvent) {
    if (Platform.isMobile || typeof e.getModifierState !== "function") return;
    const caps = !!e.getModifierState("CapsLock");
    if (caps === this._capsOn) return;
    this._capsOn = caps;
    this._capsChanged();
  },

  // A Backspace or Delete (plugin.ts: the key, or the input event where
  // keys are not reported): the flip on, for DELETE_INVERT_MS from now.
  // The moment is kept whatever the setting: the effects' "When" reads it
  // (_deleting).
  _deleteFlip(this: CursorSmithPlugin) {
    const now = performance.now();
    const was = now - this._deleteT < DELETE_INVERT_MS;
    this._deleteT = now;
    if (!this.look.deleteInvert) return;
    if (!was) this._capsChangeT = now;
    this._markActivity("key");
  },

  // Whether `now` is a moment of deleting: within DELETE_INVERT_MS of the
  // last Backspace or Delete (a held key repeats inside it).
  _deleting(this: CursorSmithPlugin, now: number): boolean {
    return now - this._deleteT < DELETE_INVERT_MS;
  },

  // The window losing focus: a Shift held through Alt+Tab never sends its
  // keyup here.
  _capsBlur(this: CursorSmithPlugin) {
    if (!this._shiftHeld) return;
    this._shiftHeld = false;
    this._capsChanged();
  },

  // Whether the look is wanted now: the setting on, on a desktop, and Caps
  // Lock on - or Shift held, outside a Vim mode where Shift runs commands -
  // each as its sub-option allows.
  _capsWanted(this: CursorSmithPlugin): boolean {
    const look = this.look;
    if (!look.capsLook || Platform.isMobile) return false;
    if (this._capsOn && look.capsLookCapsLock !== false) return true;
    if (!this._shiftHeld || look.capsLookShift === false) return false;
    const mode = this.lookVimMode();
    return !mode || mode === "insert" || mode === "replace";
  },

  // How far the look is in at `now` (0 none, 1 all), eased: toward what
  // was wanted until the keys changed, toward what is wanted since.
  capsAmount(this: CursorSmithPlugin, now: number): number {
    const s = this._caps || (this._caps = { amt: 0, at: now, on: false });
    const on = this._capsWanted();
    if (on !== s.on) {
      const t = Math.min(now, Math.max(s.at, this._capsChangeT));
      if (t > s.at) { s.amt = capsEase(s.amt, s.on, t - s.at); s.at = t; }
      s.on = on;
    }
    if (now > s.at) { s.amt = capsEase(s.amt, on, now - s.at); s.at = now; }
    return s.amt;
  },

  // Whether the colors are wanted flipped at `now`: by Caps Lock and Shift
  // (Invert colors on), or by a delete - the last within DELETE_INVERT_MS,
  // or an eater (effects-eaters.ts) still having the cursor.
  _flipWanted(this: CursorSmithPlugin, now: number): boolean {
    const look = this.look;
    if (look.capsLookInvert !== false && this._capsWanted()) return true;
    if (!look.deleteInvert) return false;
    return now - this._deleteT < DELETE_INVERT_MS || (!!this._eat && !this._eat.exit);
  },

  // How far the colors are flipped at `now` (0 none, 1 all), eased as
  // capsAmount is - from the key that changed it, not the last frame drawn.
  flipAmount(this: CursorSmithPlugin, now: number): number {
    const s = this._flip || (this._flip = { amt: 0, at: now, on: false });
    const on = this._flipWanted(now);
    if (on !== s.on) {
      const t = Math.min(now, Math.max(s.at, this._capsChangeT));
      if (t > s.at) { s.amt = capsEase(s.amt, s.on, t - s.at); s.at = t; }
      s.on = on;
    }
    if (now > s.at) { s.amt = capsEase(s.amt, on, now - s.at); s.at = now; }
    return s.amt;
  },

  // Whether either is still easing (the frame governor keeps the frames
  // coming). A pure read, as the governor's must be: the amounts as last
  // drawn, against what is wanted now.
  capsMoving(this: CursorSmithPlugin, now: number): boolean {
    return (this._caps ? this._caps.amt : 0) !== (this._capsWanted() ? 1 : 0)
      || (this._flip ? this._flip.amt : 0) !== (this._flipWanted(now) ? 1 : 0);
  },

  // The look's part of a static frame's signature (_frameSignature): wanted
  // or not, and how far in as last drawn.
  _capsSig(this: CursorSmithPlugin): string {
    return (this._capsWanted() ? "C" : "c") + Math.round((this._caps ? this._caps.amt : 0) * 100)
      + (this._flipWanted(performance.now()) ? "F" : "f") + Math.round((this._flip ? this._flip.amt : 0) * 100);
  },

  // A color the cursor is painted in, as far as the look is in: a white or
  // gray one toward the accent (capsColor); the canvas's turn does the rest.
  _capsFlip(this: CursorSmithPlugin, hex: string): string {
    const k = this.flipAmount(performance.now());
    return k > 0 ? capsColor(hex, k, this._capsAccent()) : hex;
  },

  // Obsidian's accent as hex (a color the canvas reads back as one), read
  // at most once a second - it changes only with the theme.
  _capsAccent(this: CursorSmithPlugin): string {
    const now = performance.now();
    const c = this._capsAccentCache;
    if (c && now - c.t < 1000) return c.hex;
    let hex = CAPS_FALLBACK;
    const ctx = this.ctx;
    const doc = this.canvas ? this.canvas.ownerDocument : document;
    const v = doc.body ? getComputedStyle(doc.body).getPropertyValue("--interactive-accent").trim() : "";
    if (v && ctx) {
      const was = ctx.fillStyle;
      ctx.fillStyle = CAPS_FALLBACK;
      ctx.fillStyle = v;
      const got = String(ctx.fillStyle);
      ctx.fillStyle = was;
      if (got[0] === "#") hex = got;
    }
    this._capsAccentCache = { hex, t: now };
    return hex;
  },

  // Every effect at once: the canvas's hue turned half the wheel as far as
  // the look is in (a CSS filter: the compositor's work, nothing redrawn).
  // Written only on change, as applyCanvasBlend's blend is.
  _capsCanvas(this: CursorSmithPlugin, now: number) {
    const el = this.canvas;
    if (!el) return;
    // The torch's two layers too ("torch too": its own canvases, the glow's
    // warm light turning with the rest; the darkness, black, stays), read
    // off their own style - they are rebuilt on their own schedule.
    const turn = this._capsFilter;
    for (const t of [this.overlay, this.glowEl]) if (t && t.style.filter !== turn) t.style.filter = turn;
    // Both channels advanced every frame drawn: the grow's too, which only
    // the painters read - with Grow off it would never settle, and the frame
    // governor would keep the loop hot for it (capsMoving).
    this.capsAmount(now);
    const k = this.flipAmount(now);
    const want = k > 0 ? `hue-rotate(${Math.round(180 * k)}deg)` : "";
    if (this._capsFilter === want) return;
    this._capsFilter = want;
    el.style.filter = want;
    for (const t of [this.overlay, this.glowEl]) if (t) t.style.filter = want;
  },

  // The scale the cursor is grown by, as last eased (capsAmount), or null
  // while it is its own size.
  _capsScaleNow(this: CursorSmithPlugin, line: boolean) {
    const k = this.look.capsLookGrow === false || !this._caps ? 0 : this._caps.amt;
    return k > 0 ? capsScale(k, line) : null;
  },

  // Grows what is painted next - the cursor in its rect (x, y, w, h), a
  // Line or not (capsScale) - as far as the look is in. Inside the caller's
  // save/restore.
  //
  // For what stands at the cursor only. Anything placed on the page itself
  // is thrown away from the cursor by the scale, the further the more: the
  // smear takes that back out (_capsTravel), an eater is not drawn in here
  // at all (_capsRect).
  _capsGrow(this: CursorSmithPlugin, ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, now: number, line = false) {
    this.capsAmount(now);
    const s = this._capsScaleNow(line);
    if (!s) return;
    const cx = x + w / 2, cy = s.foot ? y + h : y + h / 2;
    ctx.translate(cx, cy);
    ctx.scale(s.sx, s.sy);
    ctx.translate(-cx, -cy);
  },

  // The smear's corners `q` for painting inside _capsGrow, over the resting
  // cursor's own `rest`: how far each corner has travelled, with the scale
  // taken out. Scaled, each lands where the smear has it plus what the
  // cursor grew by there, so a grown cursor drags a tail as thick as itself
  // and no longer than before. It was the whole quad that was scaled: a
  // Line's smear came out half as long again, past the text it left and
  // past what the next frame clears, and stayed on the page in pieces, one
  // a frame (issue #68).
  _capsTravel(this: CursorSmithPlugin, q: Quad, rest: Quad): Quad {
    const s = this._capsScaleNow(this.styleFor("cursorStyle") === "Line");
    if (!s) return q;
    const at = (k: QuadKey) => ({ x: rest[k].x + (q[k].x - rest[k].x) / s.sx, y: rest[k].y + (q[k].y - rest[k].y) / s.sy });
    return { tl: at("tl"), tr: at("tr"), br: at("br"), bl: at("bl") };
  },

  // The cursor's rect as _capsGrow would grow it, for an eater to start from
  // and go back to. An eater draws the letters it takes where they stood on
  // the page, so it is drawn outside the scale: inside it, a word deleted
  // with Caps Lock on was eaten beside where it was.
  _capsRect(this: CursorSmithPlugin, x: number, y: number, w: number, h: number, now: number, line = false) {
    this.capsAmount(now);
    const s = this._capsScaleNow(line);
    if (!s) return { x, y, w, h };
    return { x: x + (w - w * s.sx) / 2, y: s.foot ? y + h - h * s.sy : y + (h - h * s.sy) / 2, w: w * s.sx, h: h * s.sy };
  },
};
