// Players and ball: the current Gameday motion and ball, driven as scene.js
// drives them and lit by the new pipeline. The bodies are the glTF
// characters (characters.js) or, with none given, the stand-ins.
import { THREE } from "./shared.js";
import { createCharacters, loadCharacters } from "./characters.js";
import { editLast } from "./lighting.js";
import { DT } from "../../js/sim/engine.js";
import { seen, memoryFade } from "../../js/sim/vision.js";
import { buildOf } from "../../js/gameday/rig.js";
import { numberColorsFor } from "../../js/gameday/looks.js";
import { paintNumber } from "../../js/gameday/field-paint.js";
import { loadModel, createSkinned } from "../../js/gameday/skinned.js";
import { loadClips, createCaptured, createEyeGuard } from "../../js/gameday/captured.js";
import { createMotion, createCatchEase, createMeshEase, createApart, createAfter, createBefore, tackleEase, shoveEase, whoFalls, momentOf, ballHolder, aheadX, aheadY, stepPlayClock } from "../../js/gameday/motion.js";
import { createBall, centerSpot } from "../../js/gameday/ball.js";
import { createBodies } from "../../js/gameday/bodies.js";
import { separatePresnapDefense } from "../../js/gameday/scene.js";

const asset = (n) => new URL(`../../js/gameday/assets/${n}`, import.meta.url).href;
export const loadPlayers = (standIn) => Promise.all([loadModel(asset("player.bin")), loadClips(asset("mocap.bin")), standIn ? null : loadCharacters()]).then(([model, clips, chars]) => ({ model, clips, chars }));

const GHOST = Object.fromEntries(["jersey", "pants", "socks", "helmet", "stripe", "mask", "skin", "shoe", "glove"].map((k) => [k, "#9fb0c8"]));

function plates(light, theme, aniso) {
  const cell = 256, across = 8, down = 4;
  const cv = document.createElement("canvas");
  cv.width = cell * across; cv.height = cell * down;
  const g = cv.getContext("2d", { willReadFrequently: true });
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = aniso;
  const material = light.std({ map: tex, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: 0.12, alphaTest: 0.4, alphaToCoverage: true, roughness: 0.62, polygonOffset: true, polygonOffsetFactor: -1.5, polygonOffsetUnits: -1.5 }, { player: true, tag: "plates" });
  const look = { O: numberColorsFor(theme.offense), D: numberColorsFor(theme.defense) };
  const taken = new Map();
  return {
    material, version: 1,
    cell(side, num) {
      const key = `${side}${num}`;
      let at = taken.get(key);
      if (at === undefined) {
        at = Math.min(taken.size, across * down - 1);
        taken.set(key, at);
        const L = look[side] || look.O;
        paintNumber(g, num, (at % across) * cell, Math.floor(at / across) * cell, cell, L.fill, L.outline || null, L.outlineWeight || 0.08);
        tex.needsUpdate = true;
      }
      return [(at % across) / across, 1 - (Math.floor(at / across) + 1) / down, 1 / across, 1 / down];
    },
  };
}

