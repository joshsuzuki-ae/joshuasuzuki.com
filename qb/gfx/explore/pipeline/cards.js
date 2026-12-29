// The prototype's spectator cards in TSL, on the same instanced geometry.
import * as THREE from "./gpu.js";
import {
  Fn, vec2, vec3, vec4, float, uniform, texture, attribute, varying, mix, max, pow, dot, sqrt, sin, abs, atan, floor, clamp, smoothstep,
  log2, dFdx, dFdy, fwidth, normalize, cameraPosition, positionGeometry, positionLocal, positionPrevious, renderGroup, screenCoordinate, interleavedGradientNoise,
} from "./tsl.js";

// `dither`: without MSAA (temporal antialiasing), coverage becomes a
// per-frame dither that the temporal filter resolves.
export function adoptCards(crowd, light, { dither = false, hide = null } = {}) {
  const src = crowd.mesh.material.uniforms;
  const time = uniform(0).setGroup(renderGroup), cheer = uniform(0).setGroup(renderGroup);
  const A = attribute("iA", "vec4"), B = attribute("iB", "vec4");
  const S = attribute("iS", "vec3"), P = attribute("iP", "vec3"), K = attribute("iK", "vec3"), O = attribute("iO", "float");
  const pos = positionGeometry;
  const toCam = normalize(vec3(cameraPosition.xy.sub(A.xy), 0).add(vec3(1e-4, 0, 0)));
  const right = vec3(toCam.y.negate(), toCam.x, 0);
  const seed = B.z;
  const up = B.x.notEqual(B.y).and(cheer.greaterThan(seed.mul(0.9).add(0.08)));
  const upF = up.select(float(1), float(0));
  const pose = mix(B.x, B.y, upF);
  const rel0 = atan(toCam.y, toCam.x).sub(A.w);
  const rel = atan(sin(rel0), rel0.cos()).negate();
  const flip = rel.greaterThan(0.8).and(rel.lessThan(1.6)).select(float(-1), float(1));
  const r = rel.mul(flip);
  const view = r.lessThan(-0.62).select(float(0), r.lessThan(-0.07).select(float(1), r.lessThan(0.47).select(float(2), float(3))));
  const cell = pose.mul(4).add(view);
  const h = B.w.mul(2.35), w = h.mul(128 / 224);
  const bob = mix(sin(time.mul(seed.add(0.8)).add(seed.mul(90))).mul(0.025), abs(sin(time.mul(seed.mul(3).add(5)).add(seed.mul(50)))).mul(0.16), upF);
  const sway = sin(time.mul(seed.mul(0.8).add(0.6)).add(seed.mul(30))).mul(0.04).mul(pos.y);
  const p = A.xyz.add(right.mul(pos.x.mul(w).add(sway))).add(vec3(0, 0, pos.y.mul(h).sub(B.w.mul(0.06)).add(bob)));
  const uu = pos.x.mul(flip).add(0.5);
  const row = floor(cell.div(8).add(0.01));
  const vC = varying(vec2(cell.sub(row.mul(8)), row).add(vec2(uu, pos.y.oneMinus())).div(vec2(8, 12)));
  const sit = B.x.lessThan(3.5).and(up.not()).select(float(1), float(0));
  const vLit = varying(vec4(light.bakedVertex(A.xyz.add(vec3(0, 0, 1.3))), O, pos.y, sit));
  const sd = light.L.sunDir;
  const vL = varying(vec3(dot(sd, right).mul(flip), sd.z, dot(sd, toCam)));
  const vS = varying(S), vP = varying(P), vK = varying(K), vW = varying(positionLocal);
  const atlas = src.tAtlas.value;

  class Card extends THREE.MeshBasicNodeMaterial {
    // Without this the velocity pass reads the untransformed quad.
    setupPosition(b) { const r = super.setupPosition(b); positionPrevious.assign(positionLocal); return r; }
  }
  const m = new Card({ side: THREE.DoubleSide, fog: false, alphaToCoverage: !dither });
  m.name = "cards";
  m.positionNode = hide ? hide.select(A.xyz, p) : p;
  m.colorNode = Fn(() => {
    const a = texture(atlas, vC).rgb.toVar();
    const tc = vC.mul(vec2(1024, 2688));
    const dx = dFdx(tc), dy = dFdy(tc);
    const lod = max(0, log2(max(dot(dx, dx), dot(dy, dy))).mul(0.5));
    const cov = a.b.mul(lod.mul(0.4).add(1));
    const alpha = clamp(cov.sub(0.45).div(max(fwidth(cov), 0.05)).add(0.5), 0, 1).toVar();
    const mm = texture(atlas, vC.add(vec2(0, 0.5))).rgb.toVar();
    if (dither) alpha.lessThan(interleavedGradientNoise(floor(screenCoordinate.xy).add(light.frameNoise.mul(5.588238))).mul(0.9).add(0.05)).discard();
    else alpha.lessThan(0.05).discard();
    const nxy = a.rg.mul(2).sub(1);
    const n = vec3(nxy, sqrt(max(0, float(1).sub(dot(nxy, nxy))))).toVar();
    const alb0 = vS.mul(mm.g).add(vP.mul(mm.b)).add(vK.mul(max(0, float(1).sub(mm.g).sub(mm.b))));
    const low = mix(0.4, 1, smoothstep(0.15, mix(0.6, 0.4, vLit.w), vLit.z)).toVar();
    const alb = mix(alb0, vec3(dot(alb0, vec3(0.3, 0.59, 0.11))), 0.12);
    const nl = dot(n, vL).mul(0.85).add(0.15).saturate();
    const back = pow(n.z.oneMinus(), 2).mul(vL.z.negate().saturate());
    const direct = light.L.sunCol.mul(vLit.x).mul(nl.mul(mix(0.55, 1, low)).add(back.mul(0.3))).mul(0.3183);
    const amb = light.L.skyAvg.mul(vLit.y).mul(n.y.mul(0.35).add(0.85)).mul(1.15);
    return vec4(light.air(alb.mul(mm.r.mul(low)).mul(direct.add(amb)), vW), dither ? 1 : alpha);
  })();
  crowd.mesh.material = m;
  return { mesh: crowd.mesh, count: crowd.count, update(now, c) { time.value = now; cheer.value = c; } };
}
