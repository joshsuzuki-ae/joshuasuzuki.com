// The Gameday players' animation, driven frame by frame without drawing.
// update() follows the live path of scene.js's update(), in the same order.
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { KNOBS } from "../../../../../js/sim/knobs.js";
import { visionFor, updateMemory, rememberAll, seen, memoryFade } from "../../../../../js/sim/vision.js";

const bytes = (f) => { const b = fs.readFileSync(f); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); };

// Loads one checkout's Gameday code. Which checkout is chosen at run time
// (--other), so these imports cannot sit at the top of the file.
export async function loadGameday(root) {
  const js = path.resolve(root, "qb/js");
  if (!fs.existsSync(path.join(js, "gameday/captured.js"))) throw new Error(`${root} has no qb/js/gameday/captured.js`);
  const imp = (f) => import(pathToFileURL(path.join(js, f)).href);
  const [M, C, Rig, Scene, Teams, Skin, THREE] = await Promise.all(["gameday/motion.js", "gameday/captured.js", "gameday/rig.js", "gameday/scene.js", "render/teams.js", "gameday/skinned.js", "gameday/vendor/three.module.min.js"].map(imp));
  const lib = C.parseClips(bytes(path.join(js, "gameday/assets/mocap.bin")));
  const model = Skin.parseModel(bytes(path.join(js, "gameday/assets/player.bin")));
  const mat = () => new THREE.MeshStandardMaterial();
  const skin = Skin.createSkinned({ model, capacity: 22, shadows: false, materials: { body: mat(), helmet: mat(), stripe: mat(), mask: mat() }, numbers: { material: mat(), version: 0, cell: () => [0, 0, 1, 1] } });
  return { root, M, C, Rig, Scene, Teams, lib, skin: createSkinReader(skin, model) };
}

// Where the modeled player's bones and helmet end up. skinned.js re-solves
// the arms and resets hip height, so these differ from the joints it is fed.
function createSkinReader(skin, model) {
  const H = model.head, idx = Object.fromEntries(H.bones.map((b, i) => [b.name, i]));
  const chestBone = idx.spine_03, headBone = idx.Head;
  // The middle and size of his head, found as skinned.js finds them.
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let n = 0; n < H.verts; n++) {
    if (model.sj[n * 4] !== headBone || model.zone[n] === 6 || model.pos[n * 3 + 2] < H.bones[headBone].p[2] + 0.02) continue;
    for (let a = 0; a < 3; a++) { lo[a] = Math.min(lo[a], model.pos[n * 3 + a]); hi[a] = Math.max(hi[a], model.pos[n * 3 + a]); }
  }
  const mid = lo.map((v, a) => (v + hi[a]) / 2), helmetR = Math.max(...lo.map((v, a) => hi[a] - v)) * 0.5 * 1.27;
  const between = (n) => { const p = H.bones[idx[n + "_l"]].p; return [p[0], 0, p[2], p[1]]; };
  const hipMid = between("thigh"), shMid = between("upperarm");
  return {
    pose(list, scale) {
      const info = skin.update(list, scale);
      const out = new Map();
      for (const it of list) {
        const pl = skin.placeOf(it.p.id), m = pl.bones;
        const at = (i, v) => { const o = i * 16; return [m[o] * v[0] + m[o + 4] * v[1] + m[o + 8] * v[2] + m[o + 12], m[o + 1] * v[0] + m[o + 5] * v[1] + m[o + 9] * v[2] + m[o + 13], m[o + 2] * v[0] + m[o + 6] * v[1] + m[o + 10] * v[2] + m[o + 14]]; };
        // A direction in his bind pose (+x forward, +z up) carried by a bone.
        const turn = (name, v) => { const o = idx[name] * 16, k = it.J.k; return [(m[o] * v[0] + m[o + 4] * v[1] + m[o + 8] * v[2]) / k, (m[o + 1] * v[0] + m[o + 5] * v[1] + m[o + 9] * v[2]) / k, (m[o + 2] * v[0] + m[o + 6] * v[1] + m[o + 10] * v[2]) / k]; };
        const bones = {};
        for (const b of WANTED) bones[b] = at(idx[b], H.bones[idx[b]].p);
        const i = info.get(it.p.id);
        if (Math.hypot(...at(chestBone, H.bones[chestBone].p).map((v, a) => v - i.chest[a])) > 1e-3) throw new Error("skinned.js lays its bones out differently than expected");
        const axes = {};
        for (const b of ["pelvis", "spine_01", "spine_02", "spine_03", "neck_01", "Head", "foot_l", "foot_r"]) axes[b] = { fwd: turn(b, [1, 0, 0]), up: turn(b, [0, 0, 1]) };
        out.set(it.p.id, { k: it.J.k, bones, axes, palms: i.hands.map((h) => h.slice()), head: at(headBone, mid),
          // Where the hips and shoulders sit in the bind pose, carried by the trunk bones.
          trunk: [[idx.pelvis, hipMid], [chestBone, shMid]].map(([i, c]) => [at(i, c), at(i, [c[0], c[3], c[2]]), at(i, [c[0], -c[3], c[2]])]) });
      }
      return out;
    },
  };
}
const WANTED = ["l", "r"].flatMap((s) => ["upperarm", "lowerarm", "thigh", "calf", "foot"].map((b) => `${b}_${s}`));

