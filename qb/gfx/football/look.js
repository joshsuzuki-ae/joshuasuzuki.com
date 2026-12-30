// The football as the new renderer draws it: broken-in pebbled leather on
// four panels, raised laces, smooth spin blur, help for following it far
// off, and a smear in its own color behind it. Motion belongs to the caller.
import { clamp, cross, smooth, sub, dot, length } from "./flight.js";
import { ballTextures, stepTextures, dropTextures, texturesMade, GRAIN, HIDE } from "./look-tex.js";
import { ballShape, dropShape } from "./look-mesh.js";
import { V_PARS, V_MAIN, F_PARS, COLOR, SURFACE, NORMAL, LIGHT, HIDE_COLOR, HIDE_FAR, LACE_COLOR } from "./look-glsl.js";
import { createSmear, shareOfView } from "./look-trail.js";

const LENGTH = 0.31;
const CALM = { wet: 0, snow: 0, overcast: 0, night: 0, ball: 1, banks: [], uniforms: {}, glsl: "", stdLight: () => "" };

const num = (v, d = 0) => (Number.isFinite(v) ? v : d);
const rgb = (u, d) => {
  const v = u && u.value;
  if (!v) return d.slice();
  return Array.isArray(v) || ArrayBuffer.isView(v) ? [v[0], v[1], v[2]] : [num(v.x, d[0]), num(v.y, d[1]), num(v.z, d[2])];
};

// The newer lighting's rig, where it shades materials itself.
const rigOf = (light) => (light.version >= 2 && light.rig && light.rig.apply !== false ? light.rig : null);
const role = (s) => num(s && typeof s === "object" ? s.ball : s, 1);

// The light around the ball, as radiance off a white matte face.
function lightAround(light, wx) {
  const U = light.U || {};
  const rig = rigOf(light);
  const kk = rig ? role(rig.key) : 1, ka = rig ? role(rig.ambient) : 1;
  const key = rgb(U.uSunCol, [6.5, 5.6, 4.6]).map((v) => (v / Math.PI) * kk);
  const amb = rgb(U.uSkyAvg, [0.32, 0.38, 0.55]).map((v) => v * ka);
  const banks = rig && Array.isArray(rig.banks) ? rig.banks : (wx.banks || []).filter((b) => !b.key);
  const k = rig ? role(rig.floods) : num(wx.onPlayers, 1);
  for (const b of banks) if (b && b.color) for (let i = 0; i < 3; i++) amb[i] += (num(b.color[i]) / Math.PI) * 0.3 * k;
  const level = amb.map((v, i) => v + key[i] * 0.4);
  // What white marks and the rim take far off: this light, held up toward
  // a clear day's in dim looks once exposure is counted.
  const exposure = clamp(num(light.look && light.look.exposure, 0.74), 0.3, 2);
  const seen = ((level[0] + level[1] + level[2]) / 3) * exposure;
  const hold = clamp(Math.pow(0.8 / Math.max(seen, 1e-3), 0.7), 1, 1.6);
  return { key, amb, level, glow: level.map((v) => v * hold), exposure };
}

function texture(THREE, data, w, h, wrapT, aniso) {
  const t = new THREE.DataTexture(data, w, h, THREE.RGBAFormat, THREE.UnsignedByteType);
  t.wrapS = THREE.RepeatWrapping;
  t.wrapT = wrapT ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = aniso;
  t.needsUpdate = true;
  return t;
}

function geometry(THREE, s) {
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(s.position, 3));
  g.setAttribute("normal", new THREE.BufferAttribute(s.normal, 3));
  g.setAttribute("aSkin", new THREE.BufferAttribute(s.aSkin, 4));
  g.setAttribute("aFold", new THREE.BufferAttribute(s.aFold, 3));
  g.setAttribute("aCord", new THREE.BufferAttribute(s.aCord, 2));
  g.setIndex(new THREE.BufferAttribute(s.index, 1));
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 0.52);
  g.boundingBox = new THREE.Box3(new THREE.Vector3(-0.33, -0.5, -0.33), new THREE.Vector3(0.33, 0.5, 0.33));
  return g;
}

