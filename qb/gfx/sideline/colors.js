// What each person wears and what the equipment is painted, from the theme.
import { THREE, dice } from "../render/shared.js";

const c3 = new THREE.Color();
// Albedo kept inside what cloth and paint reflect.
export function paint(hex, k = 0.85) {
  c3.set(hex);
  return [c3.r, c3.g, c3.b].map((v) => Math.min(0.68, Math.max(0.016, v * k)));
}
const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
const luma = (c) => c[0] * 0.3 + c[1] * 0.59 + c[2] * 0.11;
const lumOf = (h) => { c3.set(h); return luma([c3.r, c3.g, c3.b]); };

const LIGHT = ["#d6a586", "#c8957a", "#e0b295", "#b88362", "#d9ae96", "#c08a6c"].map((h) => paint(h, 0.85));
const MID = ["#a87454", "#9a6a4c", "#b07c5c"].map((h) => paint(h, 0.9));
const DARK = ["#6e4530", "#5a3826", "#83553a", "#7a4e36", "#4c3022", "#664030"].map((h) => paint(h, 0.95));
const HAIR = ["#16110e", "#1d1611", "#241a13", "#33251b", "#4a3728", "#6b5236", "#8a7048", "#7a7a78", "#6a3a22"].map((h) => paint(h));
const GREY = [0.05, 0.052, 0.058], CHAR = [0.028, 0.029, 0.033], HEATHER = [0.2, 0.2, 0.21], WHITE = [0.6, 0.6, 0.58], SOFT = [0.42, 0.42, 0.41];
const KHAKI = paint("#a8997a", 0.8), NAVY = [0.025, 0.032, 0.06], DENIM = paint("#3c4a60", 0.9), OLIVE = paint("#5d5c45", 0.9);

// A number that stays with a team from game to game.
export function teamSeed(key) {
  let h = 2166136261;
  for (const ch of String(key || "")) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b); h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}

export function teamPaint(t, own = false) {
  const a = paint(t.primary), b = mix(paint(t.secondary), a, 0.15), deep = mix(a, [0.03, 0.03, 0.035], 0.5);
  if (!own) return [a, b, deep];
  // Each club paints its gear its own way.
  const r = dice(teamSeed(t.abbr || t.primary) ^ 0x51ed), k = r();
  const second = Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) < 0.08 ? HEATHER : b;
  if (k < 0.45) return [a, second, deep];
  if (k < 0.7) return [a, second, GREY];
  if (k < 0.88) return [mix(a, deep, 0.5), luma(second) > 0.4 ? second : WHITE, CHAR];
  return [mix(a, CHAR, 0.6), luma(a) < 0.02 ? second : a, deep];
}

// The same mapping the players on the field use.
function uniform(u, team) {
  const P = (h, f = team.primary) => paint(h || f, 0.9);
  const stripe = P(u.stripe, u.jersey);
  return {
    top: P(u.jersey), pants: P(u.pants, "#cccccc"), trim: P(u.number || u.trim, u.pants), top3: P(u.outline || u.trim, u.jersey),
    ptrim: u.pants && u.jersey && Math.abs(lumOf(u.pants) - lumOf(u.jersey)) < 0.1 ? P(team.primary) : P(u.jersey),
    socks: P(u.socks), sleeve: P(u.socks), glove: CHAR, shoes: CHAR,
    helmet: P(u.helmet, u.jersey), stripe, helmet2: u.trim && u.trim !== u.stripe ? P(u.trim) : stripe, mask: P(u.mask, u.jersey),
  };
}

