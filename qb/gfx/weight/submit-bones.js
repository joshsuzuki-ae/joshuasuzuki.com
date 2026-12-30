// Sends the bones of every player (players/squad.js) to the GPU in one
// upload. three.js gives each skeleton a small texture of its own, and
// each of those uploads costs the driver about as much as a large one.
//
// Here each skeleton writes its matrices into one row of a shared table.
// The players are drawn as before, from their own geometry and with their
// own materials; only where the vertex shader reads bones changes. Which
// row a draw reads travels in a corner of `bindMatrixInverse` that is
// always zero; three.js sets that matrix anew for every skinned draw.
import { THREE } from "../render/shared.js";

export const TAG = "|submit-bones";
const CHUNK = "#include <skinning_pars_vertex>";
const CORNER = 3; // [0][3] of a matrix, zero in any affine one
const FIRST = 24; // rows the table starts with
const MOST = 48;  // as many players as the squad holds

// three.js's own bone textures are square and this table never is, so a
// program with this in it draws both kinds.
export const SHARED_SKINNING = /* glsl */ `
#ifdef USE_SKINNING

	uniform mat4 bindMatrix;
	uniform mat4 bindMatrixInverse;

	uniform highp sampler2D boneTexture;

	mat4 sbUnbind() {
		ivec2 size = textureSize( boneTexture, 0 );
		mat4 m = bindMatrixInverse;
		if ( size.x != size.y ) m[ 0 ][ 3 ] = 0.0;
		return m;
	}

	mat4 getBoneMatrix( const in float i ) {

		ivec2 size = textureSize( boneTexture, 0 );
		int j = int( i ) * 4;
		int x = size.x == size.y ? j % size.x : j;
		int y = size.x == size.y ? j / size.x : int( bindMatrixInverse[ 0 ][ 3 ] );
		vec4 v1 = texelFetch( boneTexture, ivec2( x, y ), 0 );
		vec4 v2 = texelFetch( boneTexture, ivec2( x + 1, y ), 0 );
		vec4 v3 = texelFetch( boneTexture, ivec2( x + 2, y ), 0 );
		vec4 v4 = texelFetch( boneTexture, ivec2( x + 3, y ), 0 );

		return mat4( v1, v2, v3, v4 );

	}

	#define bindMatrixInverse sbUnbind()

#endif
`;

// The vertex shader reading the shared table, or null when it has no
// place for it.
export function sharedSkinning(src) {
  return typeof src === "string" && src.includes(CHUNK) ? src.replace(CHUNK, () => SHARED_SKINNING) : null;
}

// Copies `n` values from `at` of `now` into `was` where they differ.
// Returns whether any did.
export function carry(now, was, at, n) {
  const end = at + n;
  let i = at;
  while (i < end && now[i] === was[i]) i++;
  if (i === end) return false;
  for (; i < end; i++) was[i] = now[i];
  return true;
}

const plainDepth = (m, o) => m.isMeshDepthMaterial === true && !o.customDepthMaterial && !m.map && !m.alphaMap && !m.displacementMap && !m.clipShadows && !m.wireframe && !(m.alphaTest > 0);

