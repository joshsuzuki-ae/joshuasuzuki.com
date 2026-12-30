// What one player looks like: which body, face and pieces of the pack he
// wears, how his build bends that body, and the color of every material.
// The choices come from js/gameday/looks.js, so he is the same man in
// every renderer.
import { dressOf, gearOf, buildOf, numberColorsFor, contrastRatio, playerSeed, traitHash, traitUnit } from "../../js/gameday/looks.js";

export const KIND = { gear: 0, jersey: 1, sock: 2, skin: 3, arm: 4, color: 5, hair: 6 };
export const TEXELS = 4; // per material in the palette

export const FINISH = {
  white: 0.78, sat: 1.2, // albedo scale of pale kit, saturation
  skin: 1.3, skinMax: 0.6, eye: 0.7,
  beard: 0.022, // albedo of dark facial hair
};

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const FIXED = { hardware: "#1e1f22", padding: "#3b3d42", sole: "#26272a", tape: "#e8e6df", metal: "#a3a7ad", laces: "#e8e6df", mouthguard: "#e8e6df", chinstrap: "#e8e6df" };

export function linear(hex) {
  let s = String(hex || "#808080").replace("#", "");
  if (s.length === 3) s = [...s].map((c) => c + c).join("");
  const n = parseInt(s, 16);
  return [16, 8, 0].map((k) => { const c = ((Number.isFinite(n) ? n >> k : 128) & 255) / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
}
const lum = (c) => c[0] * 0.2126 + c[1] * 0.7152 + c[2] * 0.0722;

// Holds back white and deepens colors, which the strong sun bleaches.
export function graded(c) {
  const l = lum(c), o = c.map((v) => Math.max(0, l + (v - l) * FINISH.sat));
  const k = 1 + (FINISH.white - 1) * smooth(0.35, 0.8, Math.min(...o));
  return o.map((v) => v * k);
}

// The colors of one side's uniform by slot.
export function kitColors(u, team = {}) {
  const near = Math.abs(lum(linear(u.pants)) - lum(linear(u.jersey))) < 0.1;
  let stripe = near ? team.primary || u.trim : u.jersey;
  if (stripe && u.pants && contrastRatio(stripe, u.pants) < 1.6) stripe = [u.number, u.trim, u.outline, team.secondary, u.helmet].find((c) => c && contrastRatio(c, u.pants) >= 1.6) || stripe;
  return {
    jersey: u.jersey, trim: u.number || u.trim, trim2: u.outline || u.trim, pants: u.pants, pants_trim: stripe,
    pants_trim2: u.trim, belt: "#1b1c20", socks: u.socks, socks_low: u.socks, sleeves: u.socks, gloves: "#1b1c20", cleats: "#202226",
    helmet: u.helmet, helmet_stripe: u.stripe, helmet_stripe2: u.trim && u.trim !== u.stripe ? u.trim : u.stripe, facemask: u.mask,
    chinstrap: "#e8e6df", towel: "#f3f3ee",
  };
}

// Which of the pack's bodies a position wears.
const ROLE = { QB: "quarterback", RB: "backer", LB: "backer", LB_WILL: "backer", TE: "backer", TE_MOVE: "backer", EDGE: "backer", FB: "backer", FB_JUMBO: "lineman", OT: "lineman", OG: "lineman", C: "lineman", NT: "lineman", DT3: "lineman" };
export function bodyFor(head, group, build) {
  const pick = head.pick || {};
  const role = ROLE[group] || "receiver";
  // A caller that chose another build than the position's keeps its choice.
  const usual = group === "QB" ? "quarterback" : role === "lineman" && group !== "FB_JUMBO" || group === "EDGE" ? "lineman" : "receiver";
  const name = build && build !== usual ? pick[build] || build : pick[role] || role;
  return head.bodies[name] ? name : head.bodies[pick[build]] ? pick[build] : Object.keys(head.bodies)[0];
}

// The pieces a body can wear, by part name.
export function partsOf(head, body) {
  const out = {};
  for (const set of head.bodies[body].sets) {
    for (const key in head.pieces) {
      const [s, part] = key.split("/");
      if (s === set) (out[part] ||= []).push(key);
    }
  }
  return out;
}

const SLEEVES = {
  full: () => [-1, 1.9],
  three_quarter: () => [-1, 1.5],
  elbow: () => [0.78, 1.32],
  bicep: (cuff) => [cuff + 0.07, cuff + 0.2],
};

// Everything chosen for player `p` in uniform `uni`.
export function lookOf(head, p, uni, { build = null, cold = false, colors = null, others = [] } = {}) {
  const seed = playerSeed(p, uni), d = dressOf(p, uni, { cold }), g = gearOf(p, uni, { cold }), b = buildOf(p, uni);
  const body = bodyFor(head, d.group, build), B = head.bodies[body], have = partsOf(head, body);
  const roll = (salt) => traitUnit(seed, salt);
  const pieces = [...(have.body || []), ...(have.head || [])], worn = new Set(), own = {};
  const wear = (...names) => {
    const n = names.find((x) => x && have[x]);
    if (n && !worn.has(n)) { worn.add(n); pieces.push(...have[n]); }
    return n || null;
  };

  // Face: one made for his tone, and one nobody near him wears if there is one.
  const faces = B.faces || [];
  let face = 0;
  if (faces.length) {
    const taken = {};
    for (const o of others) {
      const F = ((head.bodies[o.body] || {}).faces || [])[o.face];
      if (F) taken[F.name] = (taken[F.name] || 0) + (o.mate ? (o.body === body ? 1.5 : 0.6) : 0.3);
    }
    const off = (f) => 2 * Math.max(0, f.tones[0] - d.skinIdx, d.skinIdx - f.tones[1]) + Math.min(taken[f.name] || 0, 2.5);
    const best = Math.min(...faces.map(off)), fit = faces.map((f, i) => i).filter((i) => off(faces[i]) === best);
    face = fit[traitHash(seed, 401) % fit.length];
  }

  wear(`mask_${g.mask}`, "mask_medium", "mask_open", "mask_heavy");
  if (roll(403) < 0.3) wear("mouthguard");
  const visor = g.visor && have.visor ? have.visor : null;
  const cuff = B.cuff ?? 0.6, arms = {};
  for (const [s, S] of [["l", "L"], ["r", "R"]]) {
    let glove = d[`glove${S}`], tape = d[`tape${S}`], sleeve = d[`sleeve${S}`];
    const hand = glove ? wear(`glove_${s}`, `hand_${s}`) : wear(`hand_${s}`, `glove_${s}`);
    if (hand && hand.startsWith("glove") && !glove) glove = "#1b1c20";
    if (hand && hand.startsWith("hand")) glove = null;
    if (sleeve === "elbow" && wear(`elbow_${s}`)) sleeve = "none";
    if (B.taped && !tape) tape = "#ece9df";
    const band = s === "l" && g.wristband && have.wristband;
    const mesh = tape && !band && wear(`tape_${s}`);
    if (mesh) own[mesh] = [tape, tape];
    const cover = SLEEVES[sleeve] ? SLEEVES[sleeve](cuff) : [9, 9];
    const wrap = tape && !mesh && !band ? [1.7 + 0.06 * roll(409), glove ? 2.3 : 1.97] : [9, 9];
    arms[s] = { glove, tape, sleeve, cover, wrap };
  }
  wear("cleats");
  if (d.spat && wear("spat")) own.spat = [d.spatColor, d.spatColor];
  if (g.hair) wear(`hair_${g.hair.style}`, "hair_tuft", "hair_dreads");
  if (g.towel) {
    const alt = roll(419) < 0.5 ? ["towel_left", "towel_right"] : ["towel_right", "towel_left"];
    if (!(g.handWarmer && have.warmer && g.towel.spot === "front")) wear(`towel_${g.towel.spot}`, ...alt, "towel_front", "towel_rear");
  }
  g.braces.forEach((on, i) => { const n = on && wear(`brace_${"lr"[i]}`); if (n) own[n] = [roll(421) < 0.7 ? "#1c1e22" : "#8d9096", "#1a1b1f"]; });
  if (g.backPlate && wear("backplate")) own.backplate = [g.backPlate.color, "#1a1c21"];
  if (g.wristband && wear("wristband")) own.wristband = [g.wristband.color, "#f2f2ee"];
  if (g.handWarmer && wear("warmer")) own.warmer = [g.handWarmer.color, uni.trim || "#1a1c21"];

  // Build.
  const base = B.base || { w: b.w, belly: b.belly, thigh: b.thigh }, span = B.span || {};
  const girth = (b.w + b.limb) / 2 - base.w;
  const shape = {
    bulk: clamp(girth / (span.bulk || 0.09), -1, 1),
    belly: clamp((b.belly - base.belly) / (span.belly || 0.4), span.bellyMin ?? 0, 1),
    thigh: clamp((b.thigh - base.thigh) / (span.thigh || 0.14), -1, 1),
  };

  const kit = { ...(colors || kitColors(uni)), cleats: d.cleat, sleeves: d.sleeveColor, gloves: arms.r.glove || arms.l.glove || "#1b1c20", towel: g.towel ? g.towel.color : "#f3f3ee", hair: g.hair ? g.hair.color : "#1f1610" };
  const num = numberColorsFor(uni), n = clamp(Math.round(Number(p.num) || 0), 0, 99);
  return {
    body, pieces, visor, worn: [...worn], face, shape, arms, own, kit, dress: d, gear: g, beard: beardOf(faces[face], d.skinIdx, g.hair, roll(433)),
    number: { n, fill: num.fill, outline: num.outline, weight: num.outline ? clamp(num.outlineWeight * 0.5, 0.025, 0.045) : 0 },
    sock: d.twoToneSock ? { low: "#ecebe5", split: d.sockSplit } : null,
    phase: roll(431) * 6.283,
  };
}

// Facial hair: near black on deeper tones, with some of the face's own
// brown or red on fairer ones.
function beardOf(F, tone, hair, u) {
  const dark = [1.25, 0.95, 0.78], own = F && F.hair;
  let hue = dark, k = FINISH.beard * (0.85 + 0.4 * u);
  if (own && tone >= 4) {
    const l = Math.max(lum(own), 1e-3), w = smooth(3, 6, tone) * 0.8;
    hue = dark.map((v, i) => v + (clamp(own[i] / l, 0.4, 2) - v) * w);
    k *= 1 + w * clamp(l / 0.06, 0.6, 1.8) * 0.6;
  }
  if (hair) { const c = linear(hair.color), l = Math.max(lum(c), 1e-3); hue = c.map((v) => clamp(v / l, 0.6, 1.5)); }
  return hue.map((v) => v * k);
}

export function skinTint(head, hex) {
  const t = linear(hex), k = Math.min(FINISH.skin, FINISH.skinMax / Math.max(t[0], 0.01));
  return t.map((v, i) => clamp((v * k) / head.skinMean[i], 0.08, 2.4));
}

// Writes his palette for the materials `used` into `out` at `at`.
export function paint(head, L, used, out, at = 0) {
  const tint = skinTint(head, L.dress.skin);
  const colorOf = (slot, m, fallback) => {
    if (slot === "gear" || slot === "gear2") { const o = L.own[m.part]; return o ? graded(linear(o[slot === "gear" ? 0 : 1])) : fallback || graded(linear("#1c1e22")); }
    if (slot === "gloves" && m.side && L.arms[m.side].glove) return graded(linear(L.arms[m.side].glove));
    const hex = L.kit[slot] || FIXED[slot];
    return hex ? graded(linear(hex)) : fallback || [0.3, 0.3, 0.3];
  };
  for (const i of used) {
    const m = head.mats[i], o = at + i * TEXELS * 4;
    let row;
    if (m.kind === KIND.skin) row = [...tint, m.kind, ...L.beard.map((v) => v / (head.hair0 || 0.06)), 9, 0, 0, 0, 9, 9, m.bump, 9, 0];
    else if (m.kind === KIND.arm) {
      const A = L.arms[m.side];
      row = [...tint, m.kind, ...graded(linear(L.dress.sleeveColor)), A.cover[0], ...graded(linear(A.tape || "#ffffff")), A.cover[1], A.wrap[0], m.bump, A.wrap[1], A.sleeve === "elbow" ? 1 : 0];
    } else if (m.kind === KIND.color) {
      const k = m.slot === "eyes" ? FINISH.eye : 1;
      row = [k, k, k, m.kind, 0, 0, 0, 0, 0, 0, 0, 0, -1, m.bump, 0, 0];
    } else {
      const c = m.col ? graded(m.col.map((v) => v / Math.max(1, ...m.col))) : colorOf(m.slot, m);
      const t = [0, 1].map((j) => (m.trims && m.trims[j] ? colorOf(m.trims[j], m, c) : c));
      row = [...c, m.kind, ...t[0], m.cloth || 0, ...t[1], m.metal || 0, m.rough ?? -1, m.bump ?? 1, 0, 0];
    }
    out.set(row, o);
  }
}
