// What stands around the field: goal posts, pylons, the chains, each
// team's equipment, and the coaches, staff, reserve players and camera
// crews. People come from `data` (see loadSidelineAssets).
import { THREE, FIELD_WIDTH, CENTER_X, BAKED_SHADOW, createBuilder, dice, lin, mix3 } from "./shared.js";
import { sidelinePeople, BENCHES, chainSpots } from "../../js/gameday/sideline.js";
import { createKit } from "./sideline-kit.js";
import * as prop from "./sideline-props.js";
import { loadSidelineAssets, peopleGeometry, peopleMaterial } from "./sideline-people.js";

export { loadSidelineAssets };

function post(B, end) {
  const y = end > 0 ? 110 : -10, top = 3.33, half = 3.08;
  B.use("#ffc81e", { rough: 0.35, grain: 0, glow: 0.03 });
  const back = y + end * 2.2;
  B.bar([CENTER_X, back, 0], [CENTER_X, back, 2.2], 0.11, 12);
  let prev = [CENTER_X, back, 2.2];
  for (let i = 1; i <= 8; i++) {
    const a = (i / 8) * (Math.PI / 2);
    const p = [CENTER_X, back - end * 2.2 * (1 - Math.cos(a)), 2.2 + (top - 2.2) * Math.sin(a)];
    B.bar(prev, p, 0.11, 12);
    prev = p;
  }
  B.bar([CENTER_X - half, y, top], [CENTER_X + half, y, top], 0.075, 10);
  for (const s of [-1, 1]) {
    B.bar([CENTER_X + s * half, y, top - 0.05], [CENTER_X + s * half, y, top + 11.5], 0.085, 10);
    B.use("#e8451c", { grain: 0 });
    B.box(CENTER_X + s * half + 0.4, y + 0.15, top + 11.3, top + 11.42, 0.9, 0.02, 0.35);
    B.use("#ffc81e", { rough: 0.35, grain: 0, glow: 0.03 });
  }
}

const { MAT } = prop;
const X = (side, o) => (side < 0 ? -o : FIELD_WIDTH + o);
const toField = (side) => (side < 0 ? 0 : Math.PI);
// Paint and vinyl: never chalk white, never void black.
const paint = (hex, k = 0.85) => lin(hex, k).map((v) => Math.min(0.62, Math.max(0.018, v)));

// Broadcast camera positions along each sideline.
const CAMS = [16, 87];

function fixedParts(theme, snap) {
  const B = createBuilder();
  for (const end of [1, -1]) {
    post(B, end);
    B.use(theme.home.primary, { rough: 0.5, grain: 0.1 });
    const y = end > 0 ? 112.2 : -12.2;
    B.bar([CENTER_X, y, 0], [CENTER_X, y, 2], 0.4, 16);
    B.use(theme.home.secondary, { rough: 0.5, grain: 0 });
    B.bar([CENTER_X, y, 1.55], [CENTER_X, y, 1.75], 0.41, 16);
  }
  B.use("#f0561a", { rough: 0.5, grain: 0 });
  for (const x of [-0.06, FIELD_WIDTH + 0.06]) for (const y of [-10.06, 0, 100, 110.06]) B.box(x, y, 0, 0.5, 0.12, 0.12);
  // Chain gang sticks.
  const c = chainSpots(snap);
  for (const [x, y] of [[c.x, c.back], [c.x, c.front], [c.boxX, c.box]]) {
    B.use([0.05, 0.05, 0.05], { rough: 0.4 }); B.bar([x, y, 0], [x, y, 2.2], 0.025, 6);
    B.use(x === c.boxX ? [0.03, 0.03, 0.03] : "#ff6a13", { rough: 0.4, grain: 0 }); B.box(x, y, 2.1, 2.45, 0.06, 0.35);
    if (x === c.boxX) { B.use([1, 0.45, 0.05], { glow: 0.3, grain: 0 }); B.box(x - 0.035, y, 2.18, 2.37, 0.01, 0.06); }
  }
  return B.geometry();
}