// squad: players/squad.js's. bones: how many each skeleton has.
export function createSharedBones({ renderer, squad, bones }) {
  if (!squad || !(squad.men instanceof Map) || !squad.group || typeof renderer.renderBufferDirect !== "function" || !renderer.properties || !renderer.info) throw new Error("submit: no players to share bones");
  const width = bones * 4, stride = width * 4;
  if (!(width > 0)) throw new Error("submit: no bones");

  // The rows live in one array of full size; the texture holds the first `rows`.
  const data = new Float32Array(stride * MOST), now = new Int32Array(data.buffer), was = new Int32Array(data.length);
  let rows = 0, table = null;
  const size = (n) => {
    if (table) table.dispose();
    rows = n === width ? n + 1 : n;
    table = new THREE.DataTexture(data.subarray(0, rows * stride), width, rows, THREE.RGBAFormat, THREE.FloatType);
    table.needsUpdate = true;
  };
  size(FIRST);

  const depth = new THREE.MeshDepthMaterial();
  depth.name = "submit-bones";

  const stats = { sent: 0, kept: 0, drawn: 0, alone: 0 };
  const known = new Map(), list = [], strangers = new WeakSet(), patched = new Map(), taken = new Uint8Array(MOST);
  const checked = new WeakSet();
  let on = true, broken = null, pass = -1, due = false;

  function patch(m) {
    if (!m || !m.isMaterial || Array.isArray(m)) return false;
    const P = patched.get(m);
    if (P) return P.ok;
    if (m.isRawShaderMaterial || m.isNodeMaterial) return false;
    const before = m.onBeforeCompile, key = m.customProgramCacheKey;
    const Q = {
      ok: true, before: Object.hasOwn(m, "onBeforeCompile") ? before : null, key: Object.hasOwn(m, "customProgramCacheKey") ? key : null,
      compile(sh, r) {
        before.call(m, sh, r);
        if (broken) return;
        const src = sharedSkinning(sh.vertexShader);
        if (src === null) { Q.ok = false; fail(new Error("submit: unknown skinning")); } else sh.vertexShader = src;
      },
      name: () => (broken ? key.call(m) : key.call(m) + TAG),
    };
    patched.set(m, Q);
    m.onBeforeCompile = Q.compile;
    m.customProgramCacheKey = Q.name;
    m.needsUpdate = true;
    return true;
  }
  function unpatch() {
    for (const [m, Q] of patched) {
      if (m.onBeforeCompile === Q.compile) { if (Q.before) m.onBeforeCompile = Q.before; else delete m.onBeforeCompile; }
      if (m.customProgramCacheKey === Q.name) { if (Q.key) m.customProgramCacheKey = Q.key; else delete m.customProgramCacheKey; }
      m.needsUpdate = true;
    }
    patched.clear();
  }

  function enter(me) {
    const sk = me.skeleton;
    if (!sk || known.has(sk) || strangers.has(sk)) return;
    const meshes = [me.main, me.cast, me.visor].filter(Boolean);
    const row = taken.indexOf(0);
    if (!me.root || !me.main || !sk.bones || sk.bones.length !== bones || !(sk.boneMatrices instanceof Float32Array) || row < 0 ||
        meshes.some((o) => !o.isSkinnedMesh || o.skeleton !== sk)) { strangers.add(sk); return; }
    if (row >= rows) size(Math.min(MOST, rows * 2));
    taken[row] = 1;
    const at = row * stride, mine = data.subarray(at, at + stride);
    mine.set(sk.boneMatrices.subarray(0, stride));
    sk.dispose();
    sk.boneMatrices = mine;
    const E = { me, sk, row, at, mine, pass: -1, own: null, seen: -1, had: Object.hasOwn(sk, "update") ? sk.update : null, update: null };
    // three.js works out the bones of those in view before it draws.
    const update = sk.update, info = renderer.info.render;
    sk.update = E.update = function () { E.seen = info.frame; return update.call(sk); };
    known.set(sk, E); list.push(E);
    patch(me.main.material);
    if (me.visor) patch(me.visor.material);
  }
  function leave(E) {
    const { sk } = E;
    known.delete(sk); list.splice(list.indexOf(E), 1);
    if (sk.update === E.update) { if (E.had) sk.update = E.had; else delete sk.update; }
    taken[E.row] = 0;
    if (E.own) {
      E.own.image.data.set(E.mine);
      E.own.needsUpdate = true;
      sk.boneMatrices = E.own.image.data; sk.boneTexture = E.own;
      E.own = null;
    } else if (sk.boneMatrices === E.mine) sk.boneMatrices = E.mine.slice();
  }
  function gather() {
    for (let i = list.length - 1; i >= 0; i--) {
      const E = list[i];
      if (E.sk.boneMatrices !== E.mine || E.sk.boneTexture) { strangers.add(E.sk); leave(E); }
      else if (squad.men.get(E.me.id) !== E.me) leave(E);
    }
    if (squad.men.size !== list.length) squad.men.forEach(enter);
  }

  function write(E, frame) {
    E.pass = frame;
    if (E.seen !== frame) E.sk.update();
    if (carry(now, was, E.at, stride)) due = true;
  }
  function send() {
    if (due) { due = false; table.needsUpdate = true; stats.sent++; } else stats.kept++;
  }
  // The shadow pass works out bones one player at a time, so all are
  // worked out here before the first is drawn.
  function fill(frame) {
    pass = frame;
    gather();
    for (let i = 0; i < list.length; i++) if (list[i].me.root.visible) write(list[i], frame);
    send();
  }

  function fail(e) {
    if (broken) return;
    broken = e || new Error("submit: failed");
    console.warn("[gfx] submit: each player sends his own bones again:", broken);
    stop();
  }
  function stop() {
    while (list.length) leave(list[list.length - 1]);
    unpatch();
  }

  const direct = renderer.renderBufferDirect;
  // A draw the shared way cannot serve: this player's own texture.
  function alone(E, camera, within, g, material, object, group) {
    const { sk } = E;
    stats.alone++;
    if (!E.own) {
      sk.computeBoneTexture();
      E.own = sk.boneTexture;
      sk.boneMatrices = E.mine;
    } else { E.own.image.data.set(E.mine); E.own.needsUpdate = true; }
    sk.boneTexture = E.own;
    try { return direct.call(renderer, camera, within, g, material, object, group); } finally { sk.boneTexture = null; }
  }

  function draw(camera, within, g, material, object, group) {
    if (object.isSkinnedMesh !== true || !on || broken) return direct.call(renderer, camera, within, g, material, object, group);
    const sk = object.skeleton;
    let E = known.get(sk);
    if (E === undefined) {
      if (!sk || strangers.has(sk)) return direct.call(renderer, camera, within, g, material, object, group);
      try { gather(); squad.men.forEach(enter); } catch (e) { fail(e); }
      E = known.get(sk);
      if (E === undefined) { strangers.add(sk); return direct.call(renderer, camera, within, g, material, object, group); }
    }

    let use = material;
    const unbind = object.bindMatrixInverse.elements;
    try {
      if (within === null) {
        if (plainDepth(material, object)) { depth.side = material.side; use = depth; } else use = null;
      } else if (material !== object.material || !patch(material)) use = null;
      if (unbind[CORNER] !== 0) use = null;
      if (use) {
        const frame = renderer.info.render.frame;
        if (pass !== frame) fill(frame);
        if (E.pass !== frame) { write(E, frame); send(); }
      }
    } catch (e) { fail(e); }
    if (broken) return direct.call(renderer, camera, within, g, material, object, group);
    if (!use) return alone(E, camera, within, g, material, object, group);
    if (known.get(sk) !== E) return direct.call(renderer, camera, within, g, material, object, group);

    sk.boneTexture = table; unbind[CORNER] = E.row;
    try { direct.call(renderer, camera, within, g, use, object, group); } finally { sk.boneTexture = null; unbind[CORNER] = 0; }
    if (!broken) {
      const p = renderer.properties.get(use).currentProgram;
      if (p && checked.has(p)) { stats.drawn++; return; }
      if (p && String(p.cacheKey).includes(TAG)) { checked.add(p); stats.drawn++; return; }
      fail(new Error("submit: a player's program was changed elsewhere"));
    }
    return direct.call(renderer, camera, within, g, material, object, group);
  }

  // Ahead of the world's compiling, so that no program is made twice.
  patch(depth);
  squad.group.traverse((o) => { if (o.isSkinnedMesh && o.layers.mask & 1) patch(o.material); });
  gather();
  renderer.renderBufferDirect = draw;

  return {
    stats, materials: [depth], buffer: data.buffer,
    get on() { return on && !broken; },
    set on(v) {
      if (!!v === on || broken) return;
      on = !!v; pass = -1;
      if (on) gather(); else while (list.length) leave(list[list.length - 1]);
    },
    get broken() { return broken; },
    get players() { return known.size; },
    // Bytes this holds, on the GPU and beside it.
    get bytes() { return data.byteLength + was.byteLength + rows * stride * 4; },
    // The materials whose programs this changed.
    patched: () => [...patched.keys()],
    fail,
    dispose() {
      on = false;
      if (!broken) broken = new Error("submit: disposed");
      if (renderer.renderBufferDirect === draw) renderer.renderBufferDirect = direct;
      while (list.length) leave(list[list.length - 1]);
      // Programs stay with their materials, which the build frees.
      patched.clear();
      table.dispose();
    },
  };
}