// Gives the page a turn. A message port is not held back as nested timers are.
const later = () => new Promise((r) => {
  if (typeof MessageChannel === "undefined" || typeof document === "undefined") { setTimeout(r, 0); return; }
  const c = new MessageChannel();
  c.port1.onmessage = () => { c.port1.close(); r(); };
  c.port2.postMessage(0);
});
// Flat stand-ins while the maps are still being made.
function blank(n, c) { const d = new Uint8Array(n * 4); new Uint32Array(d.buffer).fill(new Uint32Array(new Uint8Array(c).buffer)[0]); return d; }
const SLICE = 6; // ms of work between turns given to the page
const fillLater = async (tick) => {
  await later();
  while (!stepTextures(SLICE)) { if (tick) tick(); await later(); }
  return ballTextures();
};
let loading = null;
// Makes the textures and shape ahead of createBallLook(), a few
// milliseconds at a time. Hand the result to createBallLook() as `data`.
// progressed (optional) is called between slices.
export function loadBallLook(opts) {
  const { aniso = 8, progressed } = opts || {};
  const tick = typeof progressed === "function" ? progressed : null;
  loading ||= (async () => {
    await later();
    const shape = ballShape();
    if (tick) tick();
    const tex = await fillLater(tick);
    return { tex, shape, onWorldGone() { loading = null; dropTextures(); dropShape(); } };
  })();
  loading.catch(() => { loading = null; });
  return loading.then((d) => ({ ...d, aniso }));
}

// Floodlit snow is as bright as snow by day, and a camera above the play
// sees the ball against it. There the ball and its trail go deep leather;
// from eye level, against stands and sky, they keep their light edge.
const OVER_SNOW = {
  from: 4.5, over: 3.5, // camera height in yards where it starts, and how far it takes
  keep: [0.5, 0.36, 0.3], // share of the ball's light kept
  most: 0.16, // and the most it may give off, as a share of the light around it
  lift: 0.3, rim: 0.04, marks: 0.06,
  core: [0.14, 0.05, 0.025], body: 0.5, gain: 1.55,
  trail: { width: 0.95, tail: 0.45, paleFar: 0, coreFar: 1, soft: [0.2, 1], fall: 1.1, endOn: 0.4 },
};
const glf = (v) => v.toFixed(4);
const OVER_POST = /* glsl */ `
if (uFbOver > 0.0) {
  vec3 fbDeep = outgoingLight * vec3(${OVER_SNOW.keep.map(glf).join(", ")});
  float fbMost = max(dot(uFbLevel, vec3(0.3333)) * ${glf(OVER_SNOW.most)}, 1e-4);
  float fbL = dot(fbDeep, vec3(0.2126, 0.7152, 0.0722)) / fbMost;
  fbDeep /= sqrt(1.0 + fbL * fbL);
  outgoingLight = mix(outgoingLight, fbDeep, uFbOver);
}`;

