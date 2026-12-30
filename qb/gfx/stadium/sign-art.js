// The look of each kind of venue's signs: type, grounds, ornaments.
import { kit, palette, face, mix, al, hold, on, L, INK } from "./sign-kit.js";

export const KINDS = ["cauldron", "mast", "halo", "open", "heritage", "span"];
// head face, small face, tracking
const TYPE = [["ital", "lite", 0.01], ["heavy", "sansL", 0.03], ["wide", "thin", 0.06], ["heavy", "lite", 0.02], ["serif", "serif", 0.04], ["heavy", "lite", 0.04]];

export function art(g, theme, look) {
  const K = kit(g), C = palette(theme);
  const { rect, lin, rad, glow, poly, line, disc, ring, box, bar, bars, curve, shape, neon, star, chev, clipR, at, say } = K;
  const kind = Math.max(0, KINDS.indexOf(look.kind)), alt = look.variant === 1, seed = look.seed || 1, st = (look.style || 0) % 4;
  const peaks = (theme.homeKey || (theme.home && theme.home.abbr)) === "DEN";
  const [hf, sf, tr] = TYPE[kind];
  const f = face(hf), sm = face(sf);
  const old = kind === 4, hal = kind === 2, ind = kind === 3;
  let { M, S, D, H, A, T } = C;
  let W = "#f5f6f7", trim = A;
  if (old) {
    // Painted enamel, cream and gilt.
    W = "#f1e6cc"; M = mix(M, "#2a2118", 0.22); S = mix(S, "#1d1712", 0.3); D = mix(D, "#17120e", 0.5);
    A = mix(A, "#c9a45c", 0.3); T = mix(T, "#e2c27a", 0.35); trim = alt ? mix(T, "#e8d9b0", 0.4) : "#c8a45e";
    if (alt) D = mix(D, "#0f1f18", 0.4);
  } else if (ind) {
    D = mix(D, "#1b1c1e", 0.6); S = mix(S, "#2b2d30", 0.45); M = mix(M, "#3a3632", 0.15); W = "#ecebe6";
    if (alt) trim = mix(A, "#b5652e", 0.45);
  } else if (hal) { D = mix(D, "#05070d", 0.6); S = mix(D, M, 0.4); }

  // Headline in the venue's manner.
  const head = (s, x, y, z, c = W, o = {}) => {
    const q = { f, tr, ...o };
    if (o.flat || L(c) < 0.2) return say(s, x, y, z, c, q);
    if (hal) return say(s, x, y, z, c, { ol: [al(o.edge || T, 0.3), 0.12], ...q });
    const e = o.edge || (old ? mix(A, INK, 0.6) : "rgba(0,0,0,0.5)"), d = kind === 1 ? [0, 0.05] : old ? [0.07, 0.07] : [0.05, 0.06];
    return say(s, x, y, z, c, { sh: [e, ...d], ...(old ? { ol: [c, 0.035] } : {}), ...q });
  };
  // Thin type in a deep red is lifted a little to stay legible.
  const fine = L(T) < 0.32 ? mix(T, W, 0.3) : T;
  const small = (s, x, y, z, c = W, o = {}) => say(s, x, y, z, c === T ? fine : c, { f: sm, tr: old ? 0.12 : 0.16, ...o });
  const ghost = (s, x, y, z, c, o = {}) => say(s, x, y, z, null, { f, ol: [c, 0.018], ...o });

  // An abstract emblem: the team's own figure inside the venue's frame.
  const emblem = (x, y, r, c, bg, c2 = c) => {
    const k = seed % 6, q = r * 0.52;
    const frame = (m, cc) => {
      if (old) shape(cc, x - m * 0.85, y - m * 0.9, [x + m * 0.85, y - m * 0.9], [x + m * 0.85, y], [x + m * 0.8, y + m * 0.7, x, y + m * 1.05], [x - m * 0.8, y + m * 0.7, x - m * 0.85, y]);
      else if (ind) { const a = m * 0.95, b = m * 0.55; poly(cc, x - b, y - a, x + b, y - a, x + a, y - b, x + a, y + b, x + b, y + a, x - b, y + a, x - a, y + b, x - a, y - b); }
      else if (kind === 0) bar(cc, x - m, y - m, m * 1.7, m * 2, 0.15);
      else if (kind === 1) disc(cc, x, y, m);
      else star(cc, x, y, m * 1.08, 3, 1);
    };
    if (hal) { disc(bg, x, y, r * 0.9); neon(c, r * 0.07, (cc, w) => ring(cc, w, x, y, r * 0.9)); ring(al(c, 0.5), r * 0.05, x, y, r * 1.12, 0.4, 2.6); ring(al(c, 0.5), r * 0.05, x, y, r * 1.12, 3.5, 5.7); }
    else { frame(r, c); frame(r * 0.84, bg); }
    const cc = c2;
    if (k === 0) for (let i = -1; i <= 1; i++) poly(cc, x - q, y + i * q * 0.6 + q * 0.2, x, y + i * q * 0.6 - q * 0.45, x + q, y + i * q * 0.6 + q * 0.2, x + q, y + i * q * 0.6 + q * 0.55, x, y + i * q * 0.6 - q * 0.1, x - q, y + i * q * 0.6 + q * 0.55);
    else if (k === 1) star(cc, x, y, q * 1.15);
    else if (k === 2) { poly(cc, x - q, y + q * 0.7, x - q * 0.2, y - q * 0.8, x + q * 0.2, y - q * 0.1, x + q * 0.45, y - q * 0.45, x + q, y + q * 0.7); }
    else if (k === 3) { poly(cc, x, y - q * 1.1, x + q, y, x, y + q * 1.1, x - q, y); poly(bg, x, y - q * 0.5, x + q * 0.45, y, x, y + q * 0.5, x - q * 0.45, y); }
    else if (k === 4) { star(cc, x, y, q * 1.15, 8, 0.6); disc(bg, x, y, q * 0.35); }
    else { for (let i = 0; i < 3; i++) rect(cc, x - q * (1 - i * 0.25), y - q * 0.75 + i * q * 0.6, q * 2 * (1 - i * 0.25), q * 0.34); }
  };

  // One mark centered on x, `s` tall either way and about `p` wide.
  const tick = (x, y, s, c, d = 1, p = 36) => {
    const a = x - (d * p) / 2, b = x + (d * p) / 2;
    if (kind === 0) chev(c, a + d * p * 0.14, y, s, 0.55, d);
    else if (kind === 1) curve(c, s * 0.32, a + d * p * 0.28, y - s * 0.9, b, y, a + d * p * 0.28, y + s * 0.9);
    else if (hal) for (const [cc, w] of [[al(c, 0.25), s * 0.45], [c, s * 0.18]]) line(cc, w, a + d * p * 0.28, y - s, b - d * p * 0.28, y, a + d * p * 0.28, y + s);
    else if (ind) bar(c, x - p * 0.45, y - s, p * 0.45, s * 2, (d * p * 0.45) / (s * 2));
    else if (old) star(c, x, y, Math.min(s, p * 0.45));
    else poly(c, x, y - s, x + p * 0.36, y, x, y + s, x - p * 0.36, y);
  };
  // The divider between words on a strip.
  const sep = (x, y, s, c) => {
    if (kind === 0) { bar(c, x - s * 0.7, y - s, s * 0.4, s * 2, 0.3); bar(al(c, 0.5), x - s * 0.1, y - s, s * 0.2, s * 2, 0.3); }
    else if (kind === 1) disc(c, x, y, s * 0.4);
    else if (hal) neon(c, 2, (cc, w) => line(cc, w, x, y - s, x, y + s));
    else if (ind) rect(c, x - s * 0.35, y - s * 0.35, s * 0.7, s * 0.7);
    else tick(x, y, s * 0.8, c, 1, s * 1.6);
  };

  const hazard = (x, y, w, h, c = trim) => { rect(INK, x, y, w, h); clipR(x, y, w, h, () => bars(c, x, y, w, h, h * 1.6, h * 0.8)); };
  // Edges of a long strip.
  const edges = (w, h, c = trim) => {
    if (kind === 0) { rect(c, 0, h - 6, w, 6); rect(al("#000000", 0.35), 0, h - 9, w, 3); }
    else if (kind === 1) rect(c, 0, h - 5, w, 5);
    else if (hal) { rect(lin(0, h - 16, 0, h, al(c, 0), al(c, 0.5)), 0, h - 16, w, 16); rect(c, 0, h - 5, w, 2.5); rect(al(c, 0.5), 0, 3, w, 1.5); }
    else if (ind) { hazard(0, h - 9, w, 9, c); rect(al("#ffffff", 0.12), 0, 3, w, 2); }
    else if (old) { rect(c, 0, 5, w, 3); rect(c, 0, h - 8, w, 3); rect(al(c, 0.6), 0, 10, w, 1); rect(al(c, 0.6), 0, h - 11, w, 1); }
    else { rect(c, 0, h - 5, w, 5); rect(al(c, 0.45), 0, 0, w, 4); }
  };

  const corners = (m, w, h, fn) => { for (const a of [m, w - m]) for (const b of [m, h - m]) fn(a, b); };
  const ridge = (c, x, y, w, h, n, o = 0) => { const p = [x, y + h]; for (let i = 0; i <= n; i++) p.push(x + (w * i) / n, y + h * (i % 2 ? 0.05 + 0.06 * ((i * 7 + o * 3 + seed) % 5) : 0.55 + 0.07 * ((i + o) % 3))); p.push(x + w, y + h); poly(c, ...p); };
  const hatch = (c, fn, w = 0) => { g.beginPath(); fn(); if (w) { g.strokeStyle = c; g.lineWidth = w; g.stroke(); } else { g.fillStyle = c; g.fill(); } };

  // A panel's ground. tone 0 dark, 1 team color, 2 accent. v varies it.
  // Bold accents keep to the corners so type stays clear.
  // Returns [type color, accent type color].
  const ground = (w, h, tone = 0, v = 0) => {
    const big = Math.max(w, h), lit = tone === 2;
    const base = [D, M, A][tone], lo = [mix(D, "#000000", 0.4), S, mix(A, INK, 0.3)][tone], hi = [S, H, mix(A, "#ffffff", 0.15)][tone];
    const ink = lit ? on(A, W) : W, acc = lit ? (ink === INK ? mix(M, INK, 0.25) : W) : T, fig = [M, mix(M, INK, 0.38), mix(A, INK, 0.2)][tone];
    const hot = lit ? mix(A, ink, 0.75) : A, tex = al(ink, 0.06);
    rect(old ? rad(w / 2, h * 0.45, big * 0.7, hi, base, lo) : lin(0, 0, w * 0.6, h, hi, base, lo), 0, 0, w, h);
    at(v % 2 ? w : 0, 0, 0, v % 2 ? -1 : 1, 1, () => {
      if (kind === 0) {
        const k = 0.4 + st * 0.07, o = h * k;
        bars(tex, 0, 0, w, h, 16, 5, k);
        bar(al(fig, 0.8), w * 0.3 - o * 0.5, 0, big * 0.45, h, k);
        bar("rgba(0,0,0,0.25)", w * 0.3 - o * 0.5 + big * 0.45, 0, big * 0.06, h, k);
        bar(hot, w - big * 0.16, 0, big * 0.05, h, k); bar(al(ink, 0.7), w - big * 0.2, 0, big * 0.015, h, k);
        bar(hot, -o + big * 0.1, 0, big * 0.04, h, k);
      } else if (kind === 1) {
        glow(w * 0.8, h * 0.2, big * 0.6, lit ? "#ffffff" : H, 0.5);
        const t = h * (0.55 - st * 0.04);
        shape(al(fig, 0.85), -10, h * 0.95, [w * 0.6, h * 0.95, w + 10, t], [w + 10, h + 10], [-10, h + 10]);
        for (let i = 1; i < 4; i++) curve(al(ink, 0.16), 2, -10, h * (0.95 - i * 0.07), w * 0.6, h * (0.95 - i * 0.07), w + 10, t - i * h * 0.07);
        shape(hot, w * 0.3, h + 4, [w * 0.8, h, w + 10, h * 0.72], [w + 10, h * 0.82], [w * 0.85, h * 1.02, w * 0.6, h + 4]);
      } else if (hal) {
        rect(lit ? base : mix(D, base, 0.35), 0, 0, w, h);
        const cx = w * (v > 1 ? 0.8 : 0.5), cy = h * (h > w ? 0.45 : 0.55), r = Math.min(w, h) * 0.66;
        glow(cx, cy, big * 0.75, lit ? "#ffffff" : H, lit ? 0.3 : 0.75);
        for (let i = 1; i < 5; i++) ring(al(ink, 0.08), 1.5, cx, cy, r * (0.7 + i * 0.3));
        if (!lit) { neon(T, 2.5, (c, q) => ring(c, q, cx, cy, r, st * 0.8 + v, st * 0.8 + v + 4.4)); neon(H, 2, (c, q) => ring(c, q, cx, cy, r * 1.2, st + v + 2.5, st + v + 5.5)); }
      } else if (ind) {
        hatch("rgba(0,0,0,0.16)", () => { if (alt) for (let x = 0; x < w; x += 12) g.rect(x, 0, 5, h); else for (let y = 0; y < h; y += 48) g.rect(0, y, w, 2); });
        if (peaks) { ridge(al(fig, 0.9), 0, h * 0.45, w, h * 0.55, 6, v); ridge("rgba(0,0,0,0.35)", 0, h * 0.68, w, h * 0.32, 8, v + 2); }
        else { line(al(fig, 0.9), big * 0.06, -10, h, w + 10, h * (0.4 + st * 0.06)); line(al(fig, 0.9), big * 0.035, w * 0.3, h, w * 0.3, 0); }
        hazard(0, h - Math.max(10, h * 0.06), w, Math.max(10, h * 0.06), lit ? A : trim);
        box("rgba(0,0,0,0.4)", 4, 2, 2, w - 4, h - 4);
        corners(12, w, h - Math.max(10, h * 0.06), (a, b) => { disc("rgba(0,0,0,0.5)", a + 1, b + 1.5, 3.5); disc("rgba(255,255,255,0.4)", a, b, 3); });
      } else if (old) {
        if (alt) hatch("rgba(0,0,0,0.14)", () => { for (let y = 0, n = 0; y < h; y += 12, n++) { g.rect(0, y, w, 1.5); for (let x = (n % 2) * 14; x < w; x += 28) g.rect(x, y, 1.5, 12); } });
        else hatch(tex, () => { for (let x = 6; x < w; x += 12) g.rect(x, 0, 1.5, h); });
        const fc = lit ? ink : trim, m = Math.max(7, Math.min(w, h) * 0.05);
        box(fc, 3, m, m, w - 2 * m, h - 2 * m); box(al(fc, 0.7), 1.2, m + 6, m + 6, w - 2 * m - 12, h - 2 * m - 12);
        corners(m, w, h, (a, b) => star(fc, a, b, 7, 2, 1));
      } else {
        hatch(tex, () => { for (let x = -h; x < w + h; x += 32) { g.moveTo(x, h); g.lineTo(x + h * 0.6, 0); g.moveTo(x, 0); g.lineTo(x + h * 0.6, h); } }, 1.5);
        const r = big * (0.6 + st * 0.05);
        disc(al(fig, 0.75), w * 0.2, h + r * 0.5, r);
        ring(al(ink, 0.3), 2, w * 0.2, h + r * 0.5, r * 1.1);
        const q = Math.min(w, h);
        ring(hot, q * 0.06, w * 1.04, h * 1.02, q * 0.3);
        ring(al(ink, 0.6), q * 0.015, w * 1.04, h * 1.02, q * 0.38);
      }
    });
    if (!old && !ind) rect(lin(0, h * 0.55, 0, h, "rgba(0,0,0,0)", "rgba(0,0,0,0.35)"), 0, h * 0.55, w, h * 0.45);
    return [ink, acc];
  };

  // A long strip's ground.
  const strip = (w, h, tone = 1) => {
    const base = [D, M, A][tone], lo = [mix(D, "#000000", 0.5), S, mix(A, INK, 0.22)][tone], hi = [S, mix(M, H, 0.6), mix(A, "#ffffff", 0.12)][tone];
    if (hal && tone < 2) {
      rect(mix(D, base, 0.45), 0, 0, w, h);
      rect(lin(0, 0, w, 0, al(H, 0.1), al(H, 0.7), al(H, 0.1), al(H, 0.7), al(H, 0.1)), 0, 0, w, h);
      rect(lin(0, 0, 0, h, "rgba(0,0,0,0.5)", "rgba(0,0,0,0)", "rgba(0,0,0,0.4)"), 0, 0, w, h);
      return;
    }
    rect(lin(0, 0, 0, h, hi, base, lo), 0, 0, w, h);
    const t = tone === 2 ? "rgba(0,0,0,0.08)" : "rgba(255,255,255,0.06)";
    if (kind === 0) { bars(t, 0, 0, w, h, 22 + st * 6, 9, 0.6); for (let x = 60; x < w; x += 341) bar("rgba(0,0,0,0.14)", x, 0, 120, h, 0.6); }
    else if (kind === 1) for (let x = 0; x < w; x += 256) shape(t, x, h, [x + 128, h * 0.2, x + 256, h * 0.5], [x + 256, h]);
    else if (ind) hatch("rgba(0,0,0,0.18)", () => { for (let x = 0; x < w; x += alt ? 10 : 128) g.rect(x, 0, alt ? 4 : 3, h); });
    else if (old) hatch("rgba(0,0,0,0.1)", () => { for (let x = 0; x < w; x += 8) g.rect(x, 0, 1, h); });
    else if (kind === 5) hatch(t, () => { for (let x = 0; x < w; x += 48) { g.moveTo(x, h); g.lineTo(x + 24, 0); g.lineTo(x + 48, h); } }, 3);
  };

  // A block holding a label, cut in the venue's manner.
  const slab = (c, x, y, w, h) => {
    if (kind === 0) bar(c, x - h * 0.15, y, w, h, 0.3);
    else if (kind === 1 || hal) { const r = h / 2; g.beginPath(); g.arc(x + r, y + r, r, 1.5708, 4.7124); g.arc(x + w - r, y + r, r, -1.5708, 1.5708); g.closePath(); g.fillStyle = c; g.fill(); }
    else if (ind) { const k = h * 0.25; poly(c, x + k, y, x + w, y, x + w, y + h - k, x + w - k, y + h, x, y + h, x, y + k); }
    else if (old) { const k = h * 0.3; poly(c, x - k, y, x + w + k, y, x + w, y + h / 2, x + w + k, y + h, x - k, y + h, x, y + h / 2); }
    else poly(c, x, y, x + w - h * 0.4, y, x + w, y + h * 0.4, x + w, y + h, x + h * 0.4, y + h, x, y + h * 0.6);
  };
  // A label in a slab sized to it.
  const tag = (s, x, y, z, bg = A, o = {}) => {
    const ff = o.f || (old ? f : face("heavy")), q = { f: ff, tr: 0.1, max: (o.max || 2000) - z };
    const zz = K.fit(s, z, q.max, ff, 0.1), w = K.width(s, zz, ff, 0.1) + zz * 1.3, h = zz * 1.25, x0 = o.a === -1 ? x : x - w / 2;
    slab(bg, x0, y - h / 2, w, h);
    say(s, x0 + w / 2, y, zz, o.c || on(bg, W), { f: ff, tr: 0.1 });
    return w;
  };
  return { ...K, ...C, M, S, D, H, A, T, W, trim, kind, seed, f, tr, old, hal, ind, head, small, ghost, emblem, sep, tick, edges, hazard, ground, strip, slab, tag };
}
