// The glTF players from the characters workstream. It takes the same list
// the stand-in bodies take (players.js decides where each man is and what
// he is doing) and plays the clips that come with the models. Falls, which
// have no clip yet, are copied from the stand-ins' joints.
import { THREE, LIVE_SHADOW, dice } from "./shared.js";
import { readGlb } from "./gltf.js";
import { dressOf } from "../../js/gameday/looks.js";

const BUILDS = { quarterback: 1.01, receiver: 0.98, lineman: 1.05 };
export async function loadCharacters() {
  const file = (n) => readGlb(new URL(`./assets/characters/${n}.glb`, import.meta.url).href);
  const [anims, ...models] = await Promise.all(["animations", ...Object.keys(BUILDS)].map(file));
  return { clips: anims.clips, models: Object.fromEntries(Object.keys(BUILDS).map((k, i) => [k, models[i]])) };
}
const buildFor = (p) => (p.pos === "QB" ? "quarterback" : p.pos === "OL" || p.pos === "DL" || p.pos === "EDGE" ? "lineman" : "receiver");

const V = () => new THREE.Vector3(), Q = () => new THREE.Quaternion();
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const ease = (v) => { v = clamp(v, 0, 1); return v * v * (3 - 2 * v); };
const UPPER = /spine_0[23]|neck|head|clavicle|arm|hand|fingers|pad|socket/;
// His number, projected onto chest and back in the rest pose.
const NUMBER = `if (vSurf.y > 0.5) {
        float back = step(vRestN.z, 0.0);
        vec2 q = vec2(mix(vRest.x, -vRest.x, back) / 0.30 + 0.5, (vRest.y - mix(1.47, 1.50, back)) / 0.30 + 0.5);
        if (abs(vRestN.z) > 0.3 && min(q.x, q.y) > 0.0 && max(q.x, q.y) < 1.0) {
          vec4 n = texture2D(tNum, uCell.xy + q * uCell.zw);`;

// Merges primitives into one geometry.
function merge(parts, extra) {
  const n = parts.reduce((a, p) => a + p.pos.length / 3, 0);
  const P = new Float32Array(n * 3), N = new Float32Array(n * 3), I = new Uint16Array(n * 4), W = new Float32Array(n * 4);
  const near = [], mid = [], far = [];
  const g = new THREE.BufferGeometry();
  const more = extra(n);
  let o = 0;
  for (const p of parts) {
    const c = p.pos.length / 3;
    P.set(p.pos, o * 3); N.set(p.nor, o * 3); I.set(p.joints, o * 4); W.set(p.weights, o * 4);
    for (const i of p.index) near.push(o + i);
    for (const i of p.mid || p.index) mid.push(o + i);
    for (const i of p.far || p.index) far.push(o + i);
    for (let k = 0; k < c; k++) more.fill(p, k, o + k);
    o += c;
  }
  g.setAttribute("position", new THREE.BufferAttribute(P, 3));
  g.setAttribute("normal", new THREE.BufferAttribute(N, 3));
  g.setAttribute("skinIndex", new THREE.BufferAttribute(I, 4));
  g.setAttribute("skinWeight", new THREE.BufferAttribute(W, 4));
  more.done(g);
  const level = (idx) => { const lo = new THREE.BufferGeometry(); for (const k in g.attributes) lo.setAttribute(k, g.attributes[k]); lo.setIndex(idx); return lo; };
  g.setIndex(near);
  return [g, level(mid), level(far)];
}

function colorsFor(u, team) {
  return {
    jersey: u.jersey, trim: u.number || u.trim, trim2: u.outline || u.trim, pants: u.pants, pants_trim: Math.abs(lum(u.pants) - lum(u.jersey)) < 0.1 ? team.primary : u.jersey,
    pants_trim2: u.trim, belt: "#1b1c20", socks: u.socks, socks_low: u.socks, sleeves: u.socks, gloves: "#1b1c20", cleats: "#202226",
    helmet: u.helmet, helmet_stripe: u.stripe, helmet_stripe2: u.trim && u.trim !== u.stripe ? u.trim : u.stripe, facemask: u.mask,
  };
}
const lum = (h) => { const c = new THREE.Color(h); return c.r * 0.3 + c.g * 0.59 + c.b * 0.11; };

