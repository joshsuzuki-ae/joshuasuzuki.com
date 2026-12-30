// The players on the field, each one draw over the pack's shared vertices.
// A player's own index list strings together the pieces he wears at every
// level of detail.
import { THREE, LIVE_SHADOW } from "../render/shared.js";
import { B, NB, BONES, PARENT } from "../anim/skeleton.js";
import { lookOf, paint, kitColors, graded, linear, TEXELS } from "./dress.js";
import { createMaterials, playerUniforms, detailMap } from "./material.js";
import { loadPack } from "./pack.js";

// Per quality level: men at full and middle detail, and the least height
// in pixels for each. The rest wear the far mesh.
export const DETAIL = [
  { full: 5, fullPx: 110, mid: 8, midPx: 60, fine: 1 },
  { full: 3, fullPx: 160, mid: 6, midPx: 80, fine: 1 },
  { full: 1, fullPx: 260, mid: 4, midPx: 110, fine: 0 },
];
const ROWS = 48;
const FULL = 0, MID = 1, FAR = 2, INSIDE = 3, CAST = 4;
const HANDS = ["open", "fist", "grip", "eyes", "tuck"];
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

const swap = (head, k, l) => {
  if (l !== INSIDE || !/\/hand_[lr]$/.test(k)) return k;
  const own = k.replace("/hand_", "/fphand_");
  return head.pieces[own] ? own : k;
};

// What loadModels() returns for the pack: the rigs the animation layer
// needs and the pack itself.
export function modelsOf(pack) {
  const { head } = pack, models = {};
  for (const [n, r] of Object.entries(head.rigs)) models[n] = { bones: head.bones, prims: [], extras: r.extras || {}, calibration: r.calibration };
  return { models, low: {}, pack };
}
export async function loadPlayerModels(opts = {}) {
  const pack = await loadPack(opts);
  pack.maps.fine = detailMap();
  return modelsOf(pack);
}

// The index list of a set of pieces, with [start, count] per level.
export function assemble(pack, keys, levels = [FULL, MID, FAR, CAST]) {
  const { head, index } = pack, ranges = {};
  const lists = levels.map((l) => keys.map((k) => { const r = head.pieces[swap(head, k, l)].r; return [r[l * 2], r[l * 2 + 1]]; }));
  const out = new Uint32Array(lists.flat().reduce((a, r) => a + r[1], 0));
  let at = 0;
  lists.forEach((list, i) => {
    const from = at;
    for (const [s, n] of list) { out.set(index.subarray(s, s + n), at); at += n; }
    ranges[levels[i]] = [from, at - from];
  });
  return { index: out, ranges };
}

// Rotates v by quaternion q[o..o+3].
function turn(q, o, v, out) {
  const x = q[o], y = q[o + 1], z = q[o + 2], w = q[o + 3];
  const tx = 2 * (y * v[2] - z * v[1]), ty = 2 * (z * v[0] - x * v[2]), tz = 2 * (x * v[1] - y * v[0]);
  out[0] = v[0] + w * tx + y * tz - z * ty; out[1] = v[1] + w * ty + z * tx - x * tz; out[2] = v[2] + w * tz + x * ty - y * tx;
  return out;
}

// Weights of the corrective shapes, as prig.drivers() has them.
const tmp = [0, 0, 0];
export function drive(sk, q, out, D) {
  for (const S of sk.sides) {
    turn(q, S.leg.a * 4, S.leg.U, tmp);
    out[D[`hip_${S.s}`]] = smooth(0.45, 1.45, Math.atan2(tmp[2], -tmp[1]));
    const L = S.leg.L;
    turn(q, S.leg.b * 4, L, tmp);
    out[D[`knee_${S.s}`]] = smooth(0.6, 1.8, Math.acos(clamp(tmp[0] * L[0] + tmp[1] * L[1] + tmp[2] * L[2], -1, 1)));
    turn(q, S.arm.a * 4, S.arm.U, tmp);
    out[D[`arm_${S.s}`]] = smooth(0.1, 0.9, tmp[2] + Math.max(tmp[1], 0));
  }
  return out;
}

