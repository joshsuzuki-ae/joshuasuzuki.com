// Draws the play in 3D from the helmet camera with WebGL2. A frame is: sky,
// field, player shadows, stands, the solid meshes (stadium, then players and
// ball), markers, and the inside of the helmet: about a dozen draw calls.
import { GRAVITY } from "../../js/sim/field.js";
import { createProgram, boxMesh, sphereMesh, cylinderMesh, uploadMesh, createBatch, createGeometry, createSprites } from "./gl.js";
import * as SH from "./shaders.js";
import { mat4, perspective, multiply, headBasis, newBasis, viewMatrix, hexColor, projectPoint } from "./mat.js";
import { emitFigure, emitBall, holdPoint } from "./figures.js";
import { buildStands, buildStatics, buildHelmet, crowdMean, kitFor, lightingFor, emitSticks, lightBanks, RIM, STAND_LAYOUT } from "./world.js";
import { eyeOf } from "./view.js";
import { READ_COLORS } from "./cards.js";

const READ_RGB = READ_COLORS.map(hexColor);
// Instance room per mesh (box, taper, sphere, cylinder): the stadium and
// sidelines, and the 22 players, ball and chain markers.
export const CAPACITY = { statics: [224, 48, 176, 304], dyn: [144, 32, 112, 208] };
const NEAR = 0.12;
const CLOSE = 1.0; // the nearest a body is drawn to the helmet camera (yards)
const CLEAR = [1.0, 2.3]; // once the ball is gone, bodies dissolve between these distances
const BALL_SCALE = 1.7; // the ball in flight, drawn big enough to follow
const FAR = 600;

// What the browser will draw with, read from a throwaway context so the
// real one can be created with the right options.
export function probeGraphics() {
  const c = document.createElement("canvas");
  const gl = c.getContext("webgl2");
  if (!gl) return { webgl2: false, renderer: "", software: false };
  const ext = gl.getExtension("WEBGL_debug_renderer_info");
  const renderer = String((ext && gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) || gl.getParameter(gl.RENDERER) || "");
  const lose = gl.getExtension("WEBGL_lose_context");
  if (lose) lose.loseContext();
  return { webgl2: true, renderer, software: /swiftshader|llvmpipe|software|softpipe/i.test(renderer) };
}

// A row of digits, painted once: the numbers on the field and on the read
// markers.
function paintDigits() {
  const c = document.createElement("canvas");
  c.width = 640;
  c.height = 128;
  const g = c.getContext("2d");
  g.fillStyle = "#000";
  g.fillRect(0, 0, c.width, c.height);
  g.fillStyle = "#fff";
  g.font = "bold 118px Arial, Helvetica, sans-serif";
  g.textAlign = "center";
  g.textBaseline = "alphabetic";
  for (let i = 0; i < 10; i++) g.fillText(String(i), i * 64 + 32, 110, 60);
  return c;
}