// How one club dresses its sideline.
function clubOf(t, key, U, cold) {
  const r = dice(teamSeed(key || t.abbr || t.primary));
  const pick = (a) => a[Math.floor(r() * a.length)];
  const black = lumOf(t.primary) <= 0.015, main = !black ? paint(t.primary) : r() < 0.6 ? CHAR : paint(t.secondary);
  let second = paint(t.secondary || t.primary);
  if (Math.abs(luma(second) - luma(main)) < 0.02 && Math.hypot(second[0] - main[0], second[1] - main[1], second[2] - main[2]) < 0.06) second = luma(main) > 0.2 ? CHAR : WHITE;
  const deep = mix(main, CHAR, 0.55), pale = luma(second) > 0.3, tone = main === CHAR ? second : main;
  // Coaches: [top, shoulders, cap].
  const kits = [
    [main, mix(main, CHAR, 0.35), pale ? main : second],
    [main, second, second],
    [GREY, tone, tone],
    [HEATHER, tone, tone],
    [WHITE, tone, tone],
    [deep, second, deep],
    [pale ? main : second, pale ? GREY : main, main],
    [main, HEATHER, WHITE],
  ];
  const kit = pick(cold ? [kits[0], kits[2], kits[5], kits[6], kits[1]] : kits);
  const pants = pick([KHAKI, KHAKI, CHAR, GREY, [0.12, 0.12, 0.125], NAVY]);
  const staff = pick([[GREY, tone], [mix(main, GREY, 0.3), deep], [HEATHER, tone], [CHAR, second], [deep, HEATHER]]);
  const accent = pick([tone, second, U.socks]);
  // Loud colors are worn sparingly.
  const loud = (c) => Math.max(...c) - Math.min(...c) > 0.3 && luma(c) > 0.2;
  const quiet = loud(accent) ? (loud(tone) ? CHAR : tone) : accent;
  return {
    seed: teamSeed(key || t.abbr || t.primary), main, second, deep, kit, kits, pants, staff, accent,
    odd: 0.1 + r() * 0.3,                       // coaches out of step with the rest
    sleeves: cold ? 0.8 : 0.1 + r() * 0.3,      // players in compression sleeves
    sleeve: pick([quiet, quiet, CHAR, SOFT]),
    gloves: pick([CHAR, CHAR, accent, SOFT]),
    gloved: 0.6 + r() * 0.35,
    cleats: 0.05 + r() * 0.3,                   // players in light cleats
    socks: pick([U.socks, U.socks, WHITE, CHAR]),
    long: cold ? 1 : r() < 0.4 ? 0.8 : 0.15,    // coaches in long sleeves
  };
}