// What hand `i` (0 left) is doing: weights of open, fist, grip, eyes and
// tuck. Without a tuck shape the grip serves for it.
export function handShape(man, i, out = [0, 0, 0, 0, 0], tucks = false) {
  const I = man.intent, H = I.hands, g = man.grip, S = man.sk.sides[i], q = man.pose.q, o = S.fingers * 4;
  const hold = smooth(0, 1, g.on) * (i ? 1 : g.tuck);
  const curl = 2 * Math.asin(clamp((q[o] * S.curl[0] + q[o + 1] * S.curl[1] + q[o + 2] * S.curl[2]) * (q[o + 3] < 0 ? -1 : 1), -1, 1));
  let open = Math.max(H.open || 0, (H.press || 0) * 0.6, (H.reach || 0) * 0.7, I.stance === "three" ? 0.5 : 0, I.eyes ? 0.6 : 0, smooth(-0.02, -0.14, curl) * 0.6);
  if (I.kind === "qbUnder" || I.kind === "clap") open = Math.max(open, 0.8);
  const fist = (1 - open) * Math.max(smooth(0.3, 0.8, curl) * 0.7, smooth(2.5, 6, I.speed || 0) * 0.65) * (I.down ? 0.3 : 1);
  const free = 1 - hold, eyes = I.eyes ? 1 : 0;
  const one = tucks ? 1 - smooth(0.2, 0.8, g.tuck) : 0;
  out[0] = open * free; out[1] = fist * free; out[2] = hold * (1 - eyes) * (1 - one); out[3] = hold * eyes; out[4] = hold * (1 - eyes) * one;
  return out;
}

