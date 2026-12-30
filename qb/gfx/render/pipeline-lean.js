// What the frame pipeline (pipeline.js) draws with under `weight.lean`:
// smaller targets between the scene and the canvas, and lighter shaders
// over the same uniforms. pipeline.js still runs the passes in order.
import { THREE } from "./shared.js";
import { VERT, AO, LENS, FINAL } from "./pipeline-passes.js";
import { leanAo, LEAN_DOWN, LEAN_UP, leanLens, leanFinal } from "./pipeline-lean-passes.js";

// Scene pixels per occlusion texel, and per texel of the replay lens.
export const LEAN_POST = { ao: 3, lens: 3 };
// Seconds without a replay lens before its target is let go. Cuts within
// one replay keep it.
export const LENS_REST = 3;

const GAIN = 0.8, STEPS = 6, SUM = 3.7;
const chainSum = (n) => (1 - GAIN ** n) / (1 - GAIN);

// The bloom chain without its half-size first step. The step left out
// lends its weight to the first one kept. `last` is the gain of the last
// step up and `sum` what the chain then adds up to.
export function leanChain(n) {
  const lead = 1 + GAIN;
  return { last: (GAIN * GAIN) / lead, sum: n > 0 ? (chainSum(n + 1) / lead) * (SUM / chainSum(STEPS)) : SUM };
}

// How much more to sharpen a picture drawn at `kept` of the full one's
// side. Never past `most`, where the filter turns harsh.
export const leanSharp = (sharp, kept = 1, most = 1.05) => (kept < 1 ? Math.max(sharp, Math.min(most, sharp * (1 + Math.min(1, 4 * (1 - kept))))) : sharp);

// `full`: the pipeline's own passes { ao, down, up, copy, lens, fin }.
export function createLeanPost(full, rt) {
  const twins = new Map();
  const twin = (of, frag, more = {}) => {
    const m = new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: frag, uniforms: { ...of.uniforms, ...more }, depthTest: false, depthWrite: false, blending: of.blending, transparent: of.transparent });
    twins.set(of, m);
    return m;
  };
  const grid = { value: [3, 1] }, u = { value: new THREE.Vector3(1 / 3, 1.5, 1 / SUM) };
  twin(full.ao, leanAo(AO), { uGrid: grid });
  twin(full.down, LEAN_DOWN);
  twin(full.up, LEAN_UP);
  twin(full.copy, LEAN_UP);
  twin(full.lens, leanLens(LENS));
  twin(full.fin, leanFinal(FINAL), { uLean: u });
  const two = { format: THREE.RGFormat, type: THREE.HalfFloatType };

  let O = null, W = 1, H = 1, last = GAIN;
  const api = {
    on: false, warmed: false, localAt: 2,
    // Takes the choices in `o` (null for the full picture). Returns
    // whether the targets must be made again.
    set(o) {
      const next = o ? { ...LEAN_POST, ...o } : null;
      const again = !!next !== !!O || (!!next && (next.ao !== O.ao || next.lens !== O.lens));
      O = next; api.on = !!next;
      return again;
    },
    targets(w, h) {
      W = w; H = h;
      let aoA = null, aoB = null;
      if (O.ao > 0) {
        const aw = Math.max(1, Math.ceil(w / O.ao)), ah = Math.max(1, Math.ceil(h / O.ao));
        aoA = rt(aw, ah, two); aoB = rt(aw, ah, two);
        grid.value = [O.ao, O.ao >> 1];
        u.value.x = 1 / O.ao; u.value.y = (O.ao >> 1) + 0.5;
      }
      const mips = [];
      for (let i = 1, mw = w >> 2, mh = h >> 2; i < STEPS && mw > 4 && mh > 4; i++, mw >>= 1, mh >>= 1) mips.push(rt(mw, mh));
      api.localAt = Math.min(2, mips.length - 1);
      const m = mips[api.localAt];
      const c = leanChain(mips.length);
      last = c.last; u.value.z = 1 / c.sum;
      return { aoA, aoB, mips, local: m && rt(m.width, m.height) };
    },
    lensTarget: () => rt(Math.max(1, Math.round(W / O.lens)), Math.max(1, Math.round(H / O.lens)), { format: THREE.RGBAFormat, type: THREE.HalfFloatType }),
    pick: (m) => twins.get(m) || m,
    gain: (i) => (i === 1 ? last : GAIN),
    sharp: (s) => leanSharp(s, O.kept),
    dispose() { for (const m of twins.values()) m.dispose(); twins.clear(); },
  };
  return api;
}