// light: the renderer's light (std, shade, U, glsl, look, version?).
// wx: weatherInputs(light). aniso: texture anisotropy.
// stripes: half-round stripes over the two panels beside the laces, which
//   carry the spin. true (default) always; "auto" only while the ball is
//   small on screen; false never.
// data: what loadBallLook() resolved to. Without it the same is made here.
export function createBallLook(THREE, { light, wx, data, aniso = (data && data.aniso) || 8, stripes = true } = {}) {
  wx = wx || CALM;
  const shape = (data && data.shape) || ballShape();
  // In a page, maps nobody loaded ahead are made over the next few tasks.
  let tex = (data && data.tex) || texturesMade();
  if (!tex && typeof document === "undefined") tex = ballTextures();
  const grain = texture(THREE, tex ? tex.grain.data : blank(GRAIN.size * GRAIN.size, [128, 128, 158, 120]), GRAIN.size, GRAIN.size, true, aniso);
  const hide = texture(THREE, tex ? tex.hide.data : blank(HIDE.width * HIDE.height, [128, 0, 107, 128]), HIDE.width, HIDE.height, false, Math.min(aniso, 4));
  grain.name = "football-grain"; hide.name = "football-hide";
  const L = lightAround(light, wx);
  const glow = num(wx.ball, 1), snow = num(wx.snow), night = num(wx.night), wet = num(wx.wet);
  // Over snow the ball reads by being dark.
  const snowy = snow > 0, daySnow = snowy && night < 0.5, litSnow = snowy && !daySnow;

  const U = {
    tFbGrain: { value: grain },
    tFbHide: { value: hide },
    uFbSpin: { value: new THREE.Vector4() },
    uFbHold: { value: new THREE.Vector4() },
    uFbMark: { value: new THREE.Vector4(stripes === true ? 1 : 0, 0, 0, 0.3) },
    uFbLevel: { value: new THREE.Vector3(...L.level) },
    uFbLook: { value: new THREE.Vector4(glow, daySnow ? 0.5 : snowy ? 0.6 : 0.78, daySnow ? 0.16 : snowy ? 0.42 : 0.52, num(wx.overcast)) },
    uFbFar: { value: new THREE.Vector4(...(daySnow ? [0.95, 0.24, 0.012, 0.3] : snowy ? [0.82, 0.22, 0.012, 0.35] : [1, 0.3, 0.018, 0.3])) },
    uFbGlow: { value: new THREE.Vector3(...L.glow) },
    uFbHand: { value: [new THREE.Vector4(), new THREE.Vector4()] },
  };
  const rimK = U.uFbLook.value.z, liftK = U.uFbLook.value.y, markK = U.uFbFar.value.y;
  if (litSnow) U.uFbOver = { value: 0 };
  const rig = rigOf(light);
  const rigged = rig ? `\n#define FB_RIG\n#define FB_KEY ${(rig.given === false ? 1 : role(rig.key)).toFixed(4)}\n` : "";
  const flood = typeof wx.stdLight === "function" ? wx.stdLight({ player: true, gloss: 0.6 }) : "";
  const mat = light.std({ color: 0xffffff, roughness: 0.6, metalness: 0 }, {
    tag: "ball", player: true, role: "ball", weather: "own",
    gloss: 0.6, occ: "gxAo", fill: 0.7, rim: 0.6, wrap: 0.5, cloth: "0.35",
    uniforms: { ...U, ...(wx.uniforms || {}) },
    vPars: V_PARS, vMain: V_MAIN,
    fPars: (wx.glsl || "") + rigged + F_PARS + (litSnow ? "\nuniform float uFbOver;\n" : ""),
    color: COLOR, surface: SURFACE, normal: NORMAL,
    light: `${flood}\n${LIGHT}`,
    ...(litSnow ? { post: OVER_POST } : {}),
  });
  mat.userData.weather = "own";

  // Both levels of detail share one geometry; the draw range picks one.
  const geo = geometry(THREE, shape), ranges = shape.ranges;
  const detail = (low, bare) => { const r = ranges[low ? 1 : 0]; geo.setDrawRange(r.start, bare ? r.shellCount : r.count); };
  detail(false, false);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = "football";
  mesh.castShadow = true;
  mesh.scale.setScalar(LENGTH);

  const dim = wet > 0 ? 0.75 : 1;
  const body = HIDE_COLOR.map((v, i) => (v * 0.4 + HIDE_FAR[i] * 0.6) * dim);
  const lift = L.amb.map((v, i) => v + L.level[i] * (0.5 + 0.3 * num(wx.overcast) + 0.2 * night) * glow);
  // The trail runs a little lighter and warmer than the leather, so it
  // still shows over turf and stands without turning white.
  const warm = [0.28, 0.095, 0.04].map((v) => v * (wet > 0 ? 0.9 : 1));
  const pale = [0.7, 0.62, 0.52];
  const glowOn = L.amb.map((v, i) => v + L.level[i] * (0.4 + 0.25 * num(wx.overcast) - 0.05 * night) * glow);
  // Far off it takes a pale core that shows over turf, red walls and grey
  // stands alike, strongest in grey rain. Over snow by day it stays the
  // color of leather.
  const grey = wet > 0 && night < 0.5;
  const seen = ((L.glow[0] + L.glow[1] + L.glow[2]) / 3) * L.exposure;
  const even = grey ? 1.1 : clamp(0.72 / Math.max(seen, 1e-3), 0.75, 1);
  const core = (daySnow ? [0.2, 0.08, 0.04] : [1.05, 0.92, 0.78].map((v) => v * even)).map((v, i) => v * L.glow[i]);
  const trail = createSmear(THREE, light, { name: "football-trail", key: L.key, amb: glowOn, body: warm, pale, core, streaks: 0.28, falloff: 1.8, head: 0.06 });
  // Up close it thins to a short, soft wisp.
  const strengthK = grey ? 0.76 : 0.64;
  const TRAIL = { close: 0.2 / strengthK, width: 0.68, tail: 0.3, paleFar: 1.3, coreFar: daySnow ? 0.5 : snowy ? 0.6 : grey ? 0.85 : 0.65, soft: [0.5, 1], reach: 0.6, fade: [0.035, 0.09] };
  const blur = createSmear(THREE, light, { name: "football-blur", segments: 6, key: L.key, amb: lift, body, pale, streaks: 0.15, falloff: 1.2, head: 0.15, renderOrder: 5 });

  const group = new THREE.Group();
  group.name = "football-group";
  group.add(mesh, trail.mesh, blur.mesh);

  let freed = false;
  const free = () => {
    if (freed) return;
    freed = true;
    grain.dispose(); hide.dispose();
  };
  // On the geometry, which a world frees with its players: a listener on
  // the material would keep its shader from being reused by the next world.
  geo.addEventListener("dispose", free);
  const ready = tex ? Promise.resolve() : fillLater().then((t) => {
    if (freed) return;
    grain.image.data = t.grain.data; grain.needsUpdate = true;
    hide.image.data = t.hide.data; hide.needsUpdate = true;
  }, () => {});

  const X = new THREE.Vector3(), Y = new THREE.Vector3(), Z = new THREE.Vector3(), M = new THREE.Matrix4();
  let quality = 0, eye = null;
  // 0..1 how far this frame's ball goes dark over floodlit snow.
  let overSnow = 0;
  const lean = (a, b) => a + (b - a) * overSnow;
  const deepCore = OVER_SNOW.core.map((v, i) => v * L.level[i]);
  // Help asked for and help given on the last frame, and where that was.
  let asked = 0, given = 0;
  const was = [0, 0, 0];

  return {
    ready, // resolves once the maps are filled in
    group, // holds mesh and every extra; the caller toggles group.visible
    mesh, // named "football", one unit long on local +Y, laces on +X, opaque
    // at [x,y,z]; pose {nose, lace}; size: drawn length in yards.
    // smear: radians of spin blur. vel: world velocity yd/s or null.
    // dt: seconds of play since the last frame (0 when held). Only a fall
    //   in `far` carries over between frames, and a held frame keeps it.
    // camera, pxH: the view and its height in pixels.
    // far: 0..1 how much readability help to give (0 in the hand, 1 in flight).
    // eyes: 0..1 the ball is in the first-person hands.
    // grip: 0..1 hands are closed on it.
    // dirt: 0..1 grass and soil picked up from the turf.
    // hands (optional): up to two world points of the holder's palms, as
    //   info.hands gives them. Palms off the ball are ignored.
    // tune (optional), for a ball drawn large to be followed from afar:
    //   { share, glow, rim }. `share` caps the share of the view the help
    //   is judged by; `glow` and `rim` scale the lift and the edge light.
    show(o) {
      const { at, pose } = o, size = num(o.size, LENGTH);
      mesh.position.set(at[0], at[1], at[2]);
      mesh.scale.setScalar(size);
      const z = cross(pose.lace, pose.nose);
      M.makeBasis(X.set(pose.lace[0], pose.lace[1], pose.lace[2]), Y.set(pose.nose[0], pose.nose[1], pose.nose[2]), Z.set(z[0], z[1], z[2]));
      mesh.quaternion.setFromRotationMatrix(M);

      const smear = clamp(Math.abs(num(o.smear)), 0, 1.5);
      const eyes = clamp(num(o.eyes)), grip = clamp(num(o.grip)), dirt = clamp(num(o.dirt));
      const vel = o.vel && Number.isFinite(o.vel[0]) ? o.vel : null;
      const speed = vel ? length(vel) : 0;
      const cam = o.camera || null;
      eye = cam;
      const away = cam ? Math.hypot(cam.position.x - at[0], cam.position.y - at[1], cam.position.z - at[2]) : 0;
      const tune = o.tune || null;
      const share = Math.min(cam ? shareOfView(cam, size, away) : 0.05, tune && tune.share > 0 ? tune.share : Infinity);
      U.uFbLook.value.x = glow * (tune ? clamp(num(tune.glow, 1), 0, 4) : 1);
      U.uFbLook.value.z = rimK * (tune ? clamp(num(tune.rim, 1), 0, 4) : 1);
      const px = share * num(o.pxH, 1080);

      // Help belongs to a ball that is small in the picture.
      const ask = o.far === undefined || o.far === null ? (smear > 0.02 ? 1 : 0) : clamp(num(o.far));
      // A catch ends the help at once; let it go over the quarter second
      // the ball takes to settle. Cuts and callers without dt snap.
      const dt = o.dt;
      const moved = Math.hypot(at[0] - was[0], at[1] - was[1], at[2] - was[2]);
      if (!Number.isFinite(dt) || dt > 0.25 || dt < 0 || ask >= given || moved > 1.5 + speed * dt) given = ask;
      else if (dt > 1e-5) given = Math.max(ask, given - dt / 0.25);
      else if (ask !== asked) given = ask;
      asked = ask; was[0] = at[0]; was[1] = at[1]; was[2] = at[2];
      const want = given;
      const small = 1 - smooth((share - 0.04) / 0.12);
      // A ball carried or lying far off keeps a little of it.
      const help = Math.max(want, cam ? 0.4 * (1 - smooth((share - 0.03) / 0.05)) : 0) * small * (1 - eyes);
      const cue = want * (1 - smooth((share - 0.045) / 0.08)) * (1 - eyes);
      const mark = stripes === true ? 1 : stripes === false ? 0 : cue;
      if (litSnow) {
        // Kicks tune their own look and cross the stands.
        const up = cam ? num(cam.position.z) : 0;
        // A ball above the camera is seen against the stands or the sky.
        const high = cam && !tune ? smooth((up - OVER_SNOW.from) / OVER_SNOW.over) * smooth((up - at[2] + 1) / 3) : 0;
        overSnow = high * (1 - eyes);
        U.uFbOver.value = overSnow * Math.max(cue, help);
        U.uFbLook.value.y = lean(liftK, OVER_SNOW.lift);
        U.uFbLook.value.z = lean(U.uFbLook.value.z, OVER_SNOW.rim);
        U.uFbFar.value.y = lean(markK, OVER_SNOW.marks);
      }

      // Past a certain size on screen, or while it spins, the raised laces
      // give way to their painted stand-in.
      const fold = Math.max(smooth((smear - 0.03) / 0.12), 1 - smooth((px - 30) / 25), cue);
      U.uFbSpin.value.set(smear, fold, help, quality);
      U.uFbHold.value.set(eyes, grip, dirt, cue);

      // Blur of the ball's own travel over a short shutter.
      let run = 0;
      if (vel && speed > 4 && grip < 0.5 && eyes < 0.5) run = Math.min(speed * 0.008, size * 0.5) * smooth((speed - 4) / 8);
      // Marks on the skin smear only a little, and only across the view.
      let along = 0;
      if (run > 0 && cam) {
        const vx = cam.position.x - at[0], vy = cam.position.y - at[1], vz = cam.position.z - at[2];
        const c = (vx * vel[0] + vy * vel[1] + vz * vel[2]) / (Math.max(away, 1e-3) * speed);
        along = Math.min(0.018, (Math.abs(dot(vel, pose.nose)) / speed) * (run / size) * 0.05) * Math.sqrt(Math.max(0, 1 - c * c));
      }
      const ground = 1 - smooth((at[2] / Math.max(size, 1e-3) - 0.3) / 0.35);
      U.uFbMark.value.set(mark, along, ground, share);

      for (let i = 0; i < 2; i++) {
        const h = grip > 0 && o.hands ? o.hands[i] : null, H = U.uFbHand.value[i];
        H.set(0, 0, 0, 0);
        if (!h || !Number.isFinite(h[0] + h[1] + h[2])) continue;
        const d = sub(h, at), k = 1 / Math.max(size, 1e-3);
        // A palm off the ball casts nothing.
        const on = 1 - smooth((length(d) * k - 0.5) / 0.3);
        if (on > 0) H.set(dot(d, pose.lace) * k, dot(d, pose.nose) * k, dot(d, z) * k, on);
      }

      // Coarser shape when the ball is small; no raised laces once folded.
      detail(cam ? px < (quality >= 2 ? 160 : 90) : quality >= 2, fold >= 1);

      trail.hide();
      blur.hide();
      if (run > 0 && cam && quality < 2) {
        const d = [vel[0] / speed, vel[1] / speed, vel[2] / speed], back = run + size * 0.4;
        blur.show({
          at: (k) => { const b = back * (1 - k); return [at[0] - d[0] * b, at[1] - d[1] * b, at[2] - d[2] * b]; },
          size, camera: cam, alpha: 0.5 * smooth(run / (size * 0.3)), close: 0.8, width: 0.6, tail: 0.6, least: 0.1,
          ...(overSnow > 0 ? { paleFar: lean(1, 0) } : {}),
        });
        if (overSnow > 0) blur.mesh.material.uniforms.uBody.value.multiplyScalar(lean(1, OVER_SNOW.body));
      }
    },
    // Called after show(), only while a trail is wanted.
    // at(k): point from the far end (0) to the ball (1). strength 0..1.
    // tune (optional): { gain, bright, ...shape }. `gain` scales the
    //   opacity, `bright` the core's light; the rest replaces TRAIL's
    //   fields or goes on to the smear (look-trail.js).
    trail({ at, size = mesh.scale.x, camera = eye, strength = 1, tint = 0xffffff, tune = null }) {
      const gain = tune ? clamp(num(tune.gain, 1), 0, 3) : 1;
      if (overSnow > 0 && !tune) {
        const T = OVER_SNOW.trail;
        const on = trail.show({
          ...TRAIL, width: lean(TRAIL.width, T.width), tail: lean(TRAIL.tail, T.tail), paleFar: lean(TRAIL.paleFar, T.paleFar),
          coreFar: lean(TRAIL.coreFar, T.coreFar), soft: [lean(TRAIL.soft[0], T.soft[0]), T.soft[1]], fall: lean(1.8, T.fall), endOn: lean(0, T.endOn),
          at, size, camera, alpha: strengthK * lean(1, OVER_SNOW.gain) * clamp(num(strength, 1)), tint,
        });
        if (on) {
          const S = trail.mesh.material.uniforms, c = S.uCore.value;
          c.set(lean(c.x, deepCore[0]), lean(c.y, deepCore[1]), lean(c.z, deepCore[2]), c.w);
          S.uBody.value.multiplyScalar(lean(1, OVER_SNOW.body));
          blur.hide();
        }
        return on;
      }
      const on = trail.show({ ...TRAIL, ...tune, at, size, camera, alpha: strengthK * gain * clamp(num(strength, 1)), tint });
      if (on) blur.hide();
      return on;
    },
    setQuality(level) { // 0 best .. 2; must not recompile
      quality = clamp(Math.round(num(level)), 0, 2);
      U.uFbSpin.value.w = quality;
      if (quality >= 2) blur.hide();
    },
    dispose() {
      geo.dispose();
      free();
      mat.dispose();
      trail.dispose();
      blur.dispose();
    },
  };
}