// A fresh picture for one snap. `watch` names the players whose posing is
// timed on its own; `vision` hides defenders out of the quarterback's sight.
export function createDriver(G, { game, book }, { scale = 1, vision = false, watch = [] } = {}) {
  const { M, C } = G;
  const theme = G.Teams.resolveTheme({ playbook: book, seedKey: game.seedKey, weather: game.weather, road: !!game.road });
  const captured = C.createCaptured(G.lib), eyeGuard = C.createEyeGuard();
  const motion = M.createMotion(), catchEase = M.createCatchEase(), meshEase = M.createMeshEase(), apart = M.createApart(), after = M.createAfter(), before = M.createBefore();
  const offsets = new Map(), builds = new WeakMap(), lying = [], mem = new Map();
  const clock = { at: null, t: null, offense: null, tape: false, phase: null, rewound: false };
  const fl = { deadAt: null, set: null }, EMPTY = new Map();
  const timed = new Set(watch);
  let drawnAt = null, wasLoose = false, lastPhase = null, lastT = null, sawSnap = false;

  function update(s, now) {
    const t0 = performance.now();
    let own = 0;
    const each = new Map(), bill = (id, c0) => { const d = performance.now() - c0; own += d; each.set(id, (each.get(id) || 0) + d); };
    const cutFrame = drawnAt === null, presnap = s.phase === "presnap", tail = !!(s.incompleteTail && s.incompleteTail.active);
    if (s.phase === "dead" && !tail) { if (fl.deadAt === null) { fl.deadAt = now; fl.set = M.whoFalls(s); } }
    else { fl.deadAt = null; fl.set = null; }
    const ctx = { state: s, lead: 0, huddle: false, fallers: fl.set, deadFor: fl.deadAt === null ? 0 : now - fl.deadAt, replay: false, snap: cutFrame, eyes: undefined, eyesUp: 0, alone: eyeGuard.alone() };
    if (cutFrame && presnap) after.carry(s, EMPTY);
    const dt = cutFrame ? 0 : Math.min(0.1, Math.max(0, now - drawnAt));
    drawnAt = now;
    const loose = s.phase === "dead" && !tail;
    const jump = !!G.Scene.shouldCutDeadJump && G.Scene.shouldCutDeadJump({ loose, wasLoose, wasReplay: false, samePlay: lastT !== null, lastPhase, lastT, t: s.t, dt, resultKind: s.result ? s.result.kind : null });
    if (jump) { ctx.snap = true; apart.reset(); }
    lastT = s.t; lastPhase = s.phase;
    const baseCut = ctx.snap || cutFrame || wasLoose;
    let playDt = dt, rewound = false;
    if (loose) Object.assign(clock, { at: null, t: null, offense: null, tape: false, phase: null, rewound: false });
    else {
      playDt = M.stepPlayClock(clock, { t: s.t, lead: 0, phase: s.phase, offense: s.offense, tape: false, cut: baseCut, first: cutFrame, dt });
      rewound = !!clock.rewound;
      if (s.phase === "dead" && !(s.incompleteTail && tail)) playDt = dt;
    }
    const cut = baseCut || rewound;
    if (rewound) ctx.snap = true;
    ctx.playDt = playDt;
    const eased = catchEase.update(s, { now, lead: 0, replay: false, deadFor: ctx.deadFor, cut: jump });
    const meshed = meshEase.update(s, now, jump || rewound, false);
    const lunged = M.tackleEase(s, ctx.fallers, ctx.deadFor);
    const out = M.shoveEase(s, ctx.deadFor) || [];
    if (!tail) after.update(s, { deadFor: ctx.deadFor, dt, replay: false, fallers: ctx.fallers, down: captured.down, bodies: lying, apart, scale, shoved: out, huddle: false, eyes: undefined, home: theme.road ? "D" : "O" });
    before.update(s, { now, cut: ctx.snap, scale, defense: theme.defense });
    const moved = [eased, meshed, lunged, ...out];
    const item = (p, uni) => {
      const run = out.find((e) => e.id === p.id) || null;
      const on = tail ? run : after.get(p.id) || run, led = before.get(p.id);
      if (!builds.has(p)) builds.set(p, G.Rig.buildOf(p, uni));
      const w = timed.has(p.id), c0 = w ? performance.now() : 0;
      const pose = motion.pose(p, ctx, now, on, led);
      if (w) bill(p.id, c0);
      const it = { p, uni, cold: false, build: builds.get(p), pose, x: M.aheadX(p, 0), y: M.aheadY(p, 0), v: on ? [on.vx, on.vy] : null };
      if (on && on !== run) { it.x += on.dx; it.y += on.dy; }
      if (led) { it.x += led.dx; it.y += led.dy; }
      for (const e of moved) if (e && p.id === e.id && !(e !== on && out.includes(e))) { it.x += e.dx; it.y += e.dy; }
      return it;
    };
    // visionView() in main.js.
    let vis = null;
    if (vision && (s.phase === "live" || s.phase === "air")) {
      if (!sawSnap) { sawSnap = true; rememberAll(mem, s, now); }
      vis = visionFor(s, KNOBS);
      if (vis) updateMemory(mem, s, vis, now);
    }
    const list = s.offense.map((p) => item(p, theme.offense));
    for (const p of s.defense) {
      if (vis && seen(vis, p.x, p.y) < 0.2) {
        const m = mem.get(p.id);
        if (m && memoryFade(vis, m, now) > 0.02) { const g = { ...p, x: m.x, y: m.y, facing: m.facing, vx: 0, vy: 0 }; motion.pose(g, ctx, now); }
        continue;
      }
      list.push(item(p, theme.defense));
    }
    if (!loose) {
      if (G.Scene.separatePresnapDefense) G.Scene.separatePresnapDefense(list, scale, s.los, { offsets, dt, cut, active: presnap });
      apart.update(list, scale, dt, cut, !presnap, playDt);
    } else offsets.clear();
    wasLoose = loose;
    lying.length = 0;
    for (const it of list) {
      const w = timed.has(it.p.id), c0 = w ? performance.now() : 0;
      const J = (it.J = captured.joints(it, ctx, now, scale));
      if (w) bill(it.p.id, c0);
      if (J.release) after.place(it.p.id, J.release[0], J.release[1]);
      if (captured.down(it.p.id) || it.pose.kind === "down") lying.push(J.head[0], J.head[1], J.pelvis[0], J.pelvis[1], (J.legs[0].ankle[0] + J.legs[1].ankle[0]) / 2, (J.legs[0].ankle[1] + J.legs[1].ankle[1]) / 2);
    }
    captured.placeHands(list, ctx, now);
    eyeGuard.clear(list, undefined, now, null, ctx.snap);
    return { list, ctx, now, ms: performance.now() - t0, own, each };
  }
  return { update, captured, theme };
}
