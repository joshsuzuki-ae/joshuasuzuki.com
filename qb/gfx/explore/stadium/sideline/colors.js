// What each person wears and what the equipment is painted, from the theme.
import { THREE, dice } from "../../../render/shared.js";

const c3 = new THREE.Color();
// Albedo kept inside what cloth and paint reflect.
export function paint(hex, k = 0.85) {
  c3.set(hex);
  return [c3.r, c3.g, c3.b].map((v) => Math.min(0.68, Math.max(0.016, v * k)));
}
const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
const luma = (c) => c[0] * 0.3 + c[1] * 0.59 + c[2] * 0.11;
const lumOf = (h) => { c3.set(h); return luma([c3.r, c3.g, c3.b]); };

const LIGHT = ["#d6a586", "#c8957a", "#e0b295", "#b88362"].map((h) => paint(h, 0.85));
const DARK = ["#6e4530", "#5a3826", "#83553a", "#7a4e36", "#4c3022"].map((h) => paint(h, 0.95));
const HAIR = ["#16110e", "#1d1611", "#2a1e16", "#3d2c20", "#5a4330"].map((h) => paint(h));
const GREY = [0.05, 0.052, 0.058], CHAR = [0.028, 0.029, 0.033];

export function teamPaint(t) {
  const a = paint(t.primary), b = mix(paint(t.secondary), a, 0.15);
  return [a, b, mix(a, [0.03, 0.03, 0.035], 0.5)];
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

export function createWardrobe(theme) {
  const T = [theme.home, theme.away];
  const U = [uniform(theme.road ? theme.defense : theme.offense, T[0]), uniform(theme.road ? theme.offense : theme.defense, T[1])];
  return ({ kind, team = 0, n }, fig) => {
    const r = dice(n * 7919 + kind.length * 31 + team), pick = (a) => a[Math.floor(r() * a.length)];
    const any = [...DARK, ...DARK, ...LIGHT.slice(0, 2)];
    const skin = pick(fig.dark ? DARK : kind === "player" ? any : LIGHT);
    const base = { skin, hair: pick(fig.dark || !LIGHT.includes(skin) ? HAIR.slice(0, 2) : HAIR), white: [0.62, 0.62, 0.6], dark: [0.022, 0.022, 0.026], orange: [0.7, 0.2, 0.02], shoes: CHAR };
    const t = T[team], main = lumOf(t.primary) > 0.015 ? paint(t.primary) : paint(t.secondary);
    base.hat = kind === "player" ? main : CHAR;
    if (kind === "player") return { ...base, ...U[team] };
    if (kind === "coach") {
      const cap = lumOf(t.secondary) > 0.7 ? main : paint(t.secondary);
      return { ...base, top: n % 4 === 1 ? GREY : n % 7 === 3 ? [0.16, 0.165, 0.17] : main, top2: [0.2, 0.2, 0.21], trim: main, hat: cap,
        pants: team ? [0.04, 0.045, 0.055] : paint("#a8997a", 0.8), shoes: pick([CHAR, [0.1, 0.1, 0.1], [0.4, 0.4, 0.4]]) };
    }
    if (kind === "staff") return { ...base, top: pick([[0.13, 0.135, 0.14], GREY, mix(main, GREY, 0.3)]), top2: GREY, pants: pick([CHAR, [0.06, 0.065, 0.075]]) };
    if (kind === "chains") return { ...base, top: [0.6, 0.6, 0.6], top2: [0.02, 0.02, 0.022], pants: [0.03, 0.03, 0.033], hat: [0.02, 0.02, 0.02] };
    if (fig.name === "f_oper" || fig.name === "f_video" || fig.name === "f_help")
      return { ...base, top: pick([GREY, [0.06, 0.07, 0.1], [0.1, 0.1, 0.09]]), pants: pick([paint("#6d6552"), CHAR]) };
    return { ...base, top: paint(pick(["#a8953a", "#3c6a47", "#2f4c7a", "#a04a30", "#7a7d82"]), 0.8), top2: pick([CHAR, [0.1, 0.11, 0.13], [0.22, 0.22, 0.22]]),
      pants: pick([[0.04, 0.05, 0.08], [0.03, 0.03, 0.033], paint("#7b705a")]), hat: pick([CHAR, [0.22, 0.2, 0.16]]) };
  };
}
