// Draws the players (players/squad.js) with one setup by three.js for
// each run of them, and the same picture.
//
// Every player has a material of his own, so three.js walks all of its
// uniforms, lights and textures again for each one. Nearly all of that is
// the same for every player. Here three.js draws the first player of a
// run as usual. The players drawn right after him reuse that state: only
// their own matrices and uniforms are set, through three.js's own
// setters so that what it remembers stays true, and their own geometry
// is drawn from the buffers three.js already put on the GPU.
//
// This needs the shared bone table of submit-bones.js. Whatever does not
// fit, such as a player seen for the first time, a changed material or a
// table waiting to go up, is drawn by three.js.
import { THREE } from "../render/shared.js";
import { TAG } from "./submit-bones.js";

const CORNER = 3; // where submit-bones.js puts the row of the table
const DEPTH = "submit-bones"; // the name of its depth material
const PLAIN = new Set([5126, 35664, 35665, 35666, 35674, 35675, 35676, 5124, 35670, 35667, 35671, 35668, 35672, 35669, 35673, 5125, 36294, 36295, 36296]);
const SAMPLERS = new Set([35678, 36198, 36298, 36306, 35682, 35679, 36299, 36307, 35680, 36300, 36308, 36293, 36289, 36303, 36311, 36292]);
const LIB = THREE.ShaderLib.standard.uniforms;
const LIGHTS = new Set([...Object.keys(THREE.UniformsLib.lights), ...Object.keys(THREE.UniformsLib.fog), "dfgLUT", "envMapIntensity", "clippingPlanes"]);
const STATE = ["side", "blending", "blendSrc", "blendDst", "blendEquation", "blendSrcAlpha", "blendDstAlpha", "blendEquationAlpha", "depthFunc", "depthTest", "depthWrite",
  "colorWrite", "polygonOffset", "polygonOffsetFactor", "polygonOffsetUnits", "alphaToCoverage", "premultipliedAlpha", "transparent", "wireframe", "dithering", "stencilWrite",
  "toneMapped", "fog", "alphaHash", "blendAlpha"];
const LOOK = ["opacity", "roughness", "metalness", "emissiveIntensity", "alphaTest", "envMapIntensity"];
// Maps of three.js's own bring settings not compared here.
const MAPS = ["map", "lightMap", "aoMap", "emissiveMap", "bumpMap", "normalMap", "displacementMap", "roughnessMap", "metalnessMap", "alphaMap", "envMap"];

// Whether two players' materials draw alike but for their own uniforms.
export function alike(a, b) {
  for (let i = 0; i < STATE.length; i++) if (a[STATE[i]] !== b[STATE[i]]) return false;
  for (let i = 0; i < LOOK.length; i++) if (a[LOOK[i]] !== b[LOOK[i]]) return false;
  for (let i = 0; i < MAPS.length; i++) if (a[MAPS[i]] || b[MAPS[i]]) return false;
  if (a.blending === THREE.CustomBlending) return false;
  return a.color.equals(b.color) && a.emissive.equals(b.emissive) && !a.stencilWrite && !a.wireframe && !a.transparent;
}

// Sorts the uniforms of one program as two materials hold them. `own`
// are those each player sets for himself, `maps` the shared textures.
// Null when the two cannot share one setup.
export function sortUniforms(seq, a, b, mine) {
  const own = [], maps = [];
  for (const u of seq) {
    const x = a[u.id], y = b[u.id];
    if (x === undefined && y === undefined) continue;
    if (x === undefined || y === undefined) return null;
    if (x === y) {
      if (SAMPLERS.has(u.type)) { if (u.size !== undefined) return null; maps.push(x); }
      continue;
    }
    if (!(mine && u.id in mine)) {
      if (LIGHTS.has(u.id)) continue;
      // three.js's own, which alike() vouches for.
      if (u.id in LIB) continue;
    }
    if (!PLAIN.has(u.type)) return null;
    own.push(u);
  }
  return { own, maps };
}

const plainDepth = (m, o) => m.isMeshDepthMaterial === true && !o.customDepthMaterial && !m.map && !m.alphaMap && !m.displacementMap && !m.clipShadows && !m.wireframe && !(m.alphaTest > 0);
const plainBody = (m, o) => m === o.material && m.isMeshStandardMaterial === true && !m.isMeshPhysicalMaterial && !m.transparent && !m.wireframe && !m.uniformsGroups && m.onBeforeRender === THREE.Material.prototype.onBeforeRender;