export function createPackedSquad({ light, theme, data }) {
  const pack = data.pack, { head } = pack;
  const group = new THREE.Group();
  group.name = "players";
  const width = Math.max(1, head.mats.length) * TEXELS;
  const pal = new Float32Array(width * ROWS * 4);
  const palette = new THREE.DataTexture(pal, width, ROWS, THREE.RGBAFormat, THREE.FloatType);
  palette.needsUpdate = true;
  const mats = createMaterials(light, pack, palette), wx = mats.wx;
  const cold = theme.time === "night" || theme.weather === "snow" || wx.snow > 0 || wx.night > 0.5;
  const D = Object.fromEntries(head.drivers.map((n, i) => [n, i]));
  const at = ["l", "r"].map((s) => HANDS.map((h) => D[`${h}_${s}`] ?? 0));
  const kits = { O: kitColors(theme.offense, theme.road ? theme.away : theme.home), D: kitColors(theme.defense, theme.road ? theme.home : theme.away) };

  const bound = new THREE.Sphere(new THREE.Vector3(0, 1, 0), 2.6);
  const shadowMat = new THREE.MeshBasicMaterial();
  const geometry = (index, range) => {
    const g = new THREE.BufferGeometry();
    for (const k in pack.attrs) g.setAttribute(k, pack.attrs[k]);
    g.setIndex(index);
    g.boundingSphere = bound;
    if (range) g.setDrawRange(range[0], range[1]);
    return g;
  };
  const mesh = (g, m, sk) => { const s = new THREE.SkinnedMesh(g, m); s.bind(sk, new THREE.Matrix4()); s.boundingSphere = bound; s.receiveShadow = true; return s; };

  // Kept unseen in the scene so that the programs compile with the world
  // even when no player is there yet.
  const warm = new THREE.Group();
  warm.visible = false;
  {
    const bone = new THREE.Bone(), sk = new THREE.Skeleton([bone]), idx = new THREE.BufferAttribute(new Uint32Array(3), 1);
    const m = mats.body(playerUniforms());
    m.addEventListener("dispose", () => palette.dispose());
    warm.add(bone, mesh(geometry(idx), m, sk));
    if (Object.keys(head.pieces).some((k) => k.endsWith("/visor"))) warm.add(mesh(geometry(idx), mats.visor(), sk));
    group.add(warm);
  }

  const built = new Map(), free = Array.from({ length: ROWS }, (_, i) => ROWS - 1 - i);
  const men = new Map(), drawn = { near: 0 };
  let level = 0;

  function listOf(keys, levels) {
    const key = `${levels}|${keys}`;
    if (!built.has(key)) { const a = assemble(pack, keys, levels); built.set(key, { attr: new THREE.BufferAttribute(a.index, 1), ranges: a.ranges }); }
    return built.get(key);
  }

  function make(man) {
    const { p, uni } = man.it;
    if (!free.length) evict();
    const row = free.pop();
    const others = [...men.values()].map((o) => ({ body: o.look.body, face: o.look.face, mate: o.side === p.side }));
    const L = lookOf(head, p, uni, { build: man.build, cold: cold || !!man.it.cold, colors: kits[p.side] || kits.O, others });
    const body = head.bodies[L.body];
    const used = new Set(), has = new Set();
    for (const k of new Set([...L.pieces, ...L.pieces.map((k) => swap(head, k, INSIDE))])) { for (const m of head.pieces[k].m) used.add(m); for (const d of head.pieces[k].d) has.add(d); }
    paint(head, L, used, pal, row * width * 4);
    palette.needsUpdate = true;

    const root = new THREE.Group(), tilt = new THREE.Group();
    tilt.rotation.x = Math.PI / 2;
    root.add(tilt);
    const bones = BONES.map((n, i) => { const o = new THREE.Bone(); o.name = n; o.position.fromArray(man.sk.rest, i * 3); return o; });
    bones.forEach((b, i) => (PARENT[i] < 0 ? tilt : bones[PARENT[i]]).add(b));
    const w = man.sk.rig.world;
    const sk = new THREE.Skeleton(bones, BONES.map((_, i) => new THREE.Matrix4().makeTranslation(-w[i * 3], -w[i * 3 + 1], -w[i * 3 + 2])));

    const { attr, ranges } = listOf(L.pieces, [FULL, MID, FAR, CAST]);

    const u = playerUniforms(), faces = body.faces || [], F = faces[L.face];
    u.uPlFace.value.set(F ? F.at[0] - faces[0].at[0] : 0, F ? F.at[1] - faces[0].at[1] : 0, F ? F.morph || 0 : 0, row);
    const N = L.number;
    u.uPlNum.value.set(N.n < 10 ? N.n : Math.floor(N.n / 10), N.n < 10 ? -1 : N.n % 10, N.weight, 0);
    u.uPlFill.value.fromArray(graded(linear(N.fill)));
    u.uPlLine.value.fromArray(graded(linear(N.outline || N.fill)));
    u.uPlSock.value.set(...graded(linear(L.sock ? L.sock.low : L.kit.socks)), L.sock ? L.sock.split : -1);
    for (const k in L.shape) if (k in D) u.uPlDrive.value[D[k]] = L.shape[k];

    const main = mesh(geometry(attr, ranges[FAR]), mats.body(u), sk);
    const cast = mesh(geometry(attr, ranges[CAST]), shadowMat, sk);
    cast.layers.set(LIVE_SHADOW); cast.castShadow = true; cast.receiveShadow = false;
    tilt.add(main, cast);
    let visor = null;
    if (L.visor) {
      const v = listOf(L.visor, [FULL, MID, FAR]);
      visor = mesh(geometry(v.attr, v.ranges[FAR]), mats.visor(), sk);
      visor.userData.ranges = v.ranges; visor.receiveShadow = false;
      tilt.add(visor);
    }
    const me = {
      id: p.id, side: p.side, name: man.build, build: man.build, num: p.num, root, tilt, bones, skeleton: sk, lods: [[main], [main], [main]], lod: -1, atlas: true, inner: [main], inside: false, shown: null,
      slots: BONES.map((_, i) => i), odd: false,
      look: L, row, main, cast, visor, attr, ranges, u, seen: -1, of: null,
      bends: ["hip_l", "hip_r", "knee_l", "knee_r", "arm_l", "arm_r"].some((k) => has.has(k)),
      hands: ["l", "r"].map((s) => HANDS.some((h) => has.has(`${h}_${s}`))),
      tucks: ["l", "r"].map((s) => has.has(`tuck_${s}`)),
      hand: [HANDS.map(() => 0), HANDS.map(() => 0)],
      seat: ["l", "r"].map((s) => { const own = L.pieces.find((k) => k.endsWith(`_${s}`) && /\/(hand|glove)_/.test(k)), S = own && (head.seats || {})[own.split("/")[0]]; return S ? HANDS.map((h) => S[`${h}_${s}`] || null) : null; }),
      sways: L.worn.some((n) => /^(towel|hair)/.test(n)), towel: (L.worn.find((n) => n.startsWith("towel_")) || "").slice(6), trail: [0, 0, 0], swing: L.phase,
    };
    group.add(root);
    men.set(p.id, me);
    return me;
  }

  function drop(me) {
    group.remove(me.root);
    me.skeleton.dispose();
    me.main.material.dispose();
    free.push(me.row);
    men.delete(me.id);
  }
  // The palette is full: let go of someone not on the field.
  function evict() {
    for (const me of men.values()) if (!me.root.visible && !present.has(me.id)) return drop(me);
    drop(men.values().next().value);
  }

  const want = HANDS.map(() => 0), off = [0, 0, 0], turnQ = new THREE.Quaternion();
  // Moves hand `i` off the ball as its hold was authored.
  function seat(me, i, bone) {
    off[0] = off[1] = off[2] = 0;
    me.seat[i].forEach((v, j) => { if (v) for (let c = 0; c < 3; c++) off[c] += v[c] * me.hand[i][j]; });
    const O = me.u.uPlSeat.value;
    if (off[0] || off[1] || off[2]) {
      turnQ.identity();
      for (let b = bone; b > 0; b = PARENT[b]) turnQ.premultiply(me.bones[b].quaternion);
      turn([turnQ.x, turnQ.y, turnQ.z, turnQ.w], 0, off, off);
    }
    O[i * 3] = off[0]; O[i * 3 + 1] = off[1]; O[i * 3 + 2] = off[2];
  }
  function wear(me, man) {
    const { pose, frame: f } = man;
    // A body far from its root stays inside its culling sphere by moving
    // the root under it.
    let ox = 0, oz = 0, x = f.x, y = f.y;
    if (Math.hypot(pose.p[0], pose.p[2]) > 1) {
      ox = pose.p[0]; oz = pose.p[2];
      const c = Math.cos(f.face) * f.k, s = Math.sin(f.face) * f.k;
      x += oz * c - ox * s; y += oz * s + ox * c;
    }
    me.root.position.set(x, y, 0);
    me.root.rotation.set(0, 0, f.face + Math.PI / 2);
    me.root.scale.setScalar(f.k);
    for (let i = 1; i < NB; i++) me.bones[i].quaternion.fromArray(pose.q, i * 4);
    me.bones[1].position.set(pose.p[0] - ox, pose.p[1], pose.p[2] - oz);
    me.bones[27].position.fromArray(pose.s);

    const W = me.u.uPlDrive.value;
    if (me.bends) drive(man.sk, pose.q, W, D);
    const fresh = me.of !== man || man.tick < me.seen, moved = fresh || man.tick !== me.seen;
    const dt = moved ? man.dt || 0 : 0, snap = fresh || (moved && man.cut);
    me.of = man; me.seen = man.tick;
    for (let i = 0; i < 2; i++) {
      if (!me.hands[i]) continue;
      const S = man.sk.sides[i], h = me.hand[i];
      me.bones[S.fingers].quaternion.identity();
      if (moved) {
        handShape(man, i, want, me.tucks[i]);
        const k = snap ? 1 : 1 - Math.exp(-dt * 18);
        for (let j = 0; j < HANDS.length; j++) h[j] += (want[j] - h[j]) * k;
      }
      for (let j = 0; j < HANDS.length; j++) W[at[i][j]] = h[j];
      if (me.seat[i]) seat(me, i, B[i ? "hand_r" : "hand_l"]);
    }
    if (me.sways && moved) {
      const I = man.intent, c = Math.cos(f.face), s = Math.sin(f.face), gust = 0.4 + 0.3 * (wx.wind.gust || 0);
      // Air past him: against his run and along the wind.
      const ax = wx.wind.x * gust - (I.vx || 0), ay = wx.wind.y * gust - (I.vy || 0), sp = Math.hypot(ax, ay);
      const len = I.down ? 0 : 0.12 * smooth(0.5, 9, sp), k = sp > 1e-3 ? len / sp : 0;
      let fwd = (ax * c + ay * s) * k, left = (-ax * s + ay * c) * k;
      // Air does not push a towel through the body it hangs on.
      if (me.towel === "front") fwd = Math.max(fwd, 0);
      else if (me.towel === "rear") fwd = Math.min(fwd, 0);
      else if (me.towel === "left") left = Math.max(left, -0.02);
      else if (me.towel === "right") left = Math.min(left, 0.02);
      const e = snap ? 1 : 1 - Math.exp(-dt * 7), T = me.trail;
      T[0] += (left - T[0]) * e; T[1] += (len * 0.45 - T[1]) * e; T[2] += (fwd - T[2]) * e;
      me.swing = (me.swing + dt * (6 + sp * 1.6)) % 6283;
      me.u.uPlSway.value.set(T[0], T[1], T[2], me.swing);
    }
  }

  function show(me, lod) {
    me.lod = lod;
    me.inside = lod === -2;
    // Only the body the camera sits in needs the headless list.
    const list = me.inside ? listOf(me.look.pieces, [INSIDE]) : me, r = list.ranges[me.inside ? INSIDE : lod], g = me.main.geometry;
    if (g.index !== list.attr) g.setIndex(list.attr);
    g.setDrawRange(r[0], r[1]);
    me.main.frustumCulled = lod !== -2;
    if (me.visor) {
      me.visor.visible = lod !== -2;
      if (lod >= 0) { const v = me.visor.userData.ranges[lod]; me.visor.geometry.setDrawRange(v[0], v[1]); }
    }
  }

  const order = [], present = new Set();
  function update(list) {
    const Q = DETAIL[level];
    let full = 0, mid = 0;
    drawn.near = 0;
    for (const me of men.values()) me.root.visible = false;
    order.length = 0; present.clear();
    for (const man of list) { order.push(man); present.add(man.id); }
    order.sort((a, b) => b.it.tall - a.it.tall);
    for (const man of order) {
      let me = men.get(man.id);
      if (me && (me.build !== man.build || me.num !== man.it.p.num)) { drop(me); me = null; }
      me ||= make(man);
      wear(me, man);
      me.root.visible = true;
      const tall = man.it.tall || 0;
      const over = (l, px) => tall * (me.lod >= 0 && me.lod <= l ? 1.15 : 1) > px;
      let lod = FAR;
      if (man.intent.eyes) lod = -2;
      else if (full < Q.full && over(FULL, Q.fullPx)) { lod = FULL; full++; }
      else if (mid < Q.mid && over(MID, Q.midPx)) { lod = MID; mid++; }
      if (lod < FAR) drawn.near++;
      if (lod !== me.lod) show(me, lod);
      me.root.updateMatrixWorld(true);
    }
    return men;
  }
  return {
    group, update, drawn, men,
    quality(i) { level = clamp(i | 0, 0, DETAIL.length - 1); mats.quality.value.x = DETAIL[level].fine; },
  };
}
