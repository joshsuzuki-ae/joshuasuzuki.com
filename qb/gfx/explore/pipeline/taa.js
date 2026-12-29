// three.js's TRAA with a different resolve: the history is read with a
// five-tap Catmull-Rom filter and clipped in tone-compressed space, so it
// stays sharp while the camera moves without throwing much of it away.
import { Fn, vec2, vec3, vec4, ivec2, float, uv, mix, max, floor, context, convertToTexture, safeHalfFloat } from "./tsl.js";
import TRAANode from "./vendor/addons/tsl/display/TRAANode.js";
import { haltonSequence } from "./vendor/addons/math/Halton.js";
import { clipAABB, sampleCurrentDepth } from "./vendor/addons/tsl/utils/TAAUtils.js";

const squash = (c) => c.div(max(c.r, max(c.g, c.b)).add(1));
const expand = (c) => c.div(max(max(c.r, max(c.g, c.b)), 0).oneMinus().max(1 / 512));

function catmull(tex, at, size) {
  const pos = at.mul(size), c = floor(pos.sub(0.5)).add(0.5).toConst(), f = pos.sub(c).toConst(), f2 = f.mul(f), f3 = f2.mul(f);
  const w0 = f2.sub(f3.add(f).mul(0.5)), w1 = f3.mul(1.5).sub(f2.mul(2.5)).add(1), w3 = f3.sub(f2).mul(0.5), w2 = float(1).sub(w0).sub(w1).sub(w3);
  const w12 = w1.add(w2).toConst();
  const t0 = c.sub(1).div(size).toConst(), t3 = c.add(2).div(size).toConst(), t12 = c.add(w2.div(w12)).div(size).toConst();
  const taps = [[vec2(t12.x, t0.y), w12.x.mul(w0.y)], [vec2(t0.x, t12.y), w0.x.mul(w12.y)], [t12, w12.x.mul(w12.y)], [vec2(t3.x, t12.y), w3.x.mul(w12.y)], [vec2(t12.x, t3.y), w12.x.mul(w3.y)]];
  const sum = taps.map(([q, w]) => tex.sample(q).rgb.mul(w)).reduce((a, b) => a.add(b));
  return max(sum.div(taps.map((t) => t[1]).reduce((a, b) => a.add(b))), vec3(0));
}

const OFFSETS = haltonSequence(2, 3, 32);

class TunedTAA extends TRAANode {
  // `jitter` narrows the sub-pixel spread, trading smoothness for sharpness.
  setViewOffset(width, height) {
    const j = this.tune.jitter ?? 1;
    super.setViewOffset(width, height);
    if (j === 1) return;
    const [x, y] = OFFSETS[this._jitterIndex], e = this.camera.projectionMatrix.elements, o = this._originalProjectionMatrix.elements;
    e[8] = o[8] - (2 * j * (x - 0.5)) / width;
    e[9] = o[9] + (2 * j * (y - 0.5)) / height;
    this.camera.projectionMatrixInverse.copy(this.camera.projectionMatrix).invert();
  }
  setup(builder) {
    const out = super.setup(builder);
    const { base = 0.08, moving = 0.16, gamma = 1.25, gammaMoving = 0.9 } = this.tune;
    this._resolveMaterial.contextNode = context(builder.getSharedContext());
    this._resolveMaterial.fragmentNode = Fn(() => {
      const p = uv(), isz = this.beautyNode.size(), size = vec2(isz).toConst(), at = p.mul(size).toConst();
      const d = sampleCurrentDepth(this.depthNode, at, this._cameraNearFar);
      const near = d.get("closestDepth"), h = this._reprojection.getHistoryUV(p, d.get("closestPositionTexel")).toConst();
      const prev = this._reprojection.getPreviousDepth(h, this._cameraNearFar);
      const ok = h.greaterThanEqual(0).all().and(h.lessThanEqual(1).all()).and(d.get("farthestDepth").sub(near).greaterThan(this.edgeDepthDiff).or(near.sub(prev).lessThanEqual(this.depthThreshold)));
      const cur = squash(safeHalfFloat(this.beautyNode.sample(p)).rgb).toConst();
      const m1 = vec3(0).toVar(), m2 = vec3(0).toVar(), top = ivec2(isz).sub(1);
      for (let x = -1; x <= 1; x++) for (let y = -1; y <= 1; y++) {
        const s = squash(safeHalfFloat(this.beautyNode.load(ivec2(at).add(ivec2(x, y)).clamp(ivec2(0), top))).rgb).toConst();
        m1.addAssign(s); m2.addAssign(s.mul(s));
      }
      const move = p.sub(h).mul(size).length().div(this.tune.span ?? 24).saturate().toConst();
      const mean = m1.div(9).toConst(), sd = m2.div(9).sub(mean.mul(mean)).max(0).sqrt().mul(mix(gamma, gammaMoving, move)).toConst();
      const hist = squash(catmull(this._historyTextureNode, h, size));
      const clipped = clipAABB(vec4(mean, 1), vec4(hist, 1), mean.sub(sd), mean.add(sd)).rgb;
      return vec4(expand(mix(clipped, cur, ok.select(mix(base, moving, move), float(1)))), 1);
    })();
    return out;
  }
}

export function tunedTAA(color, depth, vel, camera, tune = {}) {
  const t = new TunedTAA(convertToTexture(color), depth, vel, camera);
  t.tune = tune;
  t.useSubpixelCorrection = false;
  return t;
}