// squad: players/squad.js's. scene: the one scene served.
export function createDirectPlayers({ renderer, scene, squad }) {
  const gl = renderer && renderer.getContext && renderer.getContext();
  if (!gl || !squad || !(squad.men instanceof Map) || !scene || !renderer.properties || !renderer.info || !Array.isArray(renderer.info.programs) ||
      typeof renderer.renderBufferDirect !== "function" || typeof renderer.render !== "function" || typeof renderer.setRenderTarget !== "function" ||
      typeof gl.bindVertexArray !== "function" || typeof gl.drawElements !== "function") throw new Error("direct: nothing to draw players with");
  const props = renderer.properties, info = renderer.info;
  const render = renderer.render;
  let direct = null, target = null;
  const stats = { led: 0, drawn: 0, learned: 0 };

  const known = new Map(); // mesh -> what is known of its player, or null for a stranger
  let shapes = new Map();  // geometry -> [{ P, vao, index, version, type, bytes }], as three.js keeps them
  let programs = new WeakMap();
  let on = true, broken = null, inside = false, depth = null, depthSeen = -1;

  // The run under way.
  const run = { live: false, shadow: false, camera: null, material: null, P: null, props: null, side: 0, receive: false, buffer: null, home: null, at: null, lead: null };

  function end() {
    if (run.at !== run.home) gl.bindVertexArray(run.home);
    run.live = false; run.at = run.home = null; run.camera = run.material = run.P = run.props = run.buffer = run.lead = null;
  }
  function fail(e) {
    if (broken) return;
    broken = e || new Error("direct: failed");
    try { end(); } catch { run.live = false; }
    console.warn("[gfx] direct: three.js draws every player again:", broken);
    forget();
  }

  function enter(me) {
    if (!me || !me.main || !me.skeleton || !me.root || !me.u || known.has(me.main)) return;
    const K = { me, sk: me.skeleton, mine: null, row: -1 };
    const entry = (shadow) => ({ K, shadow, of: null, P: null, list: null, own: null, from: null, maps: null, version: -1, leadVersion: -1 });
    known.set(me.main, entry(false));
    if (me.cast) known.set(me.cast, entry(true));
  }
  function gather() {
    for (const [o, E] of known) if (E && squad.men.get(E.K.me.id) !== E.K.me) known.delete(o);
    squad.men.forEach(enter);
  }

  function programOf(p) {
    let P = programs.get(p);
    if (P) return P;
    const U = p.getUniforms(), map = U && U.map;
    const ok = !!map && Array.isArray(U.seq) && String(p.cacheKey).includes(TAG) && !!map.bindMatrixInverse && Array.isArray(map.bindMatrixInverse.cache);
    P = { p, ok, seq: ok ? U.seq : [], unbind: ok ? map.bindMatrixInverse : null, bind: ok ? map.bindMatrix || null : null,
      view: ok ? map.modelViewMatrix || null : null, normal: ok ? map.normalMatrix || null : null, world: ok ? map.modelMatrix || null : null };
    programs.set(p, P);
    return P;
  }
  function depthProgram() {
    const all = info.programs;
    if (depth && depth.p.program !== undefined && depthSeen === all.length) return depth;
    depth = null; depthSeen = all.length;
    let n = 0;
    for (const p of all) if (p.name === DEPTH && String(p.cacheKey).includes(TAG)) { depth = p; n++; }
    if (n > 1) {
      const now = gl.getParameter(gl.CURRENT_PROGRAM);
      depth = all.find((p) => p.program === now && p.name === DEPTH) || null;
      depthSeen = -1;
    }
    depth = depth ? programOf(depth) : null;
    return depth;
  }

  const drop = (e) => { e.target.removeEventListener("dispose", drop); shapes.delete(e.target); };
  function forget() {
    for (const g of shapes.keys()) g.removeEventListener("dispose", drop);
    shapes = new Map(); programs = new WeakMap(); depth = null; depthSeen = -1;
    for (const E of known.values()) if (E) { E.of = E.P = null; E.K.mine = null; }
  }
  // Null until three.js has drawn `g` with this program and these indices.
  function shapeOf(g, P) {
    const list = shapes.get(g);
    if (list === undefined) return null;
    for (let i = 0; i < list.length; i++) {
      const S = list[i];
      if (S.P === P) return S.index === g.index && S.version === S.index.version ? S : null;
    }
    return null;
  }

  // What three.js bound and drew with, watched during one draw.
  let seenVao, seenType = 0, seenDraws = 0, bind0 = null, draw0 = null;
  function watchBind(v) { seenVao = v; return bind0.call(gl, v); }
  function watchDraw(mode, n, type, off) { seenType = type; seenDraws++; return draw0.call(gl, mode, n, type, off); }
  function learn(camera, within, g, material, o, group) {
    const hadBind = Object.hasOwn(gl, "bindVertexArray"), hadDraw = Object.hasOwn(gl, "drawElements");
    bind0 = gl.bindVertexArray; draw0 = gl.drawElements;
    seenVao = undefined; seenType = 0; seenDraws = 0;
    gl.bindVertexArray = watchBind; gl.drawElements = watchDraw;
    try { direct.call(renderer, camera, within, g, material, o, group); } finally {
      if (hadBind) gl.bindVertexArray = bind0; else delete gl.bindVertexArray;
      if (hadDraw) gl.drawElements = draw0; else delete gl.drawElements;
    }
  }
  function keep(g, P) {
    if (seenDraws !== 1 || !g.index) return null;
    const bytes = seenType === gl.UNSIGNED_INT ? 4 : seenType === gl.UNSIGNED_SHORT ? 2 : seenType === gl.UNSIGNED_BYTE ? 1 : 0;
    const vao = seenVao === undefined ? gl.getParameter(gl.VERTEX_ARRAY_BINDING) : seenVao;
    if (!bytes || !vao) return null;
    let list = shapes.get(g);
    if (!list) { shapes.set(g, (list = [])); g.addEventListener("dispose", drop); }
    for (let i = list.length - 1; i >= 0; i--) if (list[i].P === P || list[i].P.p.program === undefined) list.splice(i, 1);
    const S = { P, vao, index: g.index, version: g.index.version, type: seenType, bytes };
    list.push(S);
    stats.learned++;
    return S;
  }

  // The row of the shared table this player's bones are in, or -1.
  function rowOf(K) {
    const m = K.sk.boneMatrices;
    if (K.sk.boneTexture !== null || !m || m.byteLength === m.buffer.byteLength) return -1;
    const row = m.byteOffset / m.byteLength;
    return row === (row | 0) ? row : -1;
  }

  // three.js draws this player and the run starts after him.
  function lead(E, camera, within, g, material, o, group) {
    const K = E.K;
    let P = null, S = null;
    if (E.shadow) P = depth && depth.p.program !== undefined && depthSeen === info.programs.length ? depth : null;
    else { const q = props.get(material).currentProgram; P = q ? programOf(q) : null; }
    if (P) S = shapeOf(g, P);
    const r = g.drawRange;
    if (!g.index || !(Math.min(r.start + r.count, g.index.count) - Math.max(r.start, 0) > 0)) { direct.call(renderer, camera, within, g, material, o, group); return; }
    if (S) direct.call(renderer, camera, within, g, material, o, group);
    else learn(camera, within, g, material, o, group);
    try {
      const row = rowOf(K);
      if (row < 0) return;
      let q = null;
      if (E.shadow) P = depthProgram();
      else { q = props.get(material); P = q.currentProgram ? programOf(q.currentProgram) : null; }
      if (!P || !P.ok || P.unbind.cache[CORNER] !== row) return;
      if (S && S.P !== P) return;
      if (!S && !(S = keep(g, P))) return;
      K.mine = K.sk.boneMatrices; K.row = row;
      run.live = true; run.shadow = E.shadow; run.camera = camera; run.material = material; run.P = P; run.props = q;
      run.side = material.side; run.receive = o.receiveShadow; run.buffer = K.mine.buffer; run.home = run.at = S.vao; run.lead = E;
      stats.led++;
    } catch (e) { fail(e); }
  }

  // Fits a follower to the run's lead. False when three.js must draw him.
  function fit(E, material) {
    const q = props.get(material), L = run.props;
    if (q.currentProgram !== run.P.p || q.__version !== material.version || q.lightsStateVersion !== L.lightsStateVersion || q.envMap !== L.envMap ||
        q.fog !== L.fog || q.outputColorSpace !== L.outputColorSpace || q.toneMapping !== L.toneMapping || !q.uniforms || !L.uniforms) return false;
    if (E.of !== run.material || E.P !== run.P || E.list !== q.uniforms || E.version !== material.version || E.leadVersion !== run.material.version) {
      const sorted = alike(run.material, material) ? sortUniforms(run.P.seq, L.uniforms, q.uniforms, E.K.me.u) : null;
      E.of = run.material; E.P = run.P; E.list = q.uniforms; E.version = material.version; E.leadVersion = run.material.version;
      E.own = sorted && sorted.own; E.maps = sorted && sorted.maps;
      E.from = sorted && sorted.own.map((u) => q.uniforms[u.id]);
    }
    return E.own !== null;
  }
  function waiting(maps) {
    for (let i = 0; i < maps.length; i++) {
      const t = maps[i].value;
      if (t && t.version > 0 && !t.isRenderTargetTexture && !t.isExternalTexture && props.get(t).__version !== t.version) return true;
    }
    return false;
  }

  function follow(E, camera, g, material, o) {
    const K = E.K, P = run.P;
    if (E.shadow !== run.shadow || camera !== run.camera || E === run.lead) return false;
    const m = K.sk.boneMatrices;
    if (m !== K.mine || m.buffer !== run.buffer || K.sk.boneTexture !== null || !K.me.root.visible) return false;
    const S = shapeOf(g, P);
    if (S === null) return false;
    const unbind = o.bindMatrixInverse.elements;
    if (unbind[CORNER] !== 0 || o.receiveShadow !== run.receive || o.matrixWorld.determinantAffine() < 0) return false;
    if (E.shadow) { if (material !== run.material || material.side !== run.side) return false; }
    else if (!fit(E, material) || waiting(E.maps)) return false;

    const r = g.drawRange, start = Math.max(r.start, 0), n = Math.min(r.start + r.count, g.index.count) - start;
    if (n < 0 || n === Infinity) return false;
    if (P.bind) P.bind.setValue(gl, o.bindMatrix);
    unbind[CORNER] = K.row;
    try { P.unbind.setValue(gl, o.bindMatrixInverse); } finally { unbind[CORNER] = 0; }
    if (!E.shadow) {
      const own = E.own, from = E.from;
      for (let i = 0; i < own.length; i++) { const f = from[i]; if (f.needsUpdate !== false) own[i].setValue(gl, f.value); }
    }
    if (P.view) P.view.setValue(gl, o.modelViewMatrix);
    if (P.normal) P.normal.setValue(gl, o.normalMatrix);
    if (P.world) P.world.setValue(gl, o.matrixWorld);
    if (run.at !== S.vao) { gl.bindVertexArray(S.vao); run.at = S.vao; }
    gl.drawElements(gl.TRIANGLES, n, S.type, start * S.bytes);
    info.update(n, gl.TRIANGLES, 1);
    stats.drawn++;
    return true;
  }

  function draw(camera, within, g, material, o, group) {
    if (o.isSkinnedMesh !== true || group !== null || broken) {
      if (run.live) end();
      return direct.call(renderer, camera, within, g, material, o, group);
    }
    let E = known.get(o);
    if (E === undefined) { gather(); E = known.get(o); if (E === undefined) known.set(o, (E = null)); }
    if (E === null || (E.shadow ? within !== null || !plainDepth(material, o) : within !== scene || !plainBody(material, o))) {
      if (run.live) end();
      return direct.call(renderer, camera, within, g, material, o, group);
    }
    if (run.live) {
      try { if (follow(E, camera, g, material, o)) return; } catch (e) { fail(e); }
      end();
      if (broken) return direct.call(renderer, camera, within, g, material, o, group);
    }
    lead(E, camera, within, g, material, o, group);
  }

  function drawScene(what, camera) {
    if (run.live) end();
    if (inside) return render.call(renderer, what, camera);
    if (what !== scene || !on || broken || scene.overrideMaterial || !camera || !camera.isPerspectiveCamera ||
        (renderer.clippingPlanes && renderer.clippingPlanes.length) || renderer.localClippingEnabled || renderer.shadowMap.type === THREE.VSMShadowMap) return render.call(renderer, what, camera);
    // Only while the scene is drawn, so that whoever wrapped these before
    // finds his own in place when he lets go.
    direct = renderer.renderBufferDirect; target = renderer.setRenderTarget;
    renderer.renderBufferDirect = draw; renderer.setRenderTarget = aim;
    inside = true;
    try { return render.call(renderer, what, camera); } finally {
      inside = false;
      if (renderer.renderBufferDirect === draw) renderer.renderBufferDirect = direct;
      if (renderer.setRenderTarget === aim) renderer.setRenderTarget = target;
      if (run.live) end();
    }
  }
  function aim(to, face, level) {
    if (run.live) end();
    return target.call(renderer, to, face, level);
  }

  gather();
  renderer.render = drawScene;

  return {
    stats,
    get on() { return on && !broken; },
    set on(v) { on = !!v; },
    get broken() { return broken; },
    // Lets go of what was learned; the next frame learns it again.
    forget() { end(); forget(); },
    fail,
    dispose() {
      on = false;
      end(); forget(); known.clear();
      if (renderer.render === drawScene) renderer.render = render;
    },
  };
}
