// Drop-in for qb/gfx/render/players.js: the same two functions, with every
// player, the one the camera sits in too, animated by this layer.
//
//   import { createPlayers, loadPlayers } from "../anim/players.js";
import { THREE } from "../render/shared.js";
import * as old from "../render/players.js";
import { numberColorsFor } from "../../js/gameday/looks.js";
import { paintNumber } from "../../js/gameday/field-paint.js";
import { loadModel } from "../../js/gameday/skinned.js";
import { loadClips } from "../../js/gameday/captured.js";
import { releaseLag, catchEased, isFlip } from "../../js/gameday/motion.js";
import { createBall, centerSpot, snapBall } from "../../js/gameday/ball.js";
import { createBodies } from "../../js/gameday/bodies.js";
import { loadLibrary } from "./locomotion/library.js";
import { loadModels, createSquad, adoptSculpted } from "./body.js";
import { createCore, describeBuilds } from "./core.js";
import { createSeating } from "./ball.js";

export { adoptSculpted };

const clamp01 = (x) => Math.max(0, Math.min(1, x));
const asset = (n) => new URL(`../../js/gameday/assets/${n}`, import.meta.url).href;

// opts.models: see loadModels(). opts.kit(ctx) or opts.kit: see createSquad().
const noContact = (err) => { console.warn("[anim] contact failed and is off:", err); return null; };
// Loaded apart so that players still load if the contact files do not.
const bundledContact = () => import("./bundled.js").then((m) => m.loadContact()).catch(noContact);

// opts.data: { models, low?, kit? } already loaded. opts.contact: left out
// or true for the bundled contact; false or null for none; or another
// system for the contact slot, or a function returning one. The rest goes
// to createCore().
export async function loadPlayers(standIn, opts = {}) {
  if (standIn) return old.loadPlayers(true);
  const bundled = opts.contact === undefined || opts.contact === true;
  const [model, clips, lib, data, pairs] = await Promise.all([loadModel(asset("player.bin")), loadClips(asset("mocap.bin")), loadLibrary(), opts.data || loadModels(opts.models), bundled ? bundledContact() : null]);
  return { model, clips, anim: { lib, data, builds: describeBuilds(data.models, lib), opts, pairs } };
}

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