// Mean linear color of an image, to retint skin.
function meanOf(img) {
  const cv = document.createElement("canvas"); cv.width = cv.height = 32;
  const g = cv.getContext("2d", { willReadFrequently: true });
  g.drawImage(img, 0, 0, 32, 32);
  const d = g.getImageData(0, 0, 32, 32).data, c = new THREE.Color(), out = new THREE.Color(0, 0, 0);
  for (let i = 0; i < d.length; i += 4) { c.setRGB(d[i] / 255, d[i + 1] / 255, d[i + 2] / 255, THREE.SRGBColorSpace); out.r += c.r / 1024; out.g += c.g / 1024; out.b += c.b / 1024; }
  return out;
}

export function createCharacters({ light, theme, data, numbers }) {
  const group = new THREE.Group();
  const rig = data.models.receiver.bones, NB = rig.length;
  const id = Object.fromEntries(rig.map((b, i) => [b.name, i]));
  const rest = rig.map((b) => new THREE.Vector3(...b.at));
  const inv = rig.map((_, i) => new THREE.Matrix4().fromArray(data.models.receiver.inverse, i * 16));

  // ---- Clips
  const clips = {};
  for (const c of Object.values(data.clips)) {
    const rot = [], mov = [];
    for (const t of c.tracks) { if (id[t.bone] === undefined) continue; (t.path === "rotation" ? rot : mov)[id[t.bone]] = t; }
    if (c.root_motion && mov[id.pelvis]) {
      // Held over the simulation's spot.
      const t = mov[id.pelvis];
      for (let i = 0; i < t.values.length; i += 3) { t.values[i] *= 0.3; t.values[i + 2] *= 0.3; }
    }
    clips[c.name] = { ...c, rot, mov };
  }
  const q2 = Q(), tm = V();
  const key = (t, time) => { const T = t.times, n = T.length; let lo = 0, hi = n - 1; while (hi - lo > 1) { const m = (lo + hi) >> 1; if (T[m] <= time) lo = m; else hi = m; } return lo; };
  const sample = (c, time, out, pos, w = 1, upper = false) => {
    time = c.loop ? ((time % c.duration) + c.duration) % c.duration : clamp(time, 0, c.duration);
    for (let i = 0; i < NB; i++) {
      if (upper && !upper[i]) continue;
      const r = c.rot[i];
      if (r) {
        const k = key(r, time), k1 = Math.min(k + 1, r.times.length - 1), f = k1 > k ? clamp((time - r.times[k]) / (r.times[k1] - r.times[k]), 0, 1) : 0;
        q2.fromArray(r.values, k * 4); if (f > 0) q2.slerp(q3.fromArray(r.values, k1 * 4), f);
      } else q2.identity();
      if (w >= 1) out[i].copy(q2); else out[i].slerp(q2, w);
      const m = c.mov[i];
      if (!pos[i] || (upper && !m)) continue;
      if (m) {
        const k = key(m, time), k1 = Math.min(k + 1, m.times.length - 1), f = k1 > k ? clamp((time - m.times[k]) / (m.times[k1] - m.times[k]), 0, 1) : 0;
        tm.fromArray(m.values, k * 3).lerp(v1.fromArray(m.values, k1 * 3), f);
      } else tm.copy(rest[i]);
      pos[i].lerp(tm, w);
    }
  };
  const q3 = Q(), v1 = V(), v2 = V(), v3 = V();
  const upper = rig.map((b) => UPPER.test(b.name));

  // ---- Materials and bodies
  const tNum = { value: numbers.material.map };
  const BODY = new Set(["skin", "eyes", "brows"]);
  const NO_CAST = /^(eyes|brows|metal|hardware|facemask|tape)$/;
  const isBody = (p) => BODY.has(p.material.name) && !!p.material.map;
  // glTF keeps v downward, so the green channel's slope turns over.
  const finished = (m, more) => ({
    map: m.map || null, roughnessMap: m.orm || null, normalMap: m.normal || null, normalScale: new THREE.Vector2(m.bump ?? 1, -(m.bump ?? 1)),
    aoMap: m.ao || null, metalnessMap: m.orm ? m.orm : null, roughness: 1, ...more,
  });
  // All of a man's gear in one draw: the slot's color per vertex over the
  // build's shared atlas. vSurf: x roughness (or 1 where coated), y where
  // the number goes, z where his own gloves are.
  const gearFor = (m, cell, glove) => {
    const pbr = !!m.orm;
    return pbr
      ? light.std(finished(m, { vertexColors: true, metalness: 1 }), {
          player: true, tag: "gear-pbr", uniforms: { tNum, uCell: { value: cell }, uGlove: { value: glove } },
          vPars: "attribute vec3 aSurf; varying vec3 vSurf; varying vec3 vRest; varying vec3 vRestN;",
          vMain: "vSurf = aSurf; vRest = position; vRestN = normal;",
          fPars: "uniform sampler2D tNum; uniform vec4 uCell; uniform vec3 uGlove; varying vec3 vSurf; varying vec3 vRest; varying vec3 vRestN;",
          color: `float gShade = texture2D(map, vMapUv).g;
      diffuseColor.rgb = mix(diffuseColor.rgb, uGlove * gShade, vSurf.z);
      ${NUMBER} diffuseColor.rgb = mix(diffuseColor.rgb, n.rgb * gShade, n.a); } }
      diffuseColor.rgb *= 0.92;`,
          surface: "roughnessFactor = mix(roughnessFactor, min(roughnessFactor, 0.2), vSurf.x);",
          light: "reflectedLight.directDiffuse *= mix(1.0, texture2D(roughnessMap, vRoughnessMapUv).r, 0.4); reflectedLight.indirectSpecular *= 1.0 + 0.8 * vSurf.x;",
        })
      : light.std({ vertexColors: true }, {
          player: true, tag: "gear", uniforms: { tNum, uCell: { value: cell }, uGlove: { value: glove } },
          vPars: "attribute vec3 aSurf; varying vec3 vSurf; varying vec3 vRest; varying vec3 vRestN;",
          vMain: "vSurf = aSurf; vRest = position; vRestN = normal;",
          fPars: "uniform sampler2D tNum; uniform vec4 uCell; uniform vec3 uGlove; varying vec3 vSurf; varying vec3 vRest; varying vec3 vRestN;",
          color: `diffuseColor.rgb = mix(diffuseColor.rgb, uGlove, vSurf.z);
      ${NUMBER} diffuseColor.rgb = mix(diffuseColor.rgb, n.rgb, n.a); } }
      diffuseColor.rgb *= 0.88;`,
          surface: "roughnessFactor = vSurf.x;",
          light: "if (vSurf.x < 0.32) reflectedLight.indirectSpecular *= 1.5;",
        });
  };
  // Each man wears the skin image nearest his own tone, tinted to it.
  const tones = Object.values(data.models).map((md) => md.prims.find((p) => p.material.name === "skin" && p.material.map)).filter(Boolean)
    .map((p) => { const mean = meanOf(p.material.map.image); return { m: p.material, mean, l: mean.r * 0.3 + mean.g * 0.59 + mean.b * 0.11 }; });
  const skinFor = (tone) => {
    const want = tone.clone().multiplyScalar(1.5), l = Math.max(1e-3, want.r * 0.3 + want.g * 0.59 + want.b * 0.11);
    const src = tones.reduce((a, b) => (Math.abs(Math.log(b.l / l)) < Math.abs(Math.log(a.l / l)) ? b : a));
    const r = (c) => clamp(want[c] / Math.max(1e-3, src.mean[c]), 0.3, 2.2);
    return light.std({ map: src.m.map, roughnessMap: src.m.orm || null, normalMap: src.m.normal || null, normalScale: new THREE.Vector2(1, -1), roughness: src.m.rough, color: new THREE.Color(r("r"), r("g"), r("b")) }, { tag: "skin", player: true });
  };
  const textured = new Map();
  const texMat = (m) => {
    if (!textured.has(m)) textured.set(m, light.std({ map: m.map, roughness: m.rough, alphaTest: m.blend ? 0.35 : 0, alphaToCoverage: m.blend }, { tag: "eyes" }));
    return textured.get(m);
  };
  const shadowMat = new THREE.MeshBasicMaterial();
  const shadowOnly = (geo, sk) => { const s = new THREE.SkinnedMesh(geo, shadowMat); s.layers.set(LIVE_SHADOW); dressMesh(s, sk); s.castShadow = true; s.receiveShadow = false; return s; };
  const bound = new THREE.Sphere(new THREE.Vector3(0, 1, 0), 2.2);
  const dressMesh = (m, sk) => { m.bind(sk, new THREE.Matrix4()); m.boundingSphere = bound; m.receiveShadow = true; };
  const withUv = (n) => { const uv = new Float32Array(n * 2); return { fill: (q, k, o) => { if (q.uv) { uv[o * 2] = q.uv[k * 2]; uv[o * 2 + 1] = q.uv[k * 2 + 1]; } }, done: (g) => g.setAttribute("uv", new THREE.BufferAttribute(uv, 2)) }; };

  const skins = {}, casters = {}, kits = new Map();
  for (const [name, model] of Object.entries(data.models)) {
    skins[name] = model.prims.filter(isBody).map((p) => ({ mat: p.material, geos: merge([p], withUv) }));
    casters[name] = merge(model.prims.filter((p) => !NO_CAST.test(p.material.name)), () => ({ fill() {}, done() {} }))[2];
  }
  const kit = (name, side) => {
    const k = name + side;
    if (kits.has(k)) return kits.get(k);
    const O = side === "O", col = colorsFor(O ? theme.offense : theme.defense, O !== !!theme.road ? theme.home : theme.away);
    const parts = data.models[name].prims.filter((p) => !isBody(p));
    const g = merge(parts, (n) => {
      const C = new Float32Array(n * 3), S = new Float32Array(n * 3), c = new THREE.Color(), uv = withUv(n);
      return {
        fill: (p, i, o) => {
          const m = p.material;
          if (i === 0) { if (col[m.name]) c.set(col[m.name]); else c.setRGB(m.color[0], m.color[1], m.color[2]); }
          c.toArray(C, o * 3);
          uv.fill(p, i, o);
          S[o * 3] = m.orm ? m.coat : m.rough; S[o * 3 + 1] = m.name === "jersey" ? 1 : 0; S[o * 3 + 2] = m.name === "gloves" ? 1 : 0;
        },
        done: (g) => { uv.done(g); g.setAttribute("color", new THREE.BufferAttribute(C, 3)); g.setAttribute("aSurf", new THREE.BufferAttribute(S, 3)); },
      };
    });
    g.mat = parts[0].material;
    kits.set(k, g);
    return g;
  };

  // ---- One man
  const men = new Map();
  const rnd = dice(7);
  function make(it) {
    const p = it.p, name = buildFor(p), d = dressOf(p, it.uni), g = kit(name, p.side);
    const root = new THREE.Group(), tilt = new THREE.Group();
    tilt.rotation.x = Math.PI / 2;
    root.add(tilt);
    const bones = rig.map((b, i) => { const o = new THREE.Bone(); o.name = b.name; o.position.copy(rest[i]); return o; });
    rig.forEach((b, i) => (b.parent < 0 ? tilt : bones[b.parent]).add(bones[i]));
    const sk = new THREE.Skeleton(bones, inv);
    const tone = new THREE.Color(d.skin);
    const me = {
      name, root, bones, phase: rnd(), t: rnd() * 3, face: null, clip: null, blend: 1, dur: 0.2,
      cur: rig.map(Q), from: rig.map(Q), curP: rig.map((_, i) => (i === id.pelvis || i === id.socket_ball ? V().copy(rest[i]) : null)), fromP: rig.map((_, i) => V().copy(rest[i])),
      splay: (data.models[name].extras || {}).splay || 0, open: 1,
      lods: [[], [], []], thrown: -1, speed: 0,
    };
    const add = (geos, mat) => geos.forEach((geo, l) => {
      if (!geo.index.count) return;
      const m = new THREE.SkinnedMesh(geo, mat);
      dressMesh(m, sk);
      tilt.add(m); me.lods[l].push(m);
    });
    const gear = gearFor(g.mat, new THREE.Vector4(...numbers.cell(p.side, p.num || 0)), new THREE.Color(d.gloveR || d.skin));
    add(g, gear);
    for (const s of skins[name]) add(s.geos, s.mat.name === "skin" ? skinFor(tone) : texMat(s.mat));
    tilt.add(shadowOnly(casters[name], sk));
    group.add(root);
    men.set(p.id, me);
    return me;
  }

  function choose(it, me, s, holding) {
    const p = it.p, kind = it.pose.kind, sp = me.speed, qbHold = holding && s.phase === "live" && !s.qbRunner;
    const fwd = (s2) => (s2 > 7.3 ? "sprint" : s2 > 4.6 ? "run" : s2 > 2.1 ? "jog" : "walk");
    const suffix = holding ? (qbHold ? "_hold" : "_carry") : "";
    const pick = (n) => (!holding ? n : clips[n + suffix] ? n + suffix : /walk|run|sprint/.test(n) ? `jog${suffix}` : clips[n + "_carry"] ? n + "_carry" : n);
    if (kind === "down") return "joints";
    if (s.phase === "presnap" && sp < 0.6) {
      if (p.pos === "QB") return "qb_set";
      if (kind === "three" || me.name === "lineman") return "stance_lineman";
      return kind === "wr" || p.pos === "WR" ? "stance_receiver" : "ready";
    }
    if (p === s.qb && me.thrown >= 0 && me.thrown < clips.throw.duration - 0.15) return "throw";
    const rel = wrap(me.dir - me.face), back = Math.abs(rel) > 2.2, side = Math.abs(rel) > 1.05;
    if ((kind === "block" || it.pose.engaged) && !holding && sp < 4.5) {
      if (!it.pose.engaged && back && clips.kick_slide && sp > 0.7) return "kick_slide";
      return fight(it, me.toward ? pushes.get(pairKey(p, me.toward.p)) || 0 : 0);
    }
    if (sp < 0.7) {
      if (s.phase === "dead") return holding && clips.idle_carry ? "idle_carry" : "idle";
      if (holding) return "qb_set";
      return kind === "rush" || kind === "block" || p.pos === "OL" ? fight(it, 0) : "ready";
    }
    if (back) return p.pos === "OL" && sp < 2.6 ? "kick_slide" : pick("backpedal");
    if (side) return pick(rel > 0 ? "strafe_left" : "strafe_right");
    if (me.name === "lineman" && s.phase === "live" && clips.line_charge && sp < 4 && (kind === "rush" || p.pos === "OL")) return "line_charge";
    if (p.pos === "OL" && s.phase === "live") return "block";
    return pick(fwd(sp));
  }

  // Two men in a block play halves of one paired clip on one clock.
  // `mode` is 1 while the blocker gains ground, -1 while he gives it.
  function fight(it, mode) {
    const D = it.p.side === "D" && clips.rush;
    const n = D ? ["rush_drive", "rush", "rush_give"][mode + 1] : ["block_give", "block", "block_drive"][mode + 1];
    return clips[n] ? n : "block";
  }

  // ---- Copying the stand-ins' joints
  const M = new THREE.Matrix4(), bx = V(), by = V(), bz = V(), wq = rig.map(Q), wp = rig.map(V), rootInv = new THREE.Matrix4(), rootQ = Q();
  const toLocal = (a, out = V()) => out.set(a[0], a[1], a[2]).applyMatrix4(rootInv);
  const basis = (out, left, up) => { bx.copy(left).normalize(); bz.crossVectors(bx, up).normalize(); by.crossVectors(bz, bx); return out.setFromRotationMatrix(M.makeBasis(bx, by, bz)); };
  const restDir = (child) => rest[id[child]].clone().normalize();
  const limbs = ["l", "r"].map((s, i) => ({ i, s, up: restDir(`lowerarm_${s}`), low: restDir(`hand_${s}`), th: restDir(`calf_${s}`), sh: restDir(`foot_${s}`), ft: restDir(`ball_${s}`) }));
  const hipW = Q(), chestW = Q(), headW = Q(), jq = rig.map(Q), jp = V();
  function copyJoints(me, J) {
    rootInv.copy(me.root.children[0].matrixWorld).invert();
    rootQ.setFromRotationMatrix(rootInv);
    const L = (a) => toLocal(a);
    const pel = L(J.pelvis), spine = L(J.neck).sub(pel).normalize();
    const dirOf = (a) => V().set(a[0], a[1], a[2]).applyQuaternion(rootQ);
    basis(hipW, dirOf(J.hipRight).negate(), spine);
    basis(chestW, dirOf(J.right).negate(), spine);
    basis(headW, dirOf(J.headUp).cross(dirOf(J.headFwd)), dirOf(J.headUp));
    const want = new Map([[id.pelvis, hipW], [id.spine_01, Q().slerpQuaternions(hipW, chestW, 0.33)], [id.spine_02, Q().slerpQuaternions(hipW, chestW, 0.66)], [id.spine_03, chestW], [id.neck_01, Q().slerpQuaternions(chestW, headW, 0.5)], [id.head, headW]]);
    const aim = new Map();
    for (const l of limbs) {
      const A = J.arms[l.i], G = J.legs[l.i];
      aim.set(id[`upperarm_${l.s}`], [l.up, L(A.elbow).sub(L(A.sh)).normalize()]);
      aim.set(id[`lowerarm_${l.s}`], [l.low, L(A.hand).sub(L(A.elbow)).normalize()]);
      aim.set(id[`thigh_${l.s}`], [l.th, L(G.knee).sub(L(G.hip)).normalize()]);
      aim.set(id[`calf_${l.s}`], [l.sh, L(G.ankle).sub(L(G.knee)).normalize()]);
      aim.set(id[`foot_${l.s}`], [l.ft, L(G.toe).sub(L(G.ankle)).normalize()]);
    }
    for (let i = 0; i < NB; i++) {
      const par = rig[i].parent;
      if (par < 0) { wq[i].identity(); jq[i].identity(); continue; }
      if (want.has(i)) wq[i].copy(want.get(i));
      else if (aim.has(i)) { const [r, t] = aim.get(i); v2.copy(r).applyQuaternion(wq[par]); wq[i].setFromUnitVectors(v2, t).multiply(wq[par]); }
      else wq[i].copy(wq[par]);
      jq[i].copy(wq[par]).invert().multiply(wq[i]);
    }
    jp.copy(pel);
  }

  const info = new Map(), drawn = { near: 0 }, byId = new Map(), seeds = new Map(), pushes = new Map();
  const foeOf = (it, s) => (it.pose.engaged && it.pose.handTarget && s.phase !== "dead" ? byId.get(it.pose.handTarget.id) || null : null);
  const pairKey = (a, b) => (a.side === "D" ? b.id + ">" + a.id : a.id + ">" + b.id);
  const seedOf = (k) => { if (!seeds.has(k)) seeds.set(k, rnd() * 2.4); return seeds.get(k); };
  const FORWARD = new THREE.Vector3(0, 0, 1);
  const SPLAY = [["upperarm_l", 1], ["upperarm_r", -1], ["thigh_l", 0.45], ["foot_l", -0.45], ["thigh_r", -0.45], ["foot_r", 0.45]].filter(([b]) => id[b] !== undefined).map(([b, f]) => [id[b], f]);
  const world = (me, n, x = 0, y = 0, z = 0) => me.bones[id[n]].localToWorld(v3.set(x, y, z)).toArray();

  function update(list, scale, { state: s, dt, cut, lead, holder, deadFor, releaseIn }) {
    info.clear(); drawn.near = 0;
    byId.clear();
    for (const it of list) byId.set(it.p.id, it);
    for (const it of list) {
      const o = foeOf(it, s);
      if (!o || it.p.side !== "O") continue;
      const dx = o.x - it.x, dy = o.y - it.y, v = (((it.p.vx || 0) + (o.p.vx || 0)) * dx + ((it.p.vy || 0) + (o.p.vy || 0)) * dy) / (2 * (Math.hypot(dx, dy) || 1));
      const k = pairKey(it.p, o.p), was = cut ? 0 : pushes.get(k) || 0;
      pushes.set(k, was && v * was > 0.25 ? was : v > 0.55 ? 1 : v < -0.55 ? -1 : 0);
    }
    let full = 0;
    for (const me of men.values()) me.root.visible = false;
    for (const it of [...list].sort((a, b) => b.tall - a.tall)) {
      const p = it.p, me = men.get(p.id) || make(it);
      const fresh = cut || me.face === null;
      const [vx, vy] = it.v || (s.phase === "dead" ? [0, 0] : [p.vx || 0, p.vy || 0]);
      const raw = Math.hypot(vx, vy), k = BUILDS[me.name] * scale;
      me.speed = fresh ? raw : me.speed + (raw - me.speed) * (1 - Math.exp(-dt * 14));
      if (raw > 0.3) me.dir = Math.atan2(vy, vx); else if (me.dir === undefined) me.dir = p.facing;
      const holding = holder === p;
      // The throw, timed so that the release lands where the ball leaves.
      const rel = clips.throw.release ?? 0.46;
      me.thrown = -1;
      let goal = Number.isFinite(it.pose.face) ? it.pose.face : p.facing;
      if (p === s.qb) {
        const ti = s.throwInfo;
        if (ti && s.phase !== "live" && s.phase !== "presnap" && ti.type !== "flip") { me.thrown = rel + s.t + lead + deadFor - ti.t; if (me.thrown < 1.1 && me.aim !== undefined && ti.t === me.aimT) goal = me.aim; if (s.ball.target && s.ball.state === "air") { goal = me.aim = Math.atan2(s.ball.target.y - p.y, s.ball.target.x - p.x); me.aimT = ti.t; } }
        else if (s.phase === "live" && releaseIn && releaseIn.t < rel) { me.thrown = rel - releaseIn.t; goal = releaseIn.aim; }
        else if (s.phase === "live" && s.throwQueue && !releaseIn) { me.thrown = Math.min(0.36, 0.1 + (s.t - s.throwQueue.t0) * 1.5); const r = s.byId[s.throwQueue.id]; if (r) goal = Math.atan2(r.y - p.y, r.x - p.x); }
      }
      // A man running fast turns into his run.
      if (me.speed > 4.5 && !holding && !it.pose.engaged && it.pose.kind !== "block") goal = me.dir;
      const foe = (me.toward = clips.rush ? foeOf(it, s) : null);
      if (foe) goal = Math.atan2(foe.y - it.y, foe.x - it.x);
      if (fresh) me.face = goal; else me.face += clamp(wrap(goal - me.face) * (1 - Math.exp(-dt * 12)), -7 * dt, 7 * dt);
      me.root.position.set(it.x, it.y, 0);
      me.root.rotation.z = me.face + Math.PI / 2;
      me.root.scale.setScalar(k);
      me.root.visible = true;

      const name = choose(it, me, s, holding);
      if (name !== me.clip) {
        if (fresh || !me.clip) me.blend = 1;
        else {
          me.cur.forEach((q, i) => me.from[i].copy(q));
          me.curP.forEach((a, i) => a && me.fromP[i].copy(a));
          me.blend = 0; me.dur = name === "throw" ? 0.1 : me.thrown > 0 || me.clip === "throw" ? 0.35 : 0.22;
        }
        me.clip = name; me.t = rnd() * 2;
      }
      if (fresh) me.blend = 1;
      const c = clips[name];
      const out = me.cur;
      if (c) {
        let time;
        if (name === "throw") time = me.thrown;
        else if (c.pair) time = s.t + lead + deadFor + seedOf(p.side === "D" && foe ? foe.p.id : p.id);
        else if (c.speed > 0) { me.phase += (dt * clamp(me.speed / (c.speed * k), 0.55, 1.5)) / c.duration; time = (me.phase - (c.contact ? c.contact.l[0] : 0) + 10) % 1 * c.duration; }
        else { me.t += dt; time = me.t; }
        sample(c, time, out, me.curP);
        // Reaching for the ball with the upper body.
        const ti = s.throwInfo, cc = clips.catch;
        let at = -1;
        if (cc && s.ball.state === "air" && ti && ti.targetId === p.id) at = cc.catch - (s.ball.T - (s.t + lead - s.ball.releaseT));
        else if (cc && holding && s.catchFrom && s.catchFrom.id === p.id && s.phase === "yac") at = cc.catch + (s.t + lead - s.catchFrom.t);
        if (me.splay) {
          // Broader builds carry their limbs wider, except where hands are planted.
          const want = c.pair || c.fitted ? 0 : 1;
          me.open = fresh ? want : me.open + (want - me.open) * (1 - Math.exp(-8 * dt));
          for (const [b, f] of SPLAY) out[b].premultiply(q3.setFromAxisAngle(FORWARD, me.splay * me.open * f));
        }
        if (at > 0 && at < cc.catch + 0.25) sample(cc, Math.min(at, cc.catch + 0.05), out, me.curP, ease(at / 0.2) * (1 - ease((at - cc.catch) / 0.25)), upper);
      } else {
        me.root.updateMatrixWorld(true);
        copyJoints(me, it.J);
        jq.forEach((q, i) => out[i].copy(q));
        me.curP[id.pelvis].copy(jp);
      }
      if (me.blend < 1) {
        me.blend = Math.min(1, me.blend + dt / me.dur);
        const w = ease(me.blend);
        out.forEach((q, i) => { q.slerp(me.from[i], 1 - w); if (me.curP[i]) me.curP[i].lerp(me.fromP[i], 1 - w); });
      }
      me.bones.forEach((b, i) => { b.quaternion.copy(out[i]); if (me.curP[i]) b.position.copy(me.curP[i]); });
      // Full detail only for the few largest men in the picture.
      const near = !!it.near;
      if (near) drawn.near++;
      const lod = !near ? 2 : it.tall > 300 && full++ < 4 ? 0 : 1;
      me.lods.forEach((ms, l) => ms.forEach((m) => (m.visible = l === lod)));
      me.root.updateMatrixWorld(true);
      const head = world(me, "head", 0, 0.2, 0.02), eye = world(me, "head", 0, 0.05, 0.1);
      const st = v1.set(0, 0, 1).applyQuaternion(me.bones[id.head].getWorldQuaternion(q2));
      info.set(p.id, { head, eye, look: st.toArray(), chest: world(me, "spine_03", 0, 0.2, 0), hands: [world(me, "hand_r"), world(me, "hand_l")], ball: world(me, "socket_ball"), kind: it.pose.kind });
    }
    return info;
  }
  return { group, update, drawn };
}
