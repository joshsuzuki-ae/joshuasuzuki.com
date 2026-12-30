// The post passes pipeline.js draws under `weight.lean`: eight where the
// full picture takes seventeen, on smaller targets. pipeline.js keeps the
// scene, the metering, the lens's focus and the final pass's settings.
import { THREE } from "./shared.js";
import { VERT, AO, LENS, FINAL } from "./pipeline-passes.js";
import { leanAo, LEAN_BLUR, LEAN_FIRST, LEAN_DOWN, LEAN_UP, leanLens, leanFinal } from "./pipeline-lean-passes.js";

// Scene pixels per occlusion texel, and per texel of the replay lens.
export const LEAN_POST = { ao: 4, lens: 2.5 };
// Seconds without a replay lens before its target is let go. Cuts within
// one replay keep it.
export const LENS_REST = 3;

const GAIN = 0.8, STEPS = 6, SUM = 3.7;
const chainSum = (n) => (1 - GAIN ** n) / (1 - GAIN);
// Shares of the full chain's weight that its steps 1, 3 and 5 carry here,
// fitted to the spread of all six.
const SHARE = [1.84, 1.27, 0.58];

// The bloom chain for a w x h scene: up to three steps, each a quarter of
// the one before. `at` is the full chain's step each stands for, `gain`
// what is added onto the first and `sum` what that adds up to.
export function leanChain(w, h) {
  const full = [];
  for (let i = 0, mw = Math.max(1, w >> 1), mh = Math.max(1, h >> 1); i < STEPS && mw > 4 && mh > 4; i++, mw >>= 1, mh >>= 1) full.push([mw, mh]);
  const n = full.length, steps = [];
  for (let at = 1; at < n; at = at + 1 === n - 1 ? n - 1 : at + 2) steps.push({ at, w: full[at][0], h: full[at][1] });
  if (!steps.length) return { steps, gain: [0, 0], sum: SUM };
  const share = steps.map((_, i) => SHARE[i]);
  // A chain cut short by a small window keeps the full one's balance.
  if (n < STEPS) {
    share.fill(0);
    for (let i = 0; i < n; i++) {
      let k = 0;
      while (k + 1 < steps.length && Math.abs(steps[k + 1].at - i) < Math.abs(steps[k].at - i)) k++;
      share[k] += GAIN ** i;
    }
  }
  const all = share.reduce((a, b) => a + b, 0);
  return { steps, gain: [(share[1] || 0) / share[0], (share[2] || 0) / share[0]], sum: (all / share[0]) * (SUM / chainSum(n)) };
}

// How much more to sharpen a picture drawn at `kept` of the full one's
// side. Never past `most`, where the filter turns harsh.
export const leanSharp = (sharp, kept = 1, most = 1.05) => (kept < 1 ? Math.max(sharp, Math.min(most, sharp * (1 + Math.min(1, 4 * (1 - kept))))) : sharp);