export function createPlayers(args) {
  const { light, theme, loaded, aniso = 8 } = args, A = loaded.anim;
  if (!A) return old.createPlayers(args);
  const { kit, contact, ...opts } = A.opts;
  const numbers = plates(light, theme, aniso);
  const shelf = kit || A.data.kit;
  const squad = createSquad({ light, theme, data: A.data, numbers, kit: typeof shelf === "function" ? shelf({ light, theme, data: A.data, numbers }) : shelf });
  let slot = null;
  try { const c = contact === undefined || contact === true ? A.pairs : contact; slot = (typeof c === "function" ? c() : c) || null; } catch (err) { noContact(err); }
  const core = createCore({ ...opts, clips: loaded.clips, theme, builds: A.builds, contact: slot });
  const ball = createBall((p) => light.std({ ...p, emissiveIntensity: 0.3, roughness: 0.55 }, { player: true, tag: "ball" }));
  const shell = ball.group.getObjectByName("football"), seat = createSeating();
  const gm = new THREE.MeshLambertMaterial({ transparent: true, opacity: 0.3, side: THREE.DoubleSide, emissive: "#556070" });
  const ghosts = createBodies({ capacity: 11, ghost: true, shadows: false, materials: { body: new THREE.MeshLambertMaterial({ vertexColors: true, transparent: true, depthWrite: true }), helmet: gm, skin: gm, shoe: gm } });
  ghosts.group.traverse((o) => o.isInstancedMesh && o.setColorAt(0, new THREE.Color("#fff")));
  const group = new THREE.Group();
  group.add(squad.group, ball.group, ghosts.group);
  const fwd = new THREE.Vector3(), X = new THREE.Vector3(), Y = new THREE.Vector3(), Z = new THREE.Vector3(), M = new THREE.Matrix4();
  let snapFrom = null, maxNear = 10, last = null, ms = 0;
  const wasNear = new Set();
  const lens = { x: 0, y: 0, z: 0, fwd: [0, 1, 0], fov: 60, aspect: 1 };

  function detail(list, frame, camera, pxH, scale) {
    const perYard = pxH / (2 * Math.tan((camera.fov * Math.PI) / 360));
    camera.getWorldDirection(fwd);
    for (const it of list) {
      const dx = it.x - camera.position.x, dy = it.y - camera.position.y, dz = 1 - camera.position.z, d = Math.max(0.5, Math.hypot(dx, dy, dz));
      it.tall = it.hideBody || (it.p.id !== frame.eyes && (dx * fwd.x + dy * fwd.y + dz * fwd.z) / d <= 0.22) ? 0 : (2 * scale * perYard) / d;
      if (it.p.id === frame.eyes) it.tall = 1e6;
    }
    const bar = frame.nearPx || 140;
    [...list].sort((a, b) => b.tall - a.tall).forEach((it, i) => (it.near = i < maxNear && it.tall > bar * (wasNear.has(it.p.id) ? 0.85 : 1)));
    wasNear.clear();
    for (const it of list) if (it.near) wasNear.add(it.p.id);
  }

  function drawBall(f, d, camera, scale) {
    const { play, ctx, info, holder, lead } = d, b = play.ball;
    const hi = holder && info.get(holder.id), id = holder ? holder.id : null;
    // (ball.js undoes the catch ease the callers take off.)
    const e = hi && b.state === "carried" ? catchEased(play) : null;
    const at = hi && e && e.id === play.carrier ? [hi.ball[0] - e.dx, hi.ball[1] - e.dy, hi.ball[2]] : hi ? hi.ball : null;
    if (play.phase === "presnap") snapFrom = centerSpot(play, info.get("o_C"), ctx.huddle);
    else if (d.cut || ctx.replay || !snapFrom) snapFrom = { x: play.ballX, y: play.los - 0.055, z: 0.15, spotted: false };
    const passer = b.state === "air" && play.throwInfo ? info.get(play.qb.id) : null;
    const inEyes = f.eyes !== undefined && id === f.eyes;
    // Shrunk through the game's own ball, so it grows back out of the hand.
    let ballK = f.ballScale || scale;
    if (inEyes && core.eyesBall !== 1 && (b.state === "held" || b.state === "carried") && play.phase !== "presnap") {
      const sn = snapBall(play, snapFrom, at, lead, { huddle: ctx.huddle, qbHeld: holder === play.qb });
      const u = sn ? clamp01((sn.k - 0.6) / 0.4) : 1;
      ballK *= 1 + (core.eyesBall - 1) * u * u * (3 - 2 * u);
    }
    const r = ball.update(play, at, ballK, camera, holder ? holder.facing : undefined, lead, ctx.replay ? 0 : ctx.deadFor, passer ? passer.ball : null, { from: snapFrom, huddle: ctx.huddle, qbHeld: holder === play.qb, inEyes, replay: ctx.replay });
    if (!r) { seat.step({ game: null, dt: 0 }); return r; }
    const game = { at: shell.position.toArray(), pose: { nose: Y.set(0, 1, 0).applyQuaternion(shell.quaternion).toArray(), lace: X.set(1, 0, 0).applyQuaternion(shell.quaternion).toArray() }, size: shell.scale.x };
    let key = `${b.state}:${r.flying ? "fly" : ""}`, held = null, wind = 0, caught = false;
    if (!r.flying && b.state !== "air" && hi && hi.ballPose) {
      const m = core.men.get(id);
      if (m && m.intent.ball.held) { key = `hold:${id}`; held = { at: hi.ball, pose: hi.ballPose }; caught = b.state === "carried"; }
    } else if (r.flying && passer && passer.ballPose && !isFlip(play)) {
      const lag = releaseLag(b), since = play.t - b.releaseT + lead;
      if (lag > 0 && since < lag) { key = "wind"; wind = since / lag; held = { at: passer.ball, pose: passer.ballPose }; }
    }
    const out = seat.step({ key, game, held, wind, caught, dt: d.dt, cut: d.cut, eyes: inEyes });
    if (!out) return r;
    shell.position.fromArray(out.at);
    X.fromArray(out.pose.lace); Y.fromArray(out.pose.nose); Z.crossVectors(X, Y);
    shell.quaternion.setFromRotationMatrix(M.makeBasis(X, Y, Z));
    return { ...r, x: out.at[0], y: out.at[1], z: out.at[2] };
  }

  return {
    group, core, squad,
    get frame() { return last; },
    get ms() { return ms; },
    update(frame, camera, pxH) {
      const t0 = performance.now(), scale = frame.scale || 1;
      camera.getWorldDirection(fwd);
      lens.x = camera.position.x; lens.y = camera.position.y; lens.z = camera.position.z;
      fwd.toArray(lens.fwd); lens.fov = camera.fov; lens.aspect = camera.aspect;
      core.look(lens);
      const d = (last = core.update(frame));
      detail(d.list, frame, camera, pxH, scale);
      squad.update(d.men);
      ghosts.update(d.ghostList, scale);
      const ballAt = drawBall(frame, d, camera, scale);
      ms = performance.now() - t0;
      return { info: d.info, ballAt, list: d.list, deadFor: d.ctx.deadFor };
    },
    setNear: (n) => (maxNear = n),
    near: () => squad.drawn.near,
  };
}
