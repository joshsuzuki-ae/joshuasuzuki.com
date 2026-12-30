// Everything lettered in the stadium that stays put through a game:
// ribbon boards, wall padding, banners, wayfinding and the fixed panels
// around the video boards. Words and plain shapes only; the businesses
// named are made up. Painted once per game.
import { THREE } from "../render/shared.js";
import { colorsOf } from "./paint.js";
import { palette, face, mix, al, hold, on, L, INK } from "./sign-kit.js";
import { art } from "./sign-art.js";
import { packable } from "../textures/marks.js";

const W0 = 2048, H0 = 1280;
// name: [x, y, w, h, count, per row]
const GROUPS = {
  ribbon: [0, 0, 1024, 64, 10, 2], // 16:1
  pad: [0, 320, 512, 96, 8, 4], // 5.33:1
  hero: [0, 512, 640, 320, 2, 2], // 2:1
  wing: [1280, 512, 192, 320, 4, 4], // 0.6:1
  banner: [0, 832, 128, 256, 6, 6], // 1:2
  mural: [768, 832, 384, 256, 2, 2], // 1.5:1
  ad: [1536, 832, 256, 128, 4, 2], // 2:1
  sign: [0, 1088, 256, 64, 12, 6], // 4:1
  num: [1536, 1088, 128, 64, 8, 4], // 2:1
  crest: [0, 1216, 1024, 64, 2, 2], // 16:1
};
const box0 = (name, i = 0) => { const [x, y, w, h, n, per] = GROUPS[name]; i = ((i % n) + n) % n; return [x + (i % per) * w, y + Math.floor(i / per) * h, w, h]; };
export const aspect = (name) => GROUPS[name][2] / GROUPS[name][3];
export const count = (name) => GROUPS[name][4];
// Texture rectangle, or the slice s0..s1 across it.
export function signUV(name, i = 0, s0 = 0, s1 = 1) {
  const [x, y, w, h] = box0(name, i), e = 2.5, iw = w - 2 * e;
  return [(x + e + iw * s0) / W0, 1 - (y + h - e) / H0, (x + e + iw * s1) / W0, 1 - (y + e) / H0];
}
// Fills a ribbon `k` panels long without squeezing its words: whole
// panels, then thirds of a three-word panel, then ornament alone. Returns
// [{ share, uv }] in reading order, shares adding up to 1. `turn` counts
// up by one so that short pieces in a row show different words.
export function ribbonRun(k, next, turn = next) {
  const out = [], add = (w, uv) => out.push({ share: w, uv });
  const words = (n, i) => {
    const j = Math.abs(Math.floor(i)), s0 = n === 1 ? ((j + (j >> 2)) % 3) / 3 : ((j >> 2) % 2) / 3;
    add(n / 3, signUV("ribbon", [0, 3, 5, 8][j % 4], s0 + 0.012, s0 + n / 3 - 0.012));
  };
  // Whole marks from ribbon 7, 36 px apart from x = 24; a sliver
  // shows plain ground.
  const iw = 1019, u = (x) => (x - 2.5) / iw;
  const marks = (w) => {
    const n = Math.floor((w * iw) / 36 + 0.3);
    if (!n) { add(w, signUV("ribbon", 7, 0, Math.min(w, u(22)))); return; }
    for (let left = n; left > 0; left -= 6) {
      const c = Math.min(6, left);
      add((w * c) / n, signUV("ribbon", 7, u(24), u(24 + 36 * c)));
    }
  };
  const whole = Math.round(k);
  if (whole >= 1 && k / whole > 0.82 && k / whole < 1.25) for (let j = 0; j < whole; j++) add(1, signUV("ribbon", next()));
  else {
    const n = Math.floor(k), rest = k - n, thirds = Math.min(2, Math.round(rest * 3));
    for (let j = 0; j < n; j++) add(1, signUV("ribbon", next()));
    if (thirds && rest / (thirds / 3) > 0.82 && rest / (thirds / 3) < 1.25) words(thirds, turn());
    else {
      const fit = Math.min(2, Math.floor(rest * 3));
      if (fit) words(fit, turn());
      if (rest - fit / 3 > 1e-3) marks(rest - fit / 3);
    }
  }
  const sum = out.reduce((s, o) => s + o.share, 0);
  for (const o of out) o.share /= sum;
  return out;
}
export const SIGN = { home: 0, visitors: 1, exit: 2, field: 3, club: 4, suites: 5, press: 6, gate: 7, tunnel: 8, concessions: 9, deck: 10, lounge: 11 };

