// The post passes of the lighter picture (weight.lean). pipeline.js draws
// the scene and keeps the metering and the lens's focus; this runs what
// comes between the scene and the canvas, on smaller targets.
import { THREE } from "./shared.js";
import { VERT, AO, BLUR, DOWN, UP, LENS, FINAL } from "./pipeline-passes.js";
import { leanAo, LEAN_BLUR, LEAN_FIRST, LEAN_DOWN, LEAN_UP, leanLens, leanFinal } from "./pipeline-lean-passes.js";

// ao: scene pixels per occlusion texel (0 for none), taps, far, blur
//   ("two" passes or "one"), up ("exact", "quick", "plain")
// bloom: 2 starts the chain at half size as the full picture does, 4 at a
//   quarter; cheap: fewer taps in the chain
// edges, crisp: see leanFinal(); lens: texels per side divisor and taps
// meter: frames between readings of the exposure
// clear: clear each target before drawing over it
export const LEAN_POST = { ao: 3, taps: 8, far: 100, blur: "two", up: "quick", bloom: 4, cheap: true, edges: "full", crisp: 1, lens: 3, lensTaps: 8, meter: 4, clear: true, grain: 1 };

const GAIN = 0.8;
// What the full chain of `n` steps adds up to.
export const chainSum = (n) => (1 - GAIN ** n) / (1 - GAIN);