// Occlusion fades out for a camera high over the field that shows players
// small. `high`: yards up; `wide`: half the height of the view, in yards,
// where it meets the ground. The All-22 replay comes no closer than 8.5.
export const AO_FADE = { high: [7, 10], wide: [6.5, 8.5] };
const ramp = ([a, b], v) => { const t = Math.min(1, Math.max(0, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
export function aoShare(camera) {
  const m = camera.matrixWorld.elements, z = m[14], down = m[10];
  const high = ramp(AO_FADE.high, z);
  if (!(high > 0)) return 1;
  const e = camera.projectionMatrix.elements;
  const reach = Math.min(120, z / Math.max(down, 0.05));
  return 1 - high * ramp(AO_FADE.wide, reach / e[5]);
}

// `full`: the pipeline's own passes { ao, up, meter, lens, fin }.
// `draw(material, target)` and `rt(w, h, options)` are the pipeline's.
export function createLeanPost(full, rt, draw) {
  const twins = new Map(), made = [];
  const pass = (frag, uniforms, of = null) => {
    const m = new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: frag, uniforms, depthTest: false, depthWrite: false, ...(of ? { blending: of.blending, transparent: of.transparent } : {}) });
    made.push(m);
    return m;
  };
  const twin = (of, frag, more = {}) => { const m = pass(frag, { ...of.uniforms, ...more }, of); twins.set(of, m); return m; };
  const U = (value) => ({ value });
  const grid = U([4, 2]), u = U(new THREE.Vector3(1 / 4, 2.5, 1 / SUM));
  const aoP = twin(full.ao, leanAo(AO), { uGrid: grid });
  const blurP = pass(LEAN_BLUR, { tSrc: U(null) });
  const firstP = pass(LEAN_FIRST, { tSrc: U(null), uTexel: U(new THREE.Vector2()) });
  const downP = pass(LEAN_DOWN, { tSrc: U(null), uTexel: U(new THREE.Vector2()) });
  const upP = pass(LEAN_UP, { tMid: U(null), tWide: U(null), uMix: U(new THREE.Vector2()) }, full.up);
  const lensP = twin(full.lens, leanLens(LENS));
  const finP = twin(full.fin, leanFinal(FINAL), { uLean: u });
  const two = { format: THREE.RGFormat, type: THREE.HalfFloatType };

  let O = null, W = 1, H = 1, aoA = null, aoB = null, mips = [], at = [], share = 1;
  const api = {
    on: false, warmed: false,
    // Takes the choices in `o` (null for the full picture). Returns
    // whether the targets must be made again.
    set(o) {
      const next = o ? { ...LEAN_POST, ...o } : null;
      const again = !!next !== !!O || (!!next && (next.ao !== O.ao || next.lens !== O.lens));
      O = next; api.on = !!next;
      return again;
    },
    // The targets for a w x h scene, which the pipeline frees. `local` is
    // one of `mips`, left as it was drawn.
    targets(w, h) {
      W = w; H = h; aoA = aoB = null;
      if (O.ao > 0) {
        const aw = Math.max(1, Math.ceil(w / O.ao)), ah = Math.max(1, Math.ceil(h / O.ao));
        aoA = rt(aw, ah, two); aoB = rt(aw, ah, two);
        grid.value = [O.ao, O.ao >> 1];
        u.value.x = 1 / O.ao; u.value.y = (O.ao >> 1) + 0.5;
        blurP.uniforms.tSrc.value = aoA.texture;
      }
      const c = leanChain(w, h);
      mips = c.steps.map((s) => rt(s.w, s.h)); at = c.steps.map((s) => s.at);
      u.value.z = 1 / c.sum;
      upP.uniforms.tMid.value = mips[1] ? mips[1].texture : null;
      upP.uniforms.tWide.value = (mips[2] || mips[1] || { texture: null }).texture;
      upP.uniforms.uMix.value.set(c.gain[0], c.gain[1]);
      // (The pipeline reads the blurred occlusion from its `aoA`.)
      return { aoA: aoB, aoB: aoA, mips, local: mips[Math.min(1, mips.length - 1)] };
    },
    // What to compile ahead: [into targets, onto the canvas].
    passes: (bloom) => [[aoP, blurP, ...(bloom ? [firstP, downP, upP, full.meter] : []), lensP], finP],
    // Draws occlusion. The pipeline has set the uniforms it shares.
    ao(camera) {
      share = aoA ? aoShare(camera) : 0;
      if (share <= 0.01) { share = 0; return; }
      draw(aoP, aoA);
      draw(blurP, aoB);
    },
    down(hdr) {
      let src = hdr;
      for (let i = 0; i < mips.length; i++) {
        const m = i ? downP : firstP, k = i && at[i] - at[i - 1] === 1 ? 0.5 : 1;
        m.uniforms.tSrc.value = src.texture; m.uniforms.uTexel.value.set(k / src.width, k / src.height);
        draw(m, mips[i]); src = mips[i];
      }
    },
    up() { if (mips.length > 1) draw(upP, mips[0]); },
    finish(f) { f.uAo.value *= share; f.uSharp.value = leanSharp(f.uSharp.value, O.kept); },
    lensTarget: () => rt(Math.max(1, Math.round(W / O.lens)), Math.max(1, Math.round(H / O.lens)), { format: THREE.RGBAFormat, type: THREE.HalfFloatType }),
    pick: (m) => twins.get(m) || m,
    dispose() { for (const m of made) m.dispose(); made.length = 0; twins.clear(); },
  };
  return api;
}