// bg, fg, accent, name, face, tagline, glyph
const ADS = [
  ["#10293d", "#f3efe6", "#e8a33d", "NORTHLINE", "wide", "RAIL ACROSS THE PLAINS", 0],
  ["#e9e0cc", "#5e2116", "#b5652b", "Kestrel", "serifI", "SMALL BATCH COFFEE", 1],
  ["#0f4a44", "#f0f0ea", "#9fd36a", "verde&co", "serifI", "GARDEN SUPPLY", 2],
  ["#e0a21b", "#17181a", "#17181a", "BOLTWAY", "ital", "HARDWARE & TOOL", 3],
  ["#151a24", "#eef4fa", "#5fb8ec", "HALCYON", "air", "FLY THE QUIET WAY", 4],
  ["#eef0f2", "#16307a", "#2f7de1", "Meridian", "sans", "NEIGHBORHOOD BANK", 5],
  ["#4d1a31", "#f4dfb4", "#d98a4e", "Copperleaf", "serifI", "KITCHEN & TAPROOM", 6],
  ["#22361d", "#ece6cc", "#e07a3a", "FERNHILL", "heavy", "OUTFITTERS", 7],
];
// Any of these may celebrate a big play, so none calls on one side of the ball.
const CHEERS = ["GET LOUD|OUR HOUSE|STAND UP|LOUDER|ALL IN|BRING IT|LET'S GO|RISE UP|ONE TEAM|GO TIME|GO GO GO|BELIEVE",
  "RISE UP|LET'S GO|ALL IN|GAME ON|BRING IT|ONE TEAM|GO BIG|BELIEVE|STAND UP|FLY HIGH|LOUDER|OUR TIME",
  "LIGHT UP|RISE UP|ALL IN|BE BOLD|LET'S GO|GO TIME|ONE TEAM|BELIEVE|LOUDER|SHINE ON|GAME ON|OUR TIME",
  "HOLD FAST|DIG IN|BRING IT|IRON WILL|STAND UP|OUR HOUSE|GET LOUD|ALL GRIT|NO QUIT|LOUDER|GO GO GO|WORK HARD",
  "STAND TALL|HOLD FAST|ONWARD|OUR HOUSE|FIGHT ON|ALL HAIL|VICTORY|HONOR|FORWARD|BELIEVE|STEADFAST|HURRAH",
  "GET LOUD|STAND TALL|OUR HOUSE|ALL IN|LOUDER|RISE UP|BRING IT|ONE TEAM|STAND UP|LET'S GO|GO TIME|BELIEVE"];
const STACKS = ["MAKE|SOME|NOISE;THIS|IS|OURS;HEAR|US|ROAR;ALL|IN|NOW", "RISE|UP|NOW;OWN|THE|DAY;ALL|IN|HERE;BRING|THE|HEAT", "LIGHT|IT|UP;OWN|THE|NIGHT;ALL|EYES|HERE;RISE|UP|NOW",
  "BUILT|TO|LAST;TAKE|IT|HOME;EARN|EVERY|YARD;NO|DAYS|OFF", "HAIL|TO|THEE;STAND|AND|CHEER;PRIDE|OF|HOME;ON|TO|GLORY", "RAISE|THE|ROOF;MAKE|SOME|NOISE;TAKE|IT|HOME;ALL|IN|NOW"];

