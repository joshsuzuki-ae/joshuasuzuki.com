// The crowd in the stands. See dress.js for who sits where, react.js for
// how they take the play, pick.js for who is drawn how, and shade.js for
// how they are drawn.
import { THREE, CENTER_X, MID_Y } from "../../render/shared.js";
import { LIGHT_GLSL } from "../../render/lighting.js";
import { weatherInputs } from "../../weather/inputs.js";
import { dressCrowd, FLAG } from "./dress.js";
import { dataTexture, pack3, packColor, prepare, SHEETS, sheetOf } from "./atlas.js";
import { createMood, moodOf, TICKS } from "./react.js";
import { arrange, createSelector } from "./pick.js";
import { FANS_W, TUNE, lightFor, crowdShaders } from "./shade.js";

const u8 = (v) => Math.max(0, Math.min(255, Math.round(v * 255)));

// Four texels per spectator: place and facing; top, trousers, skin, head;
// trim, average, figures and flags, temper; seed, size, sky, turn.
export function packFans(F, order) {
  const rows = Math.max(1, Math.ceil(F.n / FANS_W)), T = new Float32Array(rows * FANS_W * 16), C = F.col;
  const col = (o) => packColor(C[o], C[o + 1], C[o + 2]);
  for (let j = 0; j < F.n; j++) {
    const i = order[j], o = j * 16, c = i * 18;
    T[o] = F.pos[i * 4]; T[o + 1] = F.pos[i * 4 + 1]; T[o + 2] = F.pos[i * 4 + 2]; T[o + 3] = F.pos[i * 4 + 3];
    T[o + 4] = col(c); T[o + 5] = col(c + 6); T[o + 6] = col(c + 9); T[o + 7] = col(c + 12);
    T[o + 8] = col(c + 3); T[o + 9] = col(c + 15);
    T[o + 10] = F.idle[i] + F.act[i] * 64 + F.flag[i] * 4096;
    // About half take a loss to heart.
    const glum = (F.seed[i] * 7.31) % 1;
    T[o + 11] = pack3(u8(F.eager[i]), u8(F.delay[i]), glum < 0.55 ? u8(0.05 + glum * 0.8) : 255);
    T[o + 12] = F.seed[i]; T[o + 13] = F.scale[i]; T[o + 14] = F.sky[i]; T[o + 15] = F.turn[i];
  }
  return dataTexture(T, FANS_W * 4, rows);
}

const SHAPES = SHEETS.map(sheetOf);