export function createLeanPost(renderer, { draw, rt, finU, proj }) {
  const V2 = () => new THREE.Vector2();
  const pass = (frag, uniforms, extra = {}) => {
    const u = {};
    for (const [k, v] of Object.entries(uniforms)) u[k] = { value: v };
    return new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: frag, uniforms: u, depthTest: false, depthWrite: false, ...extra });
  };
  const add = { blending: THREE.AdditiveBlending, transparent: true };
  const two = { format: THREE.RGFormat, type: THREE.HalfFloatType };
  const made = new Map();
  const cached = (key, make) => { if (!made.has(key)) made.set(key, make()); return made.get(key); };

  let O = null, W = 0, H = 0, hdr = null, key = "";
  let aoA = null, aoB = null, mips = [], local = null, lensT = null, localAt = 0, lastGain = GAIN;
  let P = {};
  let owed = 0, since = 0, idle = 0;

  const free = () => { [aoA, aoB, local, lensT, ...mips].forEach((t) => t && t.dispose()); aoA = aoB = local = lensT = null; mips = []; };
  const put = (m, to) => { if (O.clear) renderer.autoClear = true; draw(m, to); renderer.autoClear = false; };

  function materials(sum) {
    const m = {};
    if (O.ao) {
      m.ao = cached(`ao${O.ao},${O.taps},${O.far}`, () => pass(leanAo(AO, { step: O.ao, taps: O.taps, far: O.far }), { tDepth: null, uProj: proj, uTexel: V2(), uUp: new THREE.Vector4() }));
      m.blur = O.blur === "one" ? cached("blur1", () => pass(LEAN_BLUR, { tSrc: null, uStep: [1, 0] })) : cached("blur2", () => pass(BLUR, { tSrc: null, uStep: [1, 0] }));
    }
    const down = O.cheap ? LEAN_DOWN : DOWN, up = O.cheap ? LEAN_UP : UP, c = O.cheap ? "c" : "f";
    m.first = O.bloom === 4 ? cached("first", () => pass(LEAN_FIRST, { tSrc: null, uTexel: V2(), uFirst: 1 })) : cached("down0", () => pass(DOWN, { tSrc: null, uTexel: V2(), uFirst: 1 }));
    m.down = cached(`down${c}`, () => pass(down, { tSrc: null, uTexel: V2(), uFirst: 0 }));
    m.up = cached(`up${c}`, () => pass(up, { tSrc: null, uTexel: V2(), uGain: GAIN }, add));
    m.copy = cached(`copy${c}`, () => pass(up, { tSrc: null, uTexel: V2(), uGain: 1 }));
    if (O.lens) m.lens = cached(`lens${O.lensTaps}`, () => pass(O.lensTaps === 14 ? LENS : leanLens(LENS, O.lensTaps), { tColor: null, tDepth: null, uProj: proj, uTexel: V2(), uLens: new THREE.Vector4(), uMove: new THREE.Matrix4(), uShutter: 0 }));
    const fin = { ao: O.ao ? { step: O.ao, how: O.up } : false, sum, edges: O.edges, crisp: O.crisp };
    m.fin = cached(`fin${JSON.stringify(fin)}`, () => new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: leanFinal(FINAL, fin), uniforms: finU, depthTest: false, depthWrite: false }));
    return m;
  }

  return {
    get on() { return !!O; },
    get lens() { return P.lens || null; },
    // Takes over for the scene target `target`. Returns whether anything changed.
    same(o) { return (o ? JSON.stringify(o) : "") === key; },
    build(target, o) {
      free();
      key = o ? JSON.stringify(o) : "";
      O = o ? { ...LEAN_POST, ...o } : null;
      hdr = target; owed = since = idle = 0;
      if (!O) { P = {}; return; }
      W = target.width; H = target.height;
      if (O.ao) {
        const aw = Math.max(1, Math.ceil(W / O.ao)), ah = Math.max(1, Math.ceil(H / O.ao));
        aoA = rt(aw, ah, two); aoB = rt(aw, ah, two);
      }
      const skip = O.bloom === 4 ? 1 : 0;
      let mw = Math.max(1, W >> 1), mh = Math.max(1, H >> 1);
      if (skip) { mw >>= 1; mh >>= 1; }
      for (let i = skip; i < 6 && mw > 4 && mh > 4; i++, mw >>= 1, mh >>= 1) mips.push(rt(mw, mh));
      localAt = Math.min(3 - skip, mips.length - 1);
      const l = mips[localAt];
      local = l ? rt(l.width, l.height) : null;
      // The step left out lends its weight to the first one kept.
      const lead = skip ? 1 + GAIN : 1;
      lastGain = skip ? (GAIN * GAIN) / lead : GAIN;
      const sum = mips.length ? +((chainSum(mips.length + skip) / lead) * (3.7 / chainSum(6))).toFixed(4) : 3.7;
      P = materials(sum);
    },
    // Materials to compile ahead: [into a target, onto the canvas].
    passes() { return O ? [Object.entries(P).filter(([k]) => k !== "fin").map(([, m]) => m), P.fin] : [[], null]; },
    // Whether this frame meters, and over how long.
    due(dt, now) {
      owed += dt; since++;
      if (!now && since < O.meter) return -1;
      const t = owed; owed = since = 0;
      return t;
    },
    ao(camera) {
      if (!aoA) return;
      const u = P.ao.uniforms, m = camera.matrixWorldInverse.elements;
      u.tDepth.value = hdr.depthTexture; u.uTexel.value.set(1 / W, 1 / H);
      u.uUp.value.set(m[8], m[9], m[10], camera.matrixWorld.elements[14]);
      put(P.ao, aoA);
      const b = P.blur.uniforms;
      b.tSrc.value = aoA.texture; b.uStep.value = [1, 0]; put(P.blur, aoB);
      if (O.blur === "one") { [aoA, aoB] = [aoB, aoA]; return; }
      b.tSrc.value = aoB.texture; b.uStep.value = [0, 1]; put(P.blur, aoA);
    },
    get chained() { return mips.length > 0; },
    // `read(texture)` meters the smallest step.
    bloom(read) {
      let src = hdr;
      for (let i = 0; i < mips.length; i++) {
        const m = i ? P.down : P.first;
        m.uniforms.tSrc.value = src.texture; m.uniforms.uTexel.value.set(1 / src.width, 1 / src.height);
        put(m, mips[i]); src = mips[i];
      }
      P.copy.uniforms.tSrc.value = mips[localAt].texture; P.copy.uniforms.uTexel.value.set(1 / local.width, 1 / local.height);
      put(P.copy, local);
      if (read) read(mips[mips.length - 1].texture);
      for (let i = mips.length - 1; i > 0; i--) {
        const u = P.up.uniforms;
        u.tSrc.value = mips[i].texture; u.uTexel.value.set(1 / mips[i].width, 1 / mips[i].height);
        u.uGain.value = i === 1 ? lastGain : GAIN;
        draw(P.up, mips[i - 1]);
      }
    },
    lensDraw() {
      idle = 0;
      lensT ||= rt(Math.max(1, Math.round(W / O.lens)), Math.max(1, Math.round(H / O.lens)), { format: THREE.RGBAFormat, type: THREE.HalfFloatType });
      put(P.lens, lensT);
      return lensT.texture;
    },
    // Lets the lens's target go some seconds after the last replay.
    lensRest() { if (lensT && ++idle > 300) { lensT.dispose(); lensT = null; } },
    finish(u, bloom) {
      u.tAo.value = aoA ? aoA.texture : hdr.texture;
      u.tBloom.value = bloom ? mips[0].texture : hdr.texture;
      u.tLocal.value = bloom ? local.texture : hdr.texture;
      u.uFilm.value.w *= O.grain;
      if (O.sharp) u.uSharp.value *= O.sharp;
      put(P.fin, null);
    },
    // Bytes held in targets, for tests and reports.
    bytes(each) {
      const n = (t, b) => (t ? t.width * t.height * b : 0);
      return n(aoA, 4) + n(aoB, 4) + n(local, each) + n(lensT, 8) + mips.reduce((s, t) => s + n(t, each), 0);
    },
    dispose() { free(); for (const m of made.values()) m.dispose(); made.clear(); O = null; P = {}; key = ""; },
  };
}