function equipment(K, theme, snap, rnd) {
  for (const side of [-1, 1]) {
    const t = side < 0 ? theme.home : theme.away;
    const c1 = paint(t.primary), c2 = mix3(paint(t.secondary), c1, 0.25);
    const place = (o, y, fn, turn = 0, z = 0) => K.at(X(side, o), y, z, toField(side) + turn, fn);
    const jit = (a = 0.15) => (rnd() - 0.5) * a;
    for (const b of BENCHES) {
      place(b.off, b.y, () => {
        prop.bench(K, b.long, c1, c2);
        for (const y of [-2.9, 0.1, 2.7]) if (rnd() < 0.75) K.at(-0.36, y + jit(0.6), 1.045, 0, () => prop.drape(K, rnd() < 0.7 ? MAT.white : c2, 0.38, 0.32 + rnd() * 0.15, 0.3, 0.07), -0.1);
        K.at(0, b.long / 2 - 0.5, 0.52, 0.1, () => prop.foldedTowels(K, MAT.white, 3));
        if (b === BENCHES[1]) K.at(0.75, -b.long / 2 + 0.3, 0, jit(0.6), () => prop.bottleCarrier(K, MAT.orange));
      });
    }
    // Drinks in the gaps between benches.
    for (const y of [44, 56]) place(9.6, y, () => {
      prop.table(K, 2.4, mix3(c1, MAT.black, 0.35));
      for (const k of [-0.75, -0.15]) K.at(-0.05, k, 0.825, jit(0.3), () => prop.cooler(K));
      K.at(0.05, 0.65, 0.825, jit(0.2), () => prop.foldedTowels(K, MAT.white, 4));
      K.at(0.85, 1.55, 0, 0.2, () => prop.chestCooler(K, c1));
    });
    for (const y of [32.6, 67.4]) place(9.7, y, () => prop.fan(K, c1), jit(0.5));
    place(10.6, 41.2, () => { prop.bin(K); K.at(0.1, 1.3, 0, 0.3, () => prop.duffel(K, c1)); });
    place(10.7, 58.8, () => { prop.chestCooler(K, MAT.white); K.at(-0.2, 1.4, 0, -0.4, () => prop.duffel(K, MAT.steel)); });
    // Cases behind the benches.
    [[36, 1.5, 0.95], [38, 1.2, 0.7], [47.5, 1.8, 1.0], [62, 1.6, 1.05], [70.2, 1.3, 1.2]].forEach(([y, l, h], k) => place(11.7, y + jit(0.5), () => {
      const top = prop.trunk(K, k % 3 === 1 ? MAT.black.map((v) => v * 2) : c1, 0.8, l, h);
      if (k === 1 || k === 3) K.at(0, 0.1, top, jit(0.4), () => prop.trunk(K, [0.04, 0.04, 0.045], 0.55, 0.8, 0.35, { roll: false }));
      if (k === 4) K.at(0, 0, top, 0.2, () => prop.foldedTowels(K, MAT.white, 5, c2));
    }, jit(0.12)));
    // The medical tent at one end, an open canopy with a treatment table at the other.
    place(10.8, 75, () => prop.tent(K, lin("#24406e", 0.9), lin("#1b3157", 0.9)));
    place(10.8, 27.5, () => {
      prop.tent(K, mix3(c1, MAT.black, 0.25), c2, { walls: false });
      K.at(-0.3, 0, 0, 0, () => prop.trainer(K, MAT.steel));
      K.at(0.6, -0.9, 0, 0.5, () => prop.chair(K, MAT.black));
    });
    place(8.9, 71.5, () => prop.chair(K, MAT.black), 0.3);
    place(11.2, 22, () => prop.cart(K, [0.6, 0.6, 0.58], c1), side > 0 ? Math.PI : 0);
    // Broadcast positions.
    for (const y of CAMS) {
      const aim = Math.atan2(snap.los + 8 - y, CENTER_X - X(side, 8));
      K.at(X(side, 8), y, 0, aim, () => prop.broadcastCamera(K));
      place(10.6, y + 1.3, () => { prop.reel(K, y % 2 ? [0.55, 0.28, 0.02] : [0.05, 0.12, 0.3]); K.at(0.5, -0.8, 0, 0, () => prop.coil(K)); }, jit(1));
      place(11.6, y - 1.2, () => prop.trunk(K, [0.045, 0.045, 0.05], 0.6, 1.0, 0.6), jit(0.5));
    }
  }
  // Bags and spare lenses by the end line.
  for (const [x, y] of [[10.5, 116], [21, 116.1], [36, 116], [42.5, 116]]) K.at(x, y, 0, rnd() * 6, () => (x > 30 ? prop.trunk(K, [0.05, 0.05, 0.055], 0.4, 0.6, 0.5, { roll: false }) : prop.duffel(K, MAT.black.map((v) => v * 1.5))));
}