export function buildCrowd(light, seats, theme, density, data) {
  const wx = weatherInputs(light), how = lightFor(light, wx), glsl = light.glsl || LIGHT_GLSL;
  const own = !data.shared, S = data.shared || prepare(data.meta);
  const F = dressCrowd(seats || [], theme || {}, { density, wet: wx.wet, snow: wx.snow, night: wx.night, cast: S.meta.cast });
  const { order, chunks } = arrange(F.pos, F.n);
  const fans = packFans(F, order);
  const pos = new Float32Array(F.n * 3), kind = new Uint8Array(F.n);
  for (let j = 0; j < F.n; j++) {
    const i = order[j], fl = F.flag[i];
    pos[j * 3] = F.pos[i * 4]; pos[j * 3 + 1] = F.pos[i * 4 + 1]; pos[j * 3 + 2] = F.pos[i * 4 + 2];
    kind[j] = fl & FLAG.empty ? 0 : fl & FLAG.terrace ? 2 : 1;
  }
  const sel = createSelector(pos, chunks, kind);
  const mood = createMood();

  const U = {
    ...(light.more || {}), ...light.U, ...wx.uniforms,
    tFans: { value: fans }, tTab: { value: S.table }, tGrid: { value: S.grid },
    tAtlas: { value: data.atlas || null }, tNor: { value: data.normals || null }, tMask: { value: data.masks || null },
    uHist: { value: mood.hist },
    uMood: { value: new THREE.Vector4(0, 0, 0, 1) },
    uLook: { value: new THREE.Vector4(0, 0, 600, 0) },
    uFrom: { value: new THREE.Vector4(...sel.from, 1) },
    uBall: { value: new THREE.Vector4(CENTER_X, MID_Y, 1, 0.5) },
    uTune: { value: new THREE.Vector4(TUNE.sun, TUNE.amb, TUNE.flood, TUNE.low) },
    uSheet: { value: new THREE.Vector4(TUNE.gain, TUNE.pull, TUNE.anchor, TUNE.relief) },
    uCalm: { value: new THREE.Vector4(TUNE.calm, TUNE.hold, TUNE.cast, TUNE.form) },
    uSeat: { value: new THREE.Vector3(...F.seat) },
    uSeat2: { value: new THREE.Vector3(...F.clubSeat) },
  };
  const { cast, ...shaders } = crowdShaders(glsl, wx, how, S);
  const material = new THREE.ShaderMaterial({ ...shaders, uniforms: U, alphaToCoverage: true, side: THREE.DoubleSide });
  material.userData.gxTag = "crowd";
  material.userData.weather = "own";
  material.customProgramCacheKey = () => "gx-crowd";

  const group = new THREE.Group();
  group.name = "crowd";
  const meshes = SHAPES.map((s, i) => {
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute("aV", new THREE.BufferAttribute(s.V, 4));
    g.setIndex(new THREE.BufferAttribute(s.I, 1));
    g.setAttribute("iFan", new THREE.InstancedBufferAttribute(sel.lists[i], 1).setUsage(THREE.DynamicDrawUsage));
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(CENTER_X, MID_Y, 0), 400);
    const mesh = new THREE.Mesh(g, material);
    mesh.name = `crowd-${SHEETS[i].name}`;
    mesh.frustumCulled = false; mesh.matrixAutoUpdate = false; mesh.renderOrder = 4 + i * 0.01;
    group.add(mesh);
    return mesh;
  });

  // Near and mid spectators throw a soft shade behind them.
  const shadeMat = new THREE.ShaderMaterial({ ...cast, uniforms: U, side: THREE.DoubleSide, transparent: true, depthWrite: false, blending: THREE.CustomBlending,
    blendSrc: THREE.ZeroFactor, blendDst: THREE.SrcColorFactor, blendEquation: THREE.AddEquation, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor });
  shadeMat.userData.gxTag = "crowd-shade"; shadeMat.userData.weather = "own";
  shadeMat.customProgramCacheKey = () => "gx-crowd-shade";
  const casters = [0, 1].map((i) => {
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute("aV", new THREE.BufferAttribute(SHAPES[3].V, 4));
    g.setIndex(new THREE.BufferAttribute(SHAPES[3].I, 1));
    g.setAttribute("iFan", meshes[i].geometry.attributes.iFan);
    g.boundingSphere = meshes[i].geometry.boundingSphere;
    const mesh = new THREE.Mesh(g, shadeMat);
    mesh.name = "crowd-shade"; mesh.frustumCulled = false; mesh.matrixAutoUpdate = false; mesh.renderOrder = 5;
    group.add(mesh); return mesh;
  });

  const show = () => {
    casters.forEach((m, i) => { m.geometry.instanceCount = sel.counts[i]; m.visible = sel.counts[i] > 0 && sel.budget.cast > 0; });
    const u = U.uFrom.value;
    u.x = sel.from[0]; u.y = sel.from[1]; u.z = sel.from[2];
    meshes.forEach((mesh, i) => {
      const g = mesh.geometry, n = sel.counts[i], a = g.attributes.iFan;
      g.instanceCount = n;
      mesh.visible = n > 0;
      if (n) { a.clearUpdateRanges(); a.addUpdateRange(0, n); a.needsUpdate = true; }
    });
  };
  show();

  const M = new THREE.Matrix4(), eye = [0, 0, 0];
  let watched = false, fresh = false, L = null, calm = 0;

  function feel(now, cheer, cut) {
    mood.step(now, moodOf(L, cheer), cut);
    let glum = 0;
    if (!mood.still) for (let i = 0; i < TICKS; i++) if (mood.hist[i * 4 + 2] > 0.01 || mood.hist[i * 4 + 3] > 0.01) { glum = 1; break; }
    U.uMood.value.set(mood.phase, mood.still ? 0 : 1, glum, 1 - 0.5 * calm);
    U.uLook.value.x = calm;
    U.uLook.value.y = now % 3600;
  }

  return {
    mesh: group, count: F.count,
    watch(state) {
      L = state;
      const first = !watched;
      watched = true;
      const want = L.calm ? 1 : 0;
      calm = first || L.cut ? want : calm + (want - calm) * Math.min(1, (L.dt || 0) * 3);
      const cam = L.camera;
      if (cam) {
        M.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
        const e = cam.matrixWorld.elements, k = cam.projectionMatrix.elements[5];
        eye[0] = e[12]; eye[1] = e[13]; eye[2] = e[14];
        U.uLook.value.z = k * (L.height || 720) * 0.5;
        if (sel.select(M.elements, eye, k * 360, first || L.cut)) show();
      }
      if (L.ball) {
        const b = U.uBall.value, t = first || L.cut ? 1 : Math.min(1, (L.dt || 0) * 2.5);
        b.x += (L.ball[0] - b.x) * t; b.y += (L.ball[1] - b.y) * t; b.w = 1 - 0.4 * calm;
      }
      feel(L.now, L.cheer, L.cut);
      fresh = true;
    },
    update(now, cheer) {
      if (fresh) { fresh = false; return; }
      feel(now, cheer, false);
    },
    quality(level) {
      const b = sel.quality(level);
      U.uLook.value.w = b.soft; U.uFrom.value.w = b.blend;
    },
    // What the last frame drew.
    stats: () => ({ sheets: sel.counts.slice(), from: sel.from.slice(), triangles: SHAPES.reduce((s, g, i) => s + g.tris * sel.counts[i], 0) + casters.reduce((s, m) => s + (m.visible ? 2 * m.geometry.instanceCount : 0), 0), mood: [...mood.level] }),
    dispose() {
      group.removeFromParent();
      for (const m of [...meshes, ...casters]) m.geometry.dispose();
      material.dispose(); shadeMat.dispose();
      fans.dispose();
      if (own) { S.table.dispose(); S.grid.dispose(); }
    },
  };
}