export function createPlayers({ light, theme, loaded, aniso }) {
  const dim = "diffuseColor.rgb *= 0.85;";
  const std = (p) => light.std(p, { player: true, tag: "player", color: dim });
  // The stand-ins' own fill was made for the old lights. Most of it gives
  // way to the light captured from the stadium.
  const calm = (f) => f.replace("RECIPROCAL_PI * 0.5 * fill * fill", "RECIPROCAL_PI * 0.15 * fill * fill").replace("mix(0.6, 1.12,", "mix(0.8, 1.05,");
  const calmHelmet = (f) => f.replace("env * F * coat;", "env * F * coat * 0.3;").replace("* 0.025) * coat", "* 0.025) * coat * gxSun");
  const helmet = light.std({ roughness: 0.24, side: THREE.DoubleSide }, { tag: "helmet", color: dim });
  const stripe = light.std({ roughness: 0.24 }, { tag: "helmet", color: dim });
  const body = light.std({ vertexColors: true, roughness: 0.78 }, {
    player: true, tag: "body",
    vPars: "attribute float aAlong; attribute vec2 aBand; attribute vec3 aBandCol; varying float vAlong; varying vec2 vBand; varying vec3 vBandCol;",
    vMain: "vAlong = aAlong; vBand = aBand; vBandCol = aBandCol;",
    fPars: "varying float vAlong; varying vec2 vBand; varying vec3 vBandCol;",
    color: "if (vAlong >= vBand.x && vAlong <= vBand.y) diffuseColor.rgb = vBandCol; " + dim,
  });
  const numbers = plates(light, theme, aniso);
  const skinned = createSkinned({
    model: loaded.model, capacity: 22, shadows: true, numbers,
    materials: {
      body,
      helmet, stripe,
      mask: std({ roughness: 0.35, metalness: 0.3 }),
      cloth: std({ roughness: 0.85 }), brace: std({ roughness: 0.42, metalness: 0.35 }), hair: std({ roughness: 0.9 }), gear: std({ roughness: 0.32, metalness: 0.08 }),
      visor: new THREE.MeshStandardMaterial({ color: "#d8ebff", transparent: true, opacity: 0.28, roughness: 0.08, metalness: 0.25, depthWrite: false, side: THREE.DoubleSide }),
    },
  });
  editLast(body, "calm", calm);
  editLast(numbers.material, "calm", calm);
  editLast(helmet, "calm", calmHelmet);
  editLast(stripe, "calm", calmHelmet);
  const chars = loaded.chars ? createCharacters({ light, theme, data: loaded.chars, numbers }) : null;
  const captured = createCaptured(loaded.clips);
  const ball = createBall((p) => light.std({ ...p, emissiveIntensity: 0.3, roughness: 0.55 }, { player: true, tag: "ball" }));
  const gm = new THREE.MeshLambertMaterial({ transparent: true, opacity: 0.3, side: THREE.DoubleSide, emissive: "#556070" });
  const ghosts = createBodies({ capacity: 11, ghost: true, shadows: false, materials: { body: new THREE.MeshLambertMaterial({ vertexColors: true, transparent: true, depthWrite: true }), helmet: gm, skin: gm, shoe: gm } });
  ghosts.group.traverse((o) => o.isInstancedMesh && o.setColorAt(0, new THREE.Color("#fff")));
  const group = new THREE.Group();
  group.add(skinned.group, ball.group, ghosts.group);
  if (chars) group.add(chars.group);

  const motion = createMotion(), catchEase = createCatchEase(), meshEase = createMeshEase(), apart = createApart(), after = createAfter(), before = createBefore(), eyeGuard = createEyeGuard();
  const offsets = new Map(), falls = new WeakMap(), builds = new WeakMap(), wasNear = new Set(), lying = [];
  const clock = { at: null, t: null, offense: null, tape: false, phase: null, rewound: false };
  const fwd = new THREE.Vector3();
  let hadOld = false, drawnAt = null, wasLoose = false, snapFrom = null, maxNear = 10;

  function update(frame, camera, pxH) {
    const s = frame.state, now = frame.now || 0, scale = frame.scale || 1, tape = frame.tape || null;
    const play = tape ? momentOf(s, tape) : s;
    const lead = Math.min(Math.max(tape ? tape.fraction * DT : frame.lead || 0, 0), 0.05);
    const vis = frame.vision, hide = frame.hide, presnap = s.phase === "presnap";
    let fl = falls.get(s);
    if (!fl) falls.set(s, (fl = { deadAt: null, set: null }));
    const tail = !!(play.incompleteTail && play.incompleteTail.active);
    if (s.phase === "dead" && !frame.replay && !tail) { if (fl.deadAt === null) { fl.deadAt = now; fl.set = whoFalls(s); } }
    else { fl.deadAt = null; fl.set = null; }
    const ctx = { state: play, lead, huddle: !!frame.huddle, fallers: frame.replay ? null : fl.set, deadFor: fl.deadAt === null ? 0 : now - fl.deadAt, replay: !!frame.replay, snap: !!frame.cut, eyes: frame.eyes, eyesUp: frame.eyesUp || 0, alone: eyeGuard.alone() };
    if (frame.fallers !== undefined) { ctx.fallers = frame.fallers; ctx.deadFor = frame.deadFor || 0; }
    const first = drawnAt === null;
    const dt = first ? 0 : Math.min(0.1, Math.max(0, now - drawnAt));
    drawnAt = now;
    const loose = play.phase === "dead" && !ctx.replay && !tail;
    const pLead = loose ? 0 : lead;
    const baseCut = ctx.snap || first || wasLoose;
    let playDt = dt, rewound = false;
    if (loose) Object.assign(clock, { at: null, t: null, offense: null, tape: false, phase: null, rewound: false });
    else {
      playDt = stepPlayClock(clock, { t: play.t, lead: pLead, phase: play.phase, offense: s.offense, tape: !!tape, cut: baseCut, first, dt });
      rewound = !!clock.rewound;
      if (play.phase === "dead" && !(play.incompleteTail && (ctx.replay || tail))) playDt = dt;
    }
    if (rewound || (wasLoose && ctx.replay)) ctx.snap = true;
    ctx.playDt = playDt;
    const cut = baseCut || rewound;
    const eased = catchEase.update(play, { now, lead: pLead, replay: ctx.replay && !tape, deadFor: tape ? 0 : ctx.deadFor, cut: rewound && ctx.replay });
    const meshed = meshEase.update(play, now, rewound, ctx.replay);
    const out = shoveEase(play, ctx.replay ? 0 : ctx.deadFor) || [];
    if (!tail) after.update(play, { deadFor: ctx.deadFor, dt, replay: ctx.replay, fallers: ctx.fallers, down: captured.down, bodies: lying, apart, scale, shoved: out, huddle: ctx.huddle, eyes: frame.eyes, home: theme.road ? "D" : "O" });
    before.update(play, { now, cut: ctx.snap, scale, defense: theme.defense });
    const moved = [eased, meshed, tackleEase(play, ctx.fallers, ctx.deadFor), ...out];
    const item = (p, uni) => {
      const run = out.find((e) => e.id === p.id) || null;
      const on = ctx.replay || tail ? run : after.get(p.id) || run;
      const led = before.get(p.id);
      if (!builds.has(p)) builds.set(p, buildOf(p, uni));
      const it = { p, uni, cold: false, build: builds.get(p), pose: motion.pose(p, ctx, now, on, led), x: aheadX(p, pLead), y: aheadY(p, pLead), v: on ? [on.vx, on.vy] : null };
      if (on && on !== run) { it.x += on.dx; it.y += on.dy; }
      if (led) { it.x += led.dx; it.y += led.dy; }
      for (const e of moved) if (e && p.id === e.id && !(e !== on && out.includes(e))) { it.x += e.dx; it.y += e.dy; }
      if (p.id === frame.eyes) { it.headless = it.fixed = true; it.hideBody = it.pose.kind === "down" || (play.phase === "dead" && !ctx.replay); }
      return it;
    };
    const list = [], ghostList = [];
    for (const p of s.offense) if (!hide || !hide.has(p.id)) list.push(item(p, theme.offense));
    for (const p of s.defense) {
      if (hide && hide.has(p.id)) continue;
      if (vis && seen(vis.v, p.x, p.y) < 0.2) {
        const m = vis.mem.get(p.id), f = m ? memoryFade(vis.v, m, vis.now) : 0;
        if (f > 0.02) { const g = { ...p, x: m.x, y: m.y, facing: m.facing, vx: 0, vy: 0 }; ghostList.push({ p: g, uni: GHOST, alpha: f * 0.42, pose: motion.pose(g, ctx, now) }); }
        continue;
      }
      list.push(item(p, theme.defense));
    }
    if (!loose) {
      separatePresnapDefense(list, scale, s.los, { offsets, dt, cut: cut || ctx.huddle, active: presnap && !ctx.huddle });
      apart.update(list, scale, dt, cut, !presnap, playDt);
    } else offsets.clear();
    wasLoose = loose;
    lying.length = 0;
    for (const it of list) {
      const J = (it.J = captured.joints(it, ctx, now, scale));
      if (J.release) after.place(it.p.id, J.release[0], J.release[1]);
      if (captured.down(it.p.id) || it.pose.kind === "down") lying.push(J.head[0], J.head[1], J.pelvis[0], J.pelvis[1], (J.legs[0].ankle[0] + J.legs[1].ankle[0]) / 2, (J.legs[0].ankle[1] + J.legs[1].ankle[1]) / 2);
    }
    captured.placeHands(list, ctx, now);
    const perYard = pxH / (2 * Math.tan((camera.fov * Math.PI) / 360));
    camera.getWorldDirection(fwd);
    for (const it of list) {
      const dx = it.x - camera.position.x, dy = it.y - camera.position.y, dz = 1 - camera.position.z, d = Math.max(0.5, Math.hypot(dx, dy, dz));
      it.tall = it.hideBody || (it.p.id !== frame.eyes && (dx * fwd.x + dy * fwd.y + dz * fwd.z) / d <= 0.22) ? 0 : (2 * scale * perYard) / d;
    }
    const bar = frame.nearPx || 140;
    [...list].sort((a, b) => b.tall - a.tall).forEach((it, i) => (it.near = i < maxNear && it.tall > bar * (wasNear.has(it.p.id) ? 0.85 : 1)));
    wasNear.clear();
    for (const it of list) if (it.near) wasNear.add(it.p.id);
    const running = play.phase === "live" || play.phase === "air" || play.phase === "yac";
    // (The man the camera sits in keeps the stand-in body, which is made for that view.)
    const old = chars ? list.filter((it) => it.headless) : list;
    const wasOld = hadOld; hadOld = old.length > 0;
    const draw = () => (!chars || old.length || wasOld ? skinned.update(old, scale, running && !frame.cut && !frame.nearPx ? 1 : Infinity) : new Map());
    let info = draw();
    const me = frame.eyes !== undefined ? info.get(frame.eyes) : null;
    if (eyeGuard.clear(list, me ? frame.eyes : undefined, now, me ? me.eye : null, ctx.snap)) info = draw();
    const holder = ballHolder(play);
    if (chars) {
      const own = me && info.get(frame.eyes);
      info = new Map(chars.update(list.filter((it) => !it.headless), scale, { state: play, dt: playDt, cut, lead: pLead, holder, deadFor: loose ? ctx.deadFor : 0, releaseIn: frame.releaseIn }));
      if (own) info.set(frame.eyes, own);
    }
    ghosts.update(ghostList, scale);
    const hi = holder && info.get(holder.id);
    const held = hi && eased && holder.id === eased.id ? [hi.ball[0] - eased.dx, hi.ball[1] - eased.dy, hi.ball[2]] : hi ? hi.ball : null;
    if (play.phase === "presnap") snapFrom = centerSpot(play, info.get("o_C"), ctx.huddle);
    else if (frame.cut || ctx.replay || !snapFrom) snapFrom = { x: play.ballX, y: play.los - 0.055, z: 0.15, spotted: false };
    const passer = play.ball.state === "air" && play.throwInfo ? info.get(play.qb.id) : null;
    const ballAt = ball.update(play, held, frame.ballScale || scale, camera, holder ? holder.facing : undefined, lead, ctx.replay ? 0 : ctx.deadFor, passer ? passer.ball : null, { from: snapFrom, huddle: ctx.huddle, qbHeld: holder === play.qb, inEyes: frame.eyes !== undefined && !!holder && frame.eyes === holder.id, replay: ctx.replay });
    return { info, ballAt, list, deadFor: ctx.deadFor };
  }
  return { group, update, setNear: (n) => (maxNear = n), near: () => (chars || skinned).drawn.near };
}