function paint(cv, theme, look = {}) {
  look = look || {};
  const g = cv.getContext("2d"), Z = art(g, theme, look), c = colorsOf(theme);
  const { rect, lin, glow, poly, line, disc, ring, box, bar, bars, curve, shape, neon, star, clip, clipR, at, width, say, stack,
    M, S, D, H, A, T, V, W, trim, kind, seed, f, tr, old, hal, ind, head, small, ghost, emblem, sep, tick, edges, hazard, ground, strip, slab, tag } = Z;
  const { home, away, homeAbbr: ha, awayAbbr: aa } = c, venue = look.venue || `${home} FIELD`;
  const ads = ADS.map((_, i) => {
    const a = ADS[(i + seed) % 8].slice();
    // Each venue tones its sponsors a little toward its own finish.
    if (old) { a[0] = mix(a[0], "#3b2f22", 0.25); a[1] = mix(a[1], L(a[0]) > 0.3 ? "#2a1c12" : "#f1e6cc", 0.5); a[4] = i % 2 ? "serif" : "serifI"; }
    if (hal) { if (L(a[0]) > 0.3) { a[2] = L(a[2]) < 0.05 ? a[0] : a[2]; a[0] = mix(a[1], "#0a0d14", 0.8); a[1] = "#f2f5fa"; } a[2] = hold(a[2], 0.35, 0.7); }
    if (ind) a[0] = mix(a[0], "#2a2a2a", 0.2);
    return a;
  });
  const ch = CHEERS[kind].split("|"), cheer = (i) => ch[(i * 5 + seed) % 12];
  const stacks = STACKS[kind].split(";").map((s) => s.split("|")), stk = (i) => stacks[(i + seed) % 4];
  const each = (name, fn) => { for (let i = 0; i < count(name); i++) { const [x, y, w, h] = box0(name, i); g.save(); g.beginPath(); g.rect(x, y, w, h); g.clip(); g.translate(x, y); fn(w, h, i); g.restore(); } };
  const words = home.split(" "), two = words.length > 1 ? [words[0], words.slice(1).join(" ")] : [home];
  const hz = old ? 40 : hal ? 42 : 50, nf = old ? f : face(kind ? "heavy" : "ital"), tf = old ? f : face("lite");
  const tall = hal ? face("heavy") : old ? face("slabS") : f; // narrow panels keep condensed type
  const shade = (col, x0, y0, x1, y1) => lin(x0, y0, x1, y1, mix(col, "#ffffff", 0.1), col, mix(col, "#000000", 0.35));
  const both = (w, fn) => { at(0, 0, 0, 1, 1, fn); at(w, 0, 0, -1, 1, fn); };
  const slant = kind === 0 || kind === 5;

  const glyph = (k, x, y, r, col, bg) => {
    if (k === 0) { for (let i = 0; i < 3; i++) bar(col, x - r + i * r * 0.2, y - r * 0.8 + i * r * 0.6, r * (1.8 - i * 0.4), r * 0.38, 0.3); }
    else if (k === 1) { disc(col, x, y, r); at(x, y, 0.6, 0.6, 1, () => disc(bg, 0, 0, r * 0.7)); rect(col, x - r * 0.08, y - r * 0.8, r * 0.16, r * 1.6); }
    else if (k === 2) { shape(col, x - r, y + r, [x - r, y - r, x + r, y - r], [x + r, y + r, x - r, y + r]); line(bg, r * 0.14, x - r * 0.8, y + r * 0.8, x + r * 0.4, y - r * 0.4); }
    else if (k === 3) poly(col, x + r * 0.3, y - r, x - r * 0.7, y + r * 0.15, x - r * 0.05, y + r * 0.15, x - r * 0.3, y + r, x + r * 0.7, y - r * 0.2, x + r * 0.05, y - r * 0.2);
    else if (k === 4) { poly(col, x - r, y + r * 0.5, x + r, y - r * 0.7, x + r * 0.2, y + r * 0.8, x - r * 0.1, y + r * 0.3); }
    else if (k === 5) { ring(col, r * 0.22, x, y, r * 0.85); at(x, y, 0, 0.45, 1, () => ring(col, r * 0.3, 0, 0, r * 0.85)); rect(col, x - r, y - r * 0.1, r * 2, r * 0.2); }
    else if (k === 6) { disc(col, x, y, r); disc(bg, x + r * 0.4, y - r * 0.3, r * 0.75); }
    else { poly(col, x - r, y + r * 0.8, x - r * 0.25, y - r * 0.8, x + r * 0.5, y + r * 0.8); poly(al(col, 0.6), x, y + r * 0.8, x + r * 0.5, y - r * 0.2, x + r, y + r * 0.8); }
  };
  // A sponsor's glyph and name, centered in `max`.
  const brand = (a, x, y, z, max, fg = a[1], bg = a[0], ac = a[2]) => {
    const ff = face(a[4]), r0 = 0.42, need = width(a[3], 100, ff) + 100 * (r0 * 2 + 0.3), zz = Math.min(z, (max * 100) / need);
    const w = (need * zz) / 100, r = zz * r0;
    glyph(a[6], x - w / 2 + r, y, r, ac, bg);
    say(a[3], x - w / 2 + r * 2 + zz * 0.3, y, zz, fg, { f: ff, a: -1 });
  };
  const adGround = (a, x, y, w, h, v = 0) => {
    const [bg, fg, ac] = a, lt = L(bg) > 0.3;
    clipR(x, y, w, h, () => {
      rect(lt ? lin(x, y, x + w, y + h, bg, mix(bg, "#000000", 0.12)) : shade(bg, x, y, x + w, y + h), x, y, w, h);
      const m = Math.max(w, h), cx = v % 2 ? x : x + w;
      if (a[6] % 3 === 0) { disc(al(ac, 0.22), cx, y + h, m * 0.55); ring(al(ac, 0.5), m * 0.02, cx, y + h, m * 0.62); }
      else if (a[6] % 3 === 1) { bar(al(ac, 0.25), cx - h * 0.5, y, h * 0.5, h, 0.5); bar(al(ac, 0.5), cx - h * 0.75, y, h * 0.1, h, 0.5); }
      else for (let i = 0; i < 3; i++) curve(al(ac, 0.3 - i * 0.07), Math.min(m * 0.03, 14), x - 10, y + h * (0.7 + i * 0.1), x + w / 2, y + h * (1.2 - i * 0.05), x + w + 10, y + h * (0.5 + i * 0.12));
      if (old) box(al(fg, 0.6), 2, x + 6, y + 6, w - 12, h - 12);
    });
  };
  rect(INK, 0, 0, W0, H0);

  // ---- Ribbons. 0, 3, 5, 8 hold one whole word in each third.
  each("ribbon", (w, h, i) => {
    const k = i % 5, y = ind || kind === 0 ? 30 : 32, t3 = w / 3;
    if (k === 0 || k === 3) {
      const tone = i === 3 ? 0 : i === 8 ? 2 : i === 5 && !hal ? 0 : 1;
      const ws = i === 0 ? [cheer(0), home, "FOOTBALL"] : i === 5 ? ["GAMEDAY", home, cheer(1)] : [0, 1, 2].map((j) => cheer(j + (i === 3 ? 2 : 5)));
      strip(w, h, tone);
      const ink = tone === 2 ? on(A, W) : W, acc = tone === 2 ? ink : T;
      ws.forEach((s, j) => {
        const x = (j + 0.5) * t3, hot = (j === 1) !== (i === 5);
        if (tone === 0 && hot) {
          // The middle word sits on a plate of team color.
          if (slant) { bar(A, x - 160, 0, 302, h, 0.3); bar(M, x - 152, 0, 286, h, 0.3); }
          else if (hal) rect(lin(x - 170, 0, x + 170, 0, al(H, 0), al(H, 0.9), al(H, 0)), x - 170, 0, 340, h);
          else { rect(M, x - 158, 0, 316, h); rect(trim, x - 158, 0, 5, h); rect(trim, x + 153, 0, 5, h); }
        }
        const col = tone === 0 && !hot ? (i === 3 ? mix(acc, W, 0.55) : acc) : ink;
        head(s, x, y, hz, col, { max: 264, flat: tone === 2 });
      });
      for (const x of [t3, 2 * t3, 0, w]) if (!(tone === 0 && slant && x > 0 && x < w)) sep(x, y, 13, tone === 2 ? ink : trim);
      edges(w, h, tone === 2 ? (ink === INK ? M : W) : trim);
    } else if (k === 1 || k === 4) {
      const a = ads[k === 1 ? (i > 4 ? 2 : 0) : i > 4 ? 3 : 1], [bg, fg, ac] = a, lt = L(bg) > 0.3;
      adGround(a, 0, 0, w, h, i);
      const side = lt ? fg : mix(bg, "#000000", 0.45), sInk = lt ? bg : hold(ac, 0.35, 0.75);
      if (old) { rect(side, 600, 0, w - 600, h); rect(trim, 596, 0, 6, h); }
      else if (hal) rect(lin(560, 0, 700, 0, al(ac, 0), al(ac, 0.25)), 560, 0, w - 560, h);
      else { bar(ac, 560, 0, 500, h, 0.6); bar(side, 578, 0, 500, h, 0.6); }
      brand(a, 290, 32, 48, 480);
      say(a[5], 810, 32, 32, hal ? ac : sInk, { f: tf, tr: 0.12, max: 370 });
      rect(ac, 0, h - 5, w, 5);
    } else if (i < 5) {
      strip(w, h, 0);
      const cut = slant ? 0.6 : 0;
      for (const [d, col] of [[1, M], [-1, V]]) at(d > 0 ? 0 : w, 0, 0, d, 1, () => {
        bar(d > 0 ? A : "#d8dce2", -60, 0, 470, h, cut); bar(INK, -60, 0, 458, h, cut); bar(shade(col, 0, 0, 0, h), -60, 0, 452, h, cut);
      });
      head(home, 200, 32, hz, W, { max: 350 }); head(away, w - 200, 32, hz, W, { max: 350 });
      head("VS", w / 2, 32, hz, T, { max: 110 });
    } else {
      const bg = hal ? D : A, fg = hal ? T : on(A, W);
      rect(lin(0, 0, 0, h, mix(bg, "#ffffff", 0.1), mix(bg, "#000000", 0.18)), 0, 0, w, h);
      for (let j = 0; j < 6; j++) { const cc = mix(bg, fg, 0.45 + j * 0.11); tick(42 + j * 36, 32, 20, cc); tick(w - 42 - j * 36, 32, 20, cc, -1); }
      head(cheer(8), w / 2, 32, hz + 4, fg, { max: 500, tr: tr + 0.06, flat: !hal });
      if (hal) edges(w, h);
    }
  });

  // ---- Wall padding: four cushions to a panel, kept dark so players read.
  // 0, 2, 4 and 7 carry no words, so any run of their cushions can be cut.
  const pb = look.pad ? mix(look.pad, INK, 0) : mix(D, M, hal ? 0.3 : 0.38), pa = mix(pb, M, 0.6), ph = mix(pb, M, 0.95);
  const soft = mix(T, pb, 0.22), pw = mix(W, pb, 0.14);
  const each4 = (fn) => { for (let x = 0; x < 512; x += 128) fn(x); };
  each("pad", (w, h, i) => {
    rect(pb, 0, 0, w, h);
    const y = 46;
    if (i === 0) {
      if (kind === 0) bars(al(M, 0.22), 0, 0, w, h, 64, 26, 0.5);
      else if (kind === 1) each4((x) => curve(al(M, 0.5), 5, x, 70, x + 64, 30, x + 128, 70));
      else if (hal) rect(lin(0, 0, 0, h, al(M, 0), al(M, 0.6)), 0, 0, w, h);
      else if (ind) each4((x) => box(al(M, 0.6), 3, x + 14, 16, 100, 58));
      else if (old) each4((x) => { box(al(soft, 0.25), 2, x + 14, 16, 100, 60); star(al(soft, 0.35), x + 64, 46, 9, 2, 1); });
      else each4((x) => poly(al(M, 0.35), x, h, x + 64, 40, x + 128, h));
    } else if (i === 1) {
      rect(hal ? lin(0, 0, w, 0, pb, mix(pb, H, 0.8), pb) : lin(0, 0, 0, h, ph, pa), 0, 0, w, h);
      // Heritage hangs this one squeezed, so it is drawn a little wide.
      if (old) { box(soft, 3, 10, 10, w - 20, h - 20); star(soft, 38, 48, 13); star(soft, w - 38, 48, 13); }
      else if (!hal) both(w, () => { bar(pb, -40, 0, 80, h, 0.3); bar(soft, 46, 0, 10, h, 0.3); bar(al(soft, 0.5), 62, 0, 4, h, 0.3); });
      head(home, w / 2, y + 1, 74, pw, { max: old ? 370 : 360, ...(old ? { sx: 1.05 } : {}) });
    } else if (i === 2) {
      if (slant) { rect(pa, 0, 26, w, 40); bars(al(pb, 0.6), 0, 26, w, 40, 64, 22, 0.5); rect(soft, 0, 20, w, 4); rect(soft, 0, 68, w, 4); }
      else if (kind === 1) each4((x) => { curve(ph, 12, x, 56, x + 64, 16, x + 128, 56); curve(soft, 4, x, 70, x + 64, 30, x + 128, 70); });
      else if (hal) { rect(lin(0, 20, 0, 72, al(M, 0), al(H, 0.9), al(M, 0)), 0, 20, w, 52); rect(soft, 0, 44, w, 4); }
      else if (ind) { rect(pa, 0, 30, w, 32); clipR(0, 30, w, 32, () => bars(mix(soft, pb, 0.35), 0, 30, w, 32, 64, 32)); }
      else for (const [yy, t, cc] of [[18, 10, ph], [32, 4, soft], [58, 4, soft], [66, 10, ph]]) rect(cc, 0, yy, w, t);
    } else if (i === 3 || i === 6) {
      const a = ads[i === 3 ? 4 : 5], lt = L(a[0]) > 0.24, bg = lt ? mix(a[1], pb, 0.45) : mix(a[0], pb, 0.3), fg = mix(W, bg, 0.12);
      const ac = mix(hold(lt && L(a[2]) < 0.05 ? a[0] : a[2], 0.3, 0.7), bg, 0.15);
      if (slant) { bar(ac, 70, 14, 350, 64, 0.3); bar(bg, 78, 14, 334, 64, 0.3); }
      else if (old || ind) { rect(bg, 84, 14, 344, 64); box(al(fg, 0.5), 2, 90, 20, 332, 52); }
      else slab(bg, 84, 14, 344, 64);
      brand(a, w / 2, y, 46, 290, fg, bg, ac);
    } else if (i === 4) {
      for (let j = 0; j < 8; j++) tick(j * 64 + 32, y, 26, j % 4 === 1 ? soft : ph, 1, 52);
    } else if (i === 5) {
      const tw = small(old ? "FOOTBALL CLUB" : "FOOTBALL", w / 2, y, 44, pw, { f: tf, tr: 0.28, max: 320, ...(old ? { sx: 0.78 } : {}) });
      both(w, () => { rect(soft, 20, y - 5, w / 2 - tw / 2 - 36, 4); rect(ph, 20, y + 3, w / 2 - tw / 2 - 36, 4); });
    } else {
      rect(ph, 0, 28, w, 36); rect(soft, 0, 22, w, 3); rect(soft, 0, 67, w, 3);
      each4((x) => star(mix(soft, ph, 0.2), x + 64, 46, 12, old ? 5 : 2, old ? 0.42 : 1));
    }
    if (i !== 1 && !old) { rect(al(soft, hal ? 0.9 : 0.55), 0, 6, w, 3); rect(ph, 0, h - 12, w, 12); }
  });
  // Cushion shading, the same on every pad.
  {
    const [px, py] = box0("pad", 0);
    const q = g.createLinearGradient(0, 0, 128, 0);
    [[0, "rgba(0,0,0,0.45)"], [0.06, "rgba(255,255,255,0.05)"], [0.5, "rgba(255,255,255,0.02)"], [0.94, "rgba(0,0,0,0.1)"], [1, "rgba(0,0,0,0.5)"]].forEach(([o, cc]) => q.addColorStop(o, cc));
    for (let x = 0; x < 2048; x += 128) { g.save(); g.translate(px + x, py); rect(q, 0, 0, 128, 192); rect("rgba(0,0,0,0.6)", 0, 0, 2, 192); g.restore(); }
    for (const yy of [py, py + 96]) { rect(lin(0, yy, 0, yy + 12, "rgba(0,0,0,0.4)", "rgba(0,0,0,0)"), 0, yy, 2048, 12); rect(lin(0, yy + 70, 0, yy + 96, "rgba(0,0,0,0)", "rgba(8,6,4,0.5)"), 0, yy + 70, 2048, 26); }
  }

  // Stacked poster type. The `hot` line takes the accent or a plate.
  const poster = (rows, x, y, w, h, ink, acc, o = {}) => {
    const ff = o.f || tall, plate = o.plate && !hal && !old;
    stack(rows, x, y, w, h, { f: ff, tr: 0.01, cap: o.cap || 120, gap: plate ? 0.26 : old ? 0.28 : 0.12 }, (s, xx, yy, z, j, chh) => {
      const hot = j === (o.hot ?? 1), q = { f: ff, tr: 0.01, a: o.a || 0 };
      if (hot && plate) { slab(A, (o.a ? xx : xx - w / 2) - 8, yy - chh / 2 - z * 0.12, w + 16, chh + z * 0.24); say(s, xx, yy, z, on(A, W), q); }
      else head(s, xx, yy, z, hot ? acc : ink, q);
    });
  };

  each("hero", (w, h, i) => {
    if (i === 0) {
      const [ink, acc] = ground(w, h, hal || ind ? 0 : 1, 0);
      if (old || hal) {
        small("WELCOME TO", w / 2, 50, 24, acc);
        head(home, w / 2, 145, 150, ink, { max: 540 });
        tag(venue, w / 2, 250, 30, A, { max: 480 });
      } else {
        ghost(ha, w - 150, 150, 330, al(W, 0.12));
        emblem(538, 150, 68, A, D, W);
        rect(A, 44, 52, 40, 6); small(`WELCOME TO ${venue}`, 96, 55, 24, ink, { a: -1, max: 330 });
        poster(two.length > 1 ? two : [home, "FOOTBALL"], 44, 84, 384, 150, ink, acc, { a: -1, cap: 170 });
        tag(cheer(3), 48, 270, 30, A, { a: -1, max: 380 });
      }
    } else {
      rect(lin(0, 0, 0, h, S, D, S), 0, 0, w, h);
      const cut = slant || ind ? 50 : 0, m = w / 2;
      for (const [d, col] of [[-1, M], [1, V]]) {
        const e = d < 0 ? 0 : w;
        clip(() => { rect(lin(e, 60, m, 260, mix(col, "#ffffff", 0.1), col, mix(col, "#000000", 0.55)), 0, 0, w, h); ghost(d < 0 ? ha : aa, m + d * 170, 165, 260, "rgba(255,255,255,0.14)"); }, e, 62, m - d * cut, 62, m + d * cut, 258, e, 258);
      }
      bar(A, m - cut - 14, 62, 28, 196, cut / 98); bar(INK, m - cut - 6, 62, 12, 196, cut / 98);
      rect(A, 0, 58, w, 4); rect(A, 0, 258, w, 4);
      small("TODAY'S MATCHUP", m, 32, 30, W, { tr: 0.3 });
      for (const [d, s, n] of [[-1, ha, home], [1, aa, away]]) { head(s, m + d * 175, 145, 130, W, { max: 220 }); small(n, m + d * 175, 226, 28, W, { max: 220 }); }
      disc(INK, m, 160, 44); ring(A, 5, m, 160, 44); say("VS", m, 160, 44, T, { f, max: 64 });
      small(venue, m, 290, 28, T, { tr: 0.3, max: 560 });
    }
  });

  // Wings: even ones stand left of the board, odd ones right.
  each("wing", (w, h, i) => {
    const top = 244, rows = stk(i), tone = [1, 0, 0, 2][i], a = ads[(i + 2) % 8], m = old ? 24 : 12, tw = w - 2 * m;
    clipR(0, 0, w, top, () => {
      const [ink, acc] = ground(w, top, hal && tone === 2 ? 1 : tone, i);
      if (i === 1) {
        emblem(w / 2, 90, 64, hal ? T : A, D, W);
        head(ha, w / 2, 196, 76, ink, { max: tw, f: tall });
      } else if (i === 2) {
        // The team's letters over a cheer.
        ghost(ha, w / 2, 110, 200, al(ink, 0.16), { f: tall });
        head(ha, w / 2, 92, 130, ink, { max: tw, f: tall, edge: hal ? T : mix(M, INK, 0.2) });
        tag(cheer(9), w / 2, 180, 32, A, { max: tw + 8 });
      } else {
        poster(rows, w / 2, old ? 30 : 18, tw, old ? 186 : ind ? 200 : 210, ink, acc, { plate: i === 0, cap: 130 });
      }
    });
    adGround(a, 0, top, w, h - top, i);
    rect(trim, 0, top - 3, w, 5);
    brand(a, w / 2, top + 40, 46, w - 18);
  });

  each("banner", (w, h, i) => {
    const lit = i % 3 === 1 && !hal, bg = hal ? D : [M, A, mix(D, M, 0.35)][i % 3], fg = on(bg, W), ac = lit ? (fg === INK ? mix(M, INK, 0.15) : W) : T;
    rect(shade(bg, 0, 0, 0, h), 0, 0, w, h);
    if (hal) { glow(w / 2, 110, 150, i % 3 === 1 ? A : H, 0.8); rect(T, 8, 0, 3, h); rect(T, w - 11, 0, 3, h); }
    else if (old) { box(ac, 3, 9, 9, w - 18, h - 18); box(al(ac, 0.6), 1, 15, 15, w - 30, h - 30); }
    else {
      rect(ac, 0, 0, w, 10);
      if (kind === 0) { poly(ac, 0, h - 44, w, h - 66, w, h - 54, 0, h - 32); poly(al(fg, 0.8), 0, h - 24, w, h - 46, w, h, 0, h); }
      else if (ind) hazard(0, h - 26, w, 26, lit ? A : trim);
      else if (kind === 1) shape(ac, 0, h - 30, [w / 2, h - 60, w, h - 30], [w, h], [0, h]);
      else { poly(ac, 0, h - 40, w / 2, h - 18, w, h - 40, w, h, 0, h); rect(al(fg, 0.6), 0, 14, w, 3); }
    }
    if (i < 3) {
      say(["CHAMPIONS", "DIVISION", "CONFERENCE"][i], w / 2, 38, 28, fg, { f: nf, max: 98, tr: 0.03 });
      rect(ac, 34, 56, 60, 3);
      emblem(w / 2, 104, 33, ac, bg, fg);
      head(String(1970 + ((seed * 13 + i * 17) % 52)), w / 2, 172, 52, fg, { max: 98, f: tall });
    } else {
      small(home, w / 2, 36, 20, ac, { max: 98, tr: 0.06 });
      say(String(10 + ((seed * 7 + i * 23) % 80)), w / 2, 106, 116, fg, { f: nf, max: 100, sx: 1, ol: [lit ? al(W, 0.6) : ac, 0.08], sh: ["rgba(0,0,0,0.4)", 0.04, 0.05] });
      say("HONOR ROLL", w / 2, 176, 24, fg, { f: nf, max: 98, tr: 0.06 });
    }
  });

  each("mural", (w, h, i) => {
    const [ink, acc] = ground(w, h, i ? 0 : 1, i);
    if (old) {
      emblem(w / 2, 62, 30, trim, i ? D : M, W);
      head(i ? stk(0).join(" ") : home, w / 2, 134, 90, ink, { max: 316 });
      tag(i ? home : "FOOTBALL", w / 2, 200, 26, A, { max: 260 });
      return;
    }
    emblem(i ? w - 84 : 84, 124, 56, hal ? T : A, D, W);
    poster(i ? stk(1) : [...two, "FOOTBALL"], i ? 28 : 162, 40, 196, 168, ink, acc, { a: -1, hot: i ? 1 : two.length, cap: 100 });
  });

  each("ad", (w, h, i) => {
    const a = ads[(i * 2 + 1) % 8], lt = L(a[0]) > 0.3;
    adGround(a, 0, 0, w, h, i);
    if (i % 2) {
      glyph(a[6], 52, 60, 30, a[2], a[0]);
      say(a[3], 96, 52, 50, a[1], { f: face(a[4]), a: -1, max: 144 });
      say(a[5], 97, 88, 19, al(a[1], 0.85), { f: tf, a: -1, tr: 0.1, max: 142 });
    } else {
      brand(a, w / 2, 50, 50, 220);
      rect(lt ? a[1] : a[2], 0, 92, w, 36);
      say(a[5], w / 2, 109, 21, lt ? a[0] : on(a[2]), { f: nf, tr: 0.14, max: 224 });
    }
  });

  const signs = [[home, M], ["VISITORS", V], ["EXIT", "#17603c"], ["FIELD LEVEL", D], ["CLUB", S], ["SUITES", D], ["PRESS BOX", D], ["GATE", M], ["TUNNEL", D], ["CONCESSIONS", "#4a3020"], ["UPPER DECK", S], ["LOUNGE", D]];
  each("sign", (w, h, i) => {
    const [s, bg] = signs[i], acc = i === 2 ? "#e8f5ec" : i === 1 ? "#d8dce2" : T;
    rect(shade(bg, 0, 0, 0, h), 0, 0, w, h);
    if (old) { box(i === 1 || i === 2 ? acc : trim, 3, 6, 6, w - 12, h - 12); box(al(trim, 0.5), 1, 11, 11, w - 22, h - 22); }
    else if (i === 0) both(w, () => { bar(acc, -20, 0, 34, h, slant ? 0.3 : 0); bar(al(acc, 0.5), 19, 0, 5, h, slant ? 0.3 : 0); });
    else { rect(acc, 0, h - 8, w, 8); rect(acc, 0, 0, 10, h); }
    say(s, w / 2, old || i === 0 ? 32 : 29, 46, bg === D ? T : W, { f, max: i === 0 ? 196 : 220, tr: tr + 0.04 });
  });
  // Portals hang these twice as wide as drawn.
  each("num", (w, h, i) => {
    rect(i % 2 ? M : D, 0, 0, w, h); rect(trim, 0, 0, 8, h); rect(trim, w - 8, 0, 8, h);
    say(String((i < 4 ? 101 : 301) + ((i * 7 + seed) % 30)), w / 2, h / 2, 56, "#f0f0f0", { f: nf, max: 100, tr: 0.06, sx: 0.6 });
  });
  each("crest", (w, h, i) => {
    strip(w, h, i || old ? 1 : 0);
    const tw = head(i ? `${home} FOOTBALL` : venue, w / 2, 32, 54, W, { tr: old ? 0.1 : 0.14, max: 680 });
    const len = w / 2 - tw / 2 - 138;
    both(w, () => {
      emblem(62, 32, 23, hal ? T : trim, D, W);
      if (len < 24) return;
      if (hal) neon(T, 2, (cc, q) => line(cc, q, 110, 32, 110 + len, 32));
      else if (slant) for (let j = 0; j * 30 < len - 24; j++) bar(mix(D, A, Math.max(0.25, 1 - j * 0.15)), 90 + len - j * 30, 16, 14, 32, -0.4);
      else if (ind) hazard(110, 22, len, 20);
      else { rect(trim, 110, 26, len, 4); rect(al(trim, 0.6), 110, 35, len, 2); }
    });
    edges(w, h);
  });
}

export function createSigns(theme, look, aniso = 4) {
  const cv = document.createElement("canvas");
  cv.width = W0; cv.height = H0;
  paint(cv, theme, look);
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = aniso;
  const P = palette(theme);
  t.userData.sign = [hold(P.M, 0.1), P.T];
  return packable(t, "signs");
}