// `weather`: "rain" or "snow" dresses people for it.
export function createWardrobe(theme, weather = theme.weather) {
  const T = [theme.home, theme.away];
  const U = [uniform(theme.road ? theme.defense : theme.offense, T[0]), uniform(theme.road ? theme.offense : theme.defense, T[1])];
  const cold = weather === "snow", wet = weather === "rain" || cold;
  const C = [clubOf(T[0], theme.homeKey, U[0], wet), clubOf(T[1], theme.awayKey, U[1], wet)];
  // The visitors' coaches never match the hosts'.
  if (C[1].kit[0] === C[0].kit[0]) C[1].kit = [C[1].kits[0], C[1].kits[2], C[1].kits[4]].find((k) => k[0] !== C[0].kit[0]);
  if (C[1].pants === C[0].pants) C[1].pants = C[0].pants === KHAKI ? GREY : KHAKI;
  // The press at one game wears one or two bibs.
  const day = dice(C[0].seed ^ 0xbeef);
  const BIBS = ["#c9a227", "#4f8a55", "#3f6aa8", "#c8622e", "#8f2f3a", "#6a4f9a", "#2f8a8a", "#a9b23a"].map((h) => paint(h, 0.8));
  const b0 = Math.floor(day() * BIBS.length), bibs = [BIBS[b0], BIBS[(b0 + 2 + Math.floor(day() * 4)) % BIBS.length]];

  return ({ kind, team = 0, n }, fig) => {
    const r = dice(Math.imul(n * 7919 + kind.length * 31 + team, 0x9e3779b1) ^ C[team].seed), pick = (a) => a[Math.floor(r() * a.length)];
    const any = kind === "player" ? [...DARK, ...DARK, ...MID, ...LIGHT.slice(0, 3)] : [...LIGHT, ...MID, DARK[2]];
    const skin = pick(fig.dark ? DARK : any);
    const fair = LIGHT.includes(skin);
    const hair = pick(!fair ? HAIR.slice(0, kind === "player" ? 3 : 4) : kind === "player" ? HAIR.slice(1, 7) : HAIR);
    const base = { skin, hair, white: [0.62, 0.62, 0.6], dark: [0.022, 0.022, 0.026], orange: [0.7, 0.2, 0.02], shoes: CHAR };
    const c = C[team], u = U[team];
    base.hat = kind === "player" ? c.main : CHAR;
    // Long sleeves over bare forearms.
    const cover = (o, col, on) => { if (on) { o.arm_l = o.arm_r = col; if (cold && r() < 0.6) o.hand = CHAR; } return o; };

    if (kind === "player") {
      const o = { ...base, ...u };
      const wear = r(), col = r() < 0.75 ? c.sleeve : pick([CHAR, CHAR, SOFT, c.accent]);
      if (wear < c.sleeves * 0.65) o.arm_l = o.arm_r = o.sleeve = col;
      else if (wear < c.sleeves) o.arm_r = o.sleeve = col;
      else o.sleeve = wear < c.sleeves + 0.35 ? col : skin;
      const g = r();
      o.glove = g < c.gloved * 0.7 ? c.gloves : g < c.gloved ? pick([CHAR, SOFT, c.accent]) : skin;
      if (cold || g < c.gloved * 0.3) o.hand = o.glove === skin ? CHAR : o.glove;
      const s = r();
      o.shoes = s < c.cleats ? SOFT : s < c.cleats + 0.12 ? c.accent : CHAR;
      if (r() < 0.2) o.socks = c.socks === u.socks ? (r() < 0.5 ? SOFT : CHAR) : c.socks;
      return o;
    }
    if (kind === "coach") {
      const lead = n === 10 + team * 3;
      const [top, top2, hat] = !lead && r() < c.odd ? pick([c.kits[0], c.kits[2], c.kits[3], c.kits[5]]) : c.kit;
      const o = { ...base, top, top2, trim: c.main, hat: r() < 0.85 ? hat : c.main, pants: r() < 0.85 ? c.pants : pick([KHAKI, CHAR, GREY]), shoes: pick([CHAR, CHAR, [0.1, 0.1, 0.1], [0.4, 0.4, 0.4]]) };
      return cover(o, top, r() < c.long);
    }
    if (kind === "staff") {
      const [top, top2] = r() < 0.7 ? c.staff : pick([[[0.13, 0.135, 0.14], c.main], [GREY, c.main], [c.deep, c.second]]);
      return cover({ ...base, top, top2, pants: pick([CHAR, [0.06, 0.065, 0.075], KHAKI, NAVY]) }, top, wet || r() < 0.3);
    }
    if (kind === "chains") return cover({ ...base, top: [0.6, 0.6, 0.6], top2: [0.02, 0.02, 0.022], pants: [0.03, 0.03, 0.033], hat: [0.02, 0.02, 0.02] }, [0.5, 0.5, 0.5], wet);
    const legs = pick([DENIM, DENIM, CHAR, paint("#7b705a"), OLIVE, [0.1, 0.1, 0.105]]);
    const shirt = pick([CHAR, [0.1, 0.11, 0.13], [0.22, 0.22, 0.22], NAVY, [0.45, 0.45, 0.43], paint("#6b4a3a"), paint("#4a5a48")]);
    const shoes = pick([CHAR, CHAR, [0.12, 0.09, 0.06], [0.35, 0.35, 0.35]]);
    if (fig.name === "f_oper" || fig.name === "f_video" || fig.name === "f_help") {
      const top = pick([GREY, [0.06, 0.07, 0.1], [0.1, 0.1, 0.09], [0.16, 0.16, 0.17]]);
      return cover({ ...base, top, top2: r() < 0.5 ? top : bibs[0], pants: legs, shoes, hat: pick([CHAR, GREY]) }, top, wet || r() < 0.4);
    }
    const k = r(), top = k < 0.62 ? bibs[0] : k < 0.85 ? bibs[1] : shirt;
    return cover({ ...base, top, top2: shirt, pants: legs, shoes, hat: pick([CHAR, [0.22, 0.2, 0.16], NAVY, [0.4, 0.4, 0.38], OLIVE]) }, shirt, wet || r() < 0.35);
  };
}