const SKINS = ["#6e4530", "#5a3826", "#83553a", "#a87554", "#cf9c7c", "#7a4e36", "#e0b294", "#4c3022"].map((c) => lin(c));
const HAIR = ["#16110e", "#1d1611", "#2a1e16", "#3d2c20"].map((c) => lin(c));
const PLAY = { easy: ["p_stand", "p_stand2", "p_front"], hips: ["p_hips"], crossed: ["p_cross", "p_hips"], knees: ["p_knees"], kneel: ["p_front"] };
const COACH = { crossed: "c_cross", sheet: "c_sheet", headset: "c_headset", point: "c_point", hips: "c_hips" };

function uniform(u, team) {
  const L = (h, f) => paint(h || f);
  const jersey = L(u.jersey, team.primary);
  return {
    top: jersey, pants: L(u.pants, "#cccccc"),
    socks: L(u.socks, team.primary), sleeve: mix3(jersey, [0.03, 0.03, 0.035], 0.6), glove: [0.09, 0.09, 0.095], shoes: [0.02, 0.02, 0.025],
    helmet: L(u.helmet, u.jersey), stripe: L(u.stripe, u.jersey), mask: L(u.mask, u.jersey),
  };
}

function cast(theme, snap, rnd) {
  const pick = (a) => a[Math.floor(rnd() * a.length)];
  const list = [];
  const U = { [-1]: uniform(theme.road ? theme.defense : theme.offense, theme.home), 1: uniform(theme.road ? theme.offense : theme.defense, theme.away) };
  const person = (fig, x, y, yaw, colors, k) => list.push({ fig, x, y, yaw, k: k || 0.97 + rnd() * 0.06, colors: { skin: pick(SKINS), hair: pick(HAIR), ...colors } });
  for (const it of sidelinePeople(theme, snap)) {
    const { x, y, facing } = it.p, side = x < CENTER_X ? -1 : 1, st = it.pose.stance;
    if (it.role === "coach") {
      const top = paint(it.uni.jersey), i = list.length;
      person(COACH[st] || "c_cross", x, y, facing, { top: i % 3 === 2 ? [0.05, 0.052, 0.058] : top, trim: [0.06, 0.06, 0.07], pants: paint(it.uni.pants), hat: paint(it.uni.cap || it.uni.jersey), shoes: pick([[0.03, 0.03, 0.03], [0.12, 0.12, 0.12]]) });
    } else if (it.role === "chains") person(st === "stickRight" ? "k_r" : "k_l", x, y, facing, { top: [0.7, 0.3, 0.02], top2: [0.02, 0.02, 0.022], pants: [0.03, 0.03, 0.033], hat: [0.02, 0.02, 0.02], shoes: [0.02, 0.02, 0.02] }, 1);
    else if (it.role === "seated") person(it.head ? pick(["p_sit", "p_sit3"]) : "p_sit2", X(side, 9.0), y, facing, U[side]);
    else person(it.head && st !== "knees" && st !== "kneel" ? pick(["p_bare", "p_bare2", "p_bare3"]) : pick(PLAY[st] || PLAY.easy), x, y, facing, U[side]);
  }
  const free = (x, y, r = 1.1) => !list.some((p) => !p.z && Math.hypot(p.x - x, p.y - y) < r);
  const watch = (x, y) => Math.atan2((snap.los - y) * 0.5, CENTER_X - x) + (rnd() - 0.5) * 0.4;
  for (const side of [-1, 1]) {
    const t = side < 0 ? theme.home : theme.away;
    for (let tries = 0; tries < 40; tries++) {
      const x = X(side, 6 + rnd() * 1.9), y = 36 + rnd() * 30;
      if (!free(x, y, 1.3)) continue;
      person(pick(["p_stand", "p_stand2", "p_hips", "p_cross", "p_bare"]), x, y, watch(x, y), U[side]); break;
    }
    const kit = { top: pick([[0.12, 0.125, 0.13], [0.04, 0.042, 0.048], paint(t.primary, 0.6)]), pants: [0.035, 0.037, 0.042], hat: paint(t.primary), shoes: [0.03, 0.03, 0.03] };
    person("s_cross", X(side, 10.6), 29.6 + 0.6, watch(X(side, 10.6), 30), kit);
    person("s_front", X(side, 10.9), 45.2, watch(X(side, 10.9), 45), kit);
    for (const y of CAMS) {
      const aim = Math.atan2(snap.los + 8 - y, CENTER_X - X(side, 8));
      person("f_oper", X(side, 8) - Math.cos(aim) * 0.75, y - Math.sin(aim) * 0.75, aim, { top: paint("#59606a"), top2: [0.03, 0.03, 0.035], pants: paint("#6d6552"), hat: [0.03, 0.03, 0.03], shoes: [0.02, 0.02, 0.02] }, 1);
    }
    // Helmets left on the benches.
    for (const b of BENCHES) for (let k = 0; k < 8; k++) {
      const y = b.y - 2.5 + rnd() * 5;
      if (!free(X(side, 9), y, 0.9)) continue;
      list.push({ fig: "helmet", x: X(side, 9 - 0.05), y, z: 0.51, yaw: toField(side) + (rnd() - 0.5) * 2, colors: U[side] });
      break;
    }
  }
  // Photographers behind the end line and outside the team areas.
  const vests = ["#b5a03a", "#3c6a47", "#2f4c7a", "#a84a30"].map((c) => paint(c));
  const shooter = (x, y, fig) => person(fig || pick(["f_kneel", "f_kneel", "f_kneel2"]), x, y, Math.atan2(snap.los + 5 - y, (snap.ballX ?? CENTER_X) - x),
    { top: pick(vests), top2: pick([[0.04, 0.04, 0.045], [0.1, 0.11, 0.13], [0.2, 0.2, 0.2]]), pants: pick([[0.04, 0.05, 0.08], [0.03, 0.03, 0.033], paint("#7b705a")]), hat: pick([[0.03, 0.03, 0.03], [0.25, 0.22, 0.17]]), shoes: [0.03, 0.03, 0.03] }, 1);
  for (let k = 0; k < 9; k++) { const x = 8 + k * 4.6 + rnd() * 1.2; if (Math.abs(x - CENTER_X) > 3.5) shooter(x, 113.5 + rnd() * 2, k === 7 ? "f_stand" : k === 2 ? "f_wait" : null); }
  for (const [side, y] of [[-1, 18.5], [-1, 83], [-1, 89.5], [1, 82.5]]) shooter(X(side, 5 + rnd()), y + rnd());
  return list;
}

export function createSideline({ light, theme, snap, material, data }) {
  const rnd = dice(41), group = new THREE.Group();
  const add = (mesh) => { mesh.layers.enable(BAKED_SHADOW); mesh.receiveShadow = true; group.add(mesh); return mesh; };
  add(new THREE.Mesh(fixedParts(theme, snap), material));
  const K = createKit();
  equipment(K, theme, snap, rnd);
  add(new THREE.Mesh(K.geometry(), material));
  const list = cast(theme, snap, rnd);
  const people = (d) => {
    const mat = peopleMaterial(light);
    // In a few blocks, so those out of view are not drawn.
    const blocks = new Map();
    for (const p of list) { const key = p.y > 105 ? "end" : `${p.x < CENTER_X}${Math.floor(p.y / 25)}`; if (!blocks.has(key)) blocks.set(key, []); blocks.get(key).push(p); }
    for (const b of blocks.values()) add(new THREE.Mesh(peopleGeometry(d, b), mat));
  };
  // Without preloaded `data` the people arrive after shadows are baked.
  if (data) people(data);
  else loadSidelineAssets().then(people, (e) => console.error(e));
  return { group };
}