// `timing` asks the GPU how long each frame took (where the browser allows
// it), for the perf readout.
export function createRenderer(canvas, { antialias = true, timing = false } = {}) {
  const gl = canvas.getContext("webgl2", { antialias, alpha: false, depth: true, stencil: false, powerPreference: "default", desynchronized: true });
  if (!gl) return null;

  const proj = mat4();
  const viewM = mat4();
  const vp = mat4();
  const basis = newBasis();
  const eye = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0 };
  const tops = new Map(); // helmet heights this frame, for the markers
  const stats = { calls: 0, tris: 0, instances: 0, gpuMs: null, width: 0, height: 0 };
  let R = null; // GL resources
  let theme = null;
  let L = null;
  let kits = null;
  let mean = [0.4, 0.4, 0.4];
  let colors = null; // the theme's colors as rgb triples
  let lamps = [];
  const eyeVec = [0, 0, 0];
  const READ_NONE = [0.95, 0.95, 0.95];
  let cssW = 1;
  let cssH = 1;

  function build() {
    const P = {
      lit: createProgram(gl, SH.LIT_VS, SH.LIT_FS, ["aPos", "aNrm", "iM0", "iM1", "iM2", "iM3", "iCol"]),
      field: createProgram(gl, SH.FIELD_VS, SH.FIELD_FS, ["aPos"]),
      crowd: createProgram(gl, SH.CROWD_VS, SH.CROWD_FS, ["aPos", "aUV", "aNrm", "aCol", "aKind"]),
      sky: createProgram(gl, SH.SKY_VS, SH.SKY_FS, ["aPos"]),
      sprite: createProgram(gl, SH.SPRITE_VS, SH.SPRITE_FS, ["aCorner", "iPos", "iSize", "iCol", "iShape"]),
      helmet: createProgram(gl, SH.HELMET_VS, SH.HELMET_FS, ["aPos", "aCol"]),
    };
    const meshes = { box: uploadMesh(gl, boxMesh()), taper: uploadMesh(gl, boxMesh(0.68)), sphere: uploadMesh(gl, sphereMesh(10, 6)), cyl: uploadMesh(gl, cylinderMesh(8)) };
    const batches = (sizes, dynamic) => ({
      box: createBatch(gl, meshes.box, sizes[0], dynamic),
      taper: createBatch(gl, meshes.taper, sizes[1], dynamic),
      sphere: createBatch(gl, meshes.sphere, sizes[2], dynamic),
      cyl: createBatch(gl, meshes.cyl, sizes[3], dynamic),
    });
    const digits = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, digits);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, gl.RED, gl.UNSIGNED_BYTE, paintDigits());
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const timer = timing ? gl.getExtension("EXT_disjoint_timer_query_webgl2") : null;
    R = {
      P,
      statics: batches(CAPACITY.statics, false),
      dyn: batches(CAPACITY.dyn, true),
      stands: createGeometry(gl, new Float32Array(12), STAND_LAYOUT),
      field: createGeometry(gl, new Float32Array([-90, -110, 144, -110, 144, 210, -90, -110, 144, 210, -90, 210]), [2]),
      sky: createGeometry(gl, new Float32Array([-1, -1, 3, -1, -1, 3]), [2]),
      helmet: createGeometry(gl, new Float32Array(6), [2, 4]),
      shadows: createSprites(gl, 64),
      marks: createSprites(gl, 48),
      digits,
      timer,
      query: null,
    };
    // Draw order: the stadium's four batches, then the players'.
    R.solids = [...Object.values(R.statics), ...Object.values(R.dyn)];
    if (theme) applyTheme();
  }

  function applyTheme() {
    L = lightingFor(theme);
    kits = { O: kitFor(theme.offense), D: kitFor(theme.defense) };
    mean = crowdMean(theme);
    colors = { home: hexColor(theme.home.primary), home2: hexColor(theme.home.secondary), away: hexColor(theme.away.primary) };
    lamps = L.lamps ? lightBanks() : [];
    R.stands.update(buildStands(theme));
    for (const b of Object.values(R.statics)) b.reset();
    buildStatics(R.statics, theme);
    for (const b of Object.values(R.statics)) b.upload();
    R.helmet.update(buildHelmet(kits.O.mask));
  }

  function fogUniforms(p) {
    gl.uniform3f(p.u("uEye"), eye.x, eye.y, eye.z);
    gl.uniform3fv(p.u("uFogCol"), L.fogCol);
    gl.uniform1f(p.u("uFog"), L.fog);
  }

  function draw(frame) {
    if (!R || !theme || gl.isContextLost()) return;
    const { state, view, time } = frame;
    const helmetCam = view.mode === "helmet";
    eyeOf(view, time, eye);
    headBasis(basis, eye.yaw, eye.pitch, eye.roll);
    const aspect = canvas.width / canvas.height;
    const tan = Math.tan((view.fov * Math.PI) / 360);
    perspective(proj, (view.fov * Math.PI) / 180, aspect, NEAR, FAR);
    eyeVec[0] = eye.x;
    eyeVec[1] = eye.y;
    eyeVec[2] = eye.z;
    viewMatrix(viewM, eyeVec, basis);
    multiply(vp, proj, viewM);

    // ---- gather this frame's instances
    const dyn = R.dyn;
    dyn.box.reset();
    dyn.taper.reset();
    dyn.sphere.reset();
    dyn.cyl.reset();
    R.shadows.reset();
    R.marks.reset();
    const lead = frame.lead || 0;
    const info = { state, huddle: !!frame.huddle, deadFor: frame.deadFor || 0, fallers: frame.fallers || null };
    const spin = Math.atan2(L.sun[1], L.sun[0]);
    const shadowA = L.night ? 0.2 : 0.34;
    const players = frame.players;
    const thrown = state.phase === "air" || state.phase === "yac" || (state.phase === "dead" && state.result && state.result.kind !== "sack");
    tops.clear();
    for (let i = 0; i < players.length; i++) {
      const p = players[i];
      let x = p.x + p.vx * lead;
      let y = p.y + p.vy * lead;
      if (helmetCam) {
        if (p === state.qb) continue;
        // A man on top of him stays in front of his face, not around it.
        // (Once the ball is gone, bodies this close dissolve instead: see
        // uFade.)
        const d = Math.hypot(x - eye.x, y - eye.y);
        if (!thrown && d < CLOSE && d > 1e-3) {
          x = eye.x + ((x - eye.x) / d) * CLOSE;
          y = eye.y + ((y - eye.y) / d) * CLOSE;
        }
      }
      const top = emitFigure(dyn, p, x, y, kits[p.side], info);
      tops.set(p.id, top);
      if (L.night) {
        R.shadows.add(x + 0.3, y + 0.1, 0.02, 0.62, 0.36, 0, 0, 0, shadowA, 0, 0, 0.3);
        R.shadows.add(x - 0.3, y + 0.1, 0.02, 0.62, 0.36, 0, 0, 0, shadowA, 0, 0, -0.3);
      } else {
        R.shadows.add(x - L.sun[0] * 0.45, y - L.sun[1] * 0.45, 0.02, 0.78, 0.4, 0, 0, 0, shadowA, 0, 0, spin);
      }
    }
    const ball = state.ball;
    if (ball.state === "air") {
      const s = state.t - ball.releaseT;
      const vx = (ball.target.x - ball.from.x) / ball.T;
      const vy = (ball.target.y - ball.from.y) / ball.T;
      const vz = ball.vz0 - GRAVITY * s;
      const bx = ball.x + vx * lead;
      const by = ball.y + vy * lead;
      const bz = ball.z + vz * lead;
      emitBall(dyn.sphere, bx, by, bz, vx, vy, vz, BALL_SCALE);
      // A faint halo, so it reads against the crowd.
      const halo = Math.max(0.3, Math.hypot(bx - eye.x, by - eye.y) * 0.016);
      R.marks.add(bx, by, bz, halo, halo, 1, 0.96, 0.85, 0.4, 0);
    } else if (state.carrier && state.byId[state.carrier]) {
      const c = state.byId[state.carrier];
      const h = holdPoint(c, state, c.x + c.vx * lead, c.y + c.vy * lead);
      emitBall(dyn.sphere, h[0], h[1], h[2], Math.cos(c.facing), Math.sin(c.facing), 0.2);
    } else if (ball.state === "held" && !helmetCam) {
      const h = holdPoint(state.qb, state);
      emitBall(dyn.sphere, h[0], h[1], h[2], Math.cos(state.qb.facing), Math.sin(state.qb.facing), 0.4);
    } else if (ball.state === "dead" && ball.x !== undefined) {
      emitBall(dyn.sphere, ball.x, ball.y, 0.1, 1, 0.3, 0);
    }
    emitSticks(dyn, state.los, state.los + state.togo);

    // Markers: the read numbers, the man in focus, the conflict defender.
    if (frame.marks) {
      for (const m of frame.marks) {
        const p = state.byId[m.id];
        if (!p || !tops.has(m.id)) continue;
        const x = p.x + p.vx * lead;
        const y = p.y + p.vy * lead;
        const dist = Math.hypot(x - eye.x, y - eye.y);
        // The same size on screen at any distance.
        const size = Math.min(0.8, Math.max(0.04, dist * 0.0135)) * (m.focus ? 1.25 : 1);
        const c = m.n ? READ_RGB[(m.n - 1) % READ_RGB.length] : READ_NONE;
        const z = tops.get(m.id) + size + 0.12;
        if (m.ring) R.marks.add(x, y, 1.0, 0.95, 1.25, 1, 0.82, 0.24, 0.9, 1);
        else if (m.n) R.marks.add(x, y, z, size, size, c[0], c[1], c[2], m.focus ? 1 : 0.8, 3, m.n);
        else R.marks.add(x, y, z, size * 0.8, size * 0.8, c[0], c[1], c[2], 0.9, 2);
        if (m.focus) R.marks.add(x, y, z, size * 1.45, size * 1.45, 1, 1, 1, 0.95, 1);
      }
    }
    for (const lamp of lamps) R.marks.add(lamp[0], lamp[1], RIM.z + 3.2, 9, 5, 1, 0.98, 0.9, L.night ? 0.5 : 0.3, 0);

    // ---- draw
    let calls = 0;
    let tris = 0;
    const q = R.timer && !R.query ? gl.createQuery() : null;
    if (q) gl.beginQuery(R.timer.TIME_ELAPSED_EXT, q);
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.disable(gl.BLEND);
    gl.depthMask(true);
    gl.clear(gl.DEPTH_BUFFER_BIT);

    const P = R.P;
    gl.disable(gl.DEPTH_TEST);
    gl.depthMask(false);
    gl.useProgram(P.sky.prog);
    gl.uniform3fv(P.sky.u("uR"), basis.r);
    gl.uniform3fv(P.sky.u("uU"), basis.u);
    gl.uniform3fv(P.sky.u("uF"), basis.f);
    gl.uniform2f(P.sky.u("uTan"), tan * aspect, tan);
    gl.uniform3fv(P.sky.u("uZenith"), L.zenith);
    gl.uniform3fv(P.sky.u("uHorizon"), L.horizon);
    gl.uniform3fv(P.sky.u("uFogCol"), L.fogCol);
    gl.uniform3fv(P.sky.u("uSun"), L.sun);
    gl.uniform3fv(P.sky.u("uSunCol"), L.sunCol);
    gl.uniform1f(P.sky.u("uGlow"), L.glow);
    gl.uniform1f(P.sky.u("uClouds"), frame.detail ? L.clouds : 0);
    R.sky.draw();
    calls++;

    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(true);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, R.digits);
    gl.useProgram(P.field.prog);
    gl.uniformMatrix4fv(P.field.u("uVP"), false, vp);
    fogUniforms(P.field);
    gl.uniform3fv(P.field.u("uLight"), L.ground);
    gl.uniform3f(P.field.u("uTurfA"), 0.2, 0.44, 0.2);
    gl.uniform3f(P.field.u("uTurfB"), 0.17, 0.39, 0.18);
    gl.uniform3f(P.field.u("uApron"), 0.13, 0.27, 0.15);
    gl.uniform3fv(P.field.u("uEndZone"), colors.home);
    gl.uniform3f(P.field.u("uPaint"), 0.93, 0.94, 0.93);
    gl.uniform4fv(P.field.u("uShade"), L.shadeEdge);
    gl.uniform1f(P.field.u("uSnow"), L.snow);
    gl.uniform1f(P.field.u("uDetail"), frame.detail ? 1 : 0);
    gl.uniform1i(P.field.u("uDigits"), 0);
    R.field.draw();
    calls++;
    tris += 2;

    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.depthMask(false);
    gl.useProgram(P.sprite.prog);
    gl.uniformMatrix4fv(P.sprite.u("uVP"), false, vp);
    gl.uniform3fv(P.sprite.u("uR"), basis.r);
    gl.uniform3fv(P.sprite.u("uU"), basis.u);
    gl.uniform1i(P.sprite.u("uDigits"), 0);
    gl.uniform1f(P.sprite.u("uMode"), 0);
    R.shadows.upload();
    calls += R.shadows.draw();
    gl.disable(gl.BLEND);
    gl.depthMask(true);

    gl.useProgram(P.crowd.prog);
    gl.uniformMatrix4fv(P.crowd.u("uVP"), false, vp);
    fogUniforms(P.crowd);
    gl.uniform3fv(P.crowd.u("uHome"), colors.home);
    gl.uniform3fv(P.crowd.u("uHome2"), colors.home2);
    gl.uniform3fv(P.crowd.u("uAway"), colors.away);
    gl.uniform3fv(P.crowd.u("uMean"), mean);
    gl.uniform3fv(P.crowd.u("uLight"), L.crowd);
    gl.uniform3fv(P.crowd.u("uSun"), L.sun);
    gl.uniform1f(P.crowd.u("uTime"), time % 1000);
    gl.uniform1f(P.crowd.u("uCheer"), frame.cheer || 0);
    gl.uniform1f(P.crowd.u("uDetail"), frame.detail ? 1 : 0);
    R.stands.draw();
    calls++;
    tris += R.stands.tris;

    gl.enable(gl.CULL_FACE);
    gl.useProgram(P.lit.prog);
    gl.uniformMatrix4fv(P.lit.u("uVP"), false, vp);
    fogUniforms(P.lit);
    gl.uniform3fv(P.lit.u("uSun"), L.sun);
    gl.uniform3fv(P.lit.u("uSunCol"), L.sunCol);
    gl.uniform3fv(P.lit.u("uSkyAmb"), L.skyAmb);
    gl.uniform3fv(P.lit.u("uGndAmb"), L.gndAmb);
    gl.uniform4fv(P.lit.u("uShade"), L.shadeEdge);
    gl.uniform2f(P.lit.u("uFade"), CLEAR[0], helmetCam && thrown ? CLEAR[1] : 0);
    let instances = 0;
    for (let i = 0; i < R.solids.length; i++) {
      const b = R.solids[i];
      if (i >= 4) b.upload();
      calls += b.draw();
      tris += b.n * b.tris;
      instances += b.n;
    }
    gl.disable(gl.CULL_FACE);

    gl.enable(gl.BLEND);
    gl.disable(gl.DEPTH_TEST);
    gl.useProgram(P.sprite.prog);
    gl.uniform1f(P.sprite.u("uMode"), 1);
    R.marks.upload();
    calls += R.marks.draw();
    if (helmetCam && frame.helmet) {
      gl.useProgram(P.helmet.prog);
      // The helmet lags a quick head turn by a hair.
      const lag = Math.max(-0.03, Math.min(0.03, -view.yawRate * 0.004));
      gl.uniform2f(P.helmet.u("uShift"), lag, Math.sin(view.bob) * 0.004 * (view.stride || 0));
      R.helmet.draw();
      calls++;
    }
    gl.disable(gl.BLEND);
    gl.bindVertexArray(null);
    if (q) {
      gl.endQuery(R.timer.TIME_ELAPSED_EXT);
      R.query = q;
    } else if (R.query && gl.getQueryParameter(R.query, gl.QUERY_RESULT_AVAILABLE)) {
      if (!gl.getParameter(R.timer.GPU_DISJOINT_EXT)) stats.gpuMs = gl.getQueryParameter(R.query, gl.QUERY_RESULT) / 1e6;
      gl.deleteQuery(R.query);
      R.query = null;
    }
    stats.calls = calls;
    stats.tris = tris;
    stats.instances = instances;
  }

  canvas.addEventListener("webglcontextlost", (e) => {
    e.preventDefault();
    R = null;
  });
  canvas.addEventListener("webglcontextrestored", () => build());
  build();

  return {
    gl,
    stats,
    draw,
    setTheme(next) {
      if (theme && theme.key === next.key && theme.offense.jersey === next.offense.jersey) return;
      theme = next;
      if (R) applyTheme();
    },
    // Size the drawing buffer: CSS pixels times the render scale.
    resize(w, h, scale) {
      cssW = w;
      cssH = h;
      const bw = Math.max(2, Math.round(w * scale));
      const bh = Math.max(2, Math.round(h * scale));
      if (canvas.width !== bw || canvas.height !== bh) {
        canvas.width = bw;
        canvas.height = bh;
      }
      stats.width = bw;
      stats.height = bh;
    },
    // A world point in CSS pixels on the canvas (for picking and tests).
    project(x, y, z) {
      return projectPoint(vp, x, y, z, cssW, cssH);
    },
  };
}
