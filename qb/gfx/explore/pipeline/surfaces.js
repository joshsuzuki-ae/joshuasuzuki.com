// The prototype's GLSL material patches, rewritten in TSL. Each entry is
// keyed by the `tag` its factory passed to light.shade() and is built once
// per shader: `color` and `surface` run before lighting, `light` after.
import { FIELD_WIDTH as FW, CENTER_X, HASH_LEFT, HASH_RIGHT } from "../../render/shared.js";
import { GRASS } from "../../render/assets.js";
import {
  If, Loop, vec2, vec3, vec4, float, texture, uniform, uniformArray, attribute, varying, materialReference,
  positionWorld, cameraPosition, cameraViewMatrix, positionGeometry, normalGeometry, normalWorldGeometry,
  mix, max, min, abs, clamp, smoothstep, step, dot, fwidth, floor, cos, sin, exp, pow, normalize, length, diffuseColor, materialEmissive,
} from "./tsl.js";

const one = (x) => float(1).sub(x);
// Texture detail shift; temporal antialiasing usually wants a negative one.
let lodBias = 0;
export const setLodBias = (b) => (lodBias = b || 0);
const tex = (t, uv) => (lodBias ? texture(t, uv).bias(float(lodBias)) : texture(t, uv));
const dim = { color: () => diffuseColor.rgb.mulAssign(0.85) };

function built({ o }) {
  const fin = attribute("aFin", "vec4");
  return {
    color() {
      const w = positionWorld;
      const uvw = abs(normalWorldGeometry.z).greaterThan(0.6).select(w.xy, vec2(w.x.add(w.y), w.z));
      const g = texture(o.uniforms.tConc.value, uvw.div(3)).r.sub(0.5);
      const m = texture(o.uniforms.tN.value, uvw.div(41)).r.sub(0.5);
      diffuseColor.rgb.mulAssign(g.mul(0.9).add(m.mul(0.35)).mul(fin.z).add(1));
    },
    rough: fin.y,
    ao: fin.x,
    glow: () => diffuseColor.rgb.mul(fin.w).mul(8).add(materialEmissive),
    light(r) { r.directDiffuse.mulAssign(mix(1, fin.x, 0.45)); },
  };
}

function gear({ shared }) {
  const surf = attribute("aSurf", "vec3");
  const rest = varying(positionGeometry), restN = varying(normalGeometry);
  const cell = materialReference("gxCell", "vec4"), glove = materialReference("gxGlove", "color");
  return {
    color() {
      const base = mix(diffuseColor.rgb, glove, surf.z).toVar();
      const back = step(restN.z, 0);
      const q = vec2(mix(rest.x, rest.x.negate(), back).div(0.3).add(0.5), rest.y.sub(mix(1.47, 1.5, back)).div(0.3).add(0.5)).toVar();
      // Sampled outside the branch: derivatives need uniform control flow.
      const n = tex(shared.tNum, cell.xy.add(clamp(q, 0, 1).mul(cell.zw))).toVar();
      const on = surf.y.greaterThan(0.5).and(abs(restN.z).greaterThan(0.3)).and(min(q.x, q.y).greaterThan(0)).and(max(q.x, q.y).lessThan(1));
      diffuseColor.rgb.assign(mix(base, n.rgb, on.select(n.a, float(0))).mul(0.88));
    },
    rough: surf.x,
    light(r) { r.indirectSpecular.mulAssign(surf.x.lessThan(0.32).select(float(1.5), float(1))); },
  };
}

function body() {
  const along = attribute("aAlong", "float"), band = attribute("aBand", "vec2"), col = attribute("aBandCol", "vec3");
  return {
    color() {
      diffuseColor.rgb.assign(along.greaterThanEqual(band.x).and(along.lessThanEqual(band.y)).select(col, diffuseColor.rgb).mul(0.85));
    },
  };
}

const band = (d, w, px) => {
  const p = max(px, 1e-4), dd = float(d);
  return clamp(dd.add(w), p.mul(-0.5), p.mul(0.5)).sub(clamp(dd.sub(w), p.mul(-0.5), p.mul(0.5))).div(p);
};
const edge = (d, px) => clamp(float(d).div(max(px, 1e-4)).add(0.5), 0, 1);
const nearTo = (v, s) => v.sub(floor(v.div(s).add(0.5)).mul(s));

function turf({ shared }) {
  const { U, L } = shared;
  const T = (name, uv) => tex(U[name].value, uv);
  const lines = shared.lines, contact = shared.contact;
  const gp = positionWorld.xy.toVar();
  const foot = max(lodBias ? fwidth(gp).mul(2 ** lodBias) : fwidth(gp), vec2(1e-4)).toVar();
  const toCam = cameraPosition.sub(positionWorld);
  const dist = length(toCam).toVar();
  const view = toCam.div(dist).toVar();
  const nz1 = T("tNoise", gp.div(97)).toVar();
  const nz2 = T("tNoise", gp.div(23).add(0.37)).toVar();
  const u1 = gp.div(1.9).toVar();
  const u2 = vec2(gp.x.mul(0.8).add(gp.y.mul(0.6)), gp.x.mul(-0.6).add(gp.y.mul(0.8))).div(3.1).toVar();
  const sw = smoothstep(0.38, 0.62, nz2.g).toVar();
  const sc = mix(T("tGrass", u1).rgb, T("tGrass", u2).rgb, sw).div(vec3(...GRASS.mean)).toVar();
  const sn = mix(T("tGrassN", u1).rgb, T("tGrassN", u2).rgb, sw).toVar();
  const grain = clamp(dot(sc, vec3(0.333)).sub(1).mul(1.25).add(1), 0.2, 2.4).toVar();
  const far = smoothstep(12, 70, dist);
  const nz3 = T("tNoise", gp.div(7)).toVar();

  const grass = mix(vec3(0.058, 0.112, 0.03), vec3(0.075, 0.108, 0.028), smoothstep(0.45, 0.8, nz1.r).mul(0.6)).toVar();
  grass.mulAssign(nz1.g.mul(0.28).add(0.86).mul(nz2.r.mul(0.16).add(0.92)));
  grass.mulAssign(mix(1, nz3.b.mul(0.4).add(0.8), far.mul(0.5).add(0.25)));
  grass.mulAssign(mix(vec3(grain), clamp(sc, 0.2, 2.4), 0.45));

  const inX = min(gp.x, float(FW).sub(gp.x)).toVar();
  const inY = min(gp.y, float(100).sub(gp.y)).toVar();
  const inF = min(inX, min(gp.y.add(10), float(110).sub(gp.y))).toVar();
  const bpx = abs(inX.sub(inF)).lessThan(1e-3).select(foot.x, foot.y).toVar();
  const onField = edge(inF, bpx).toVar();
  const stripe = clamp(cos(gp.y.sub(2.5).mul(Math.PI / 5)).mul(6), -1, 1);
  const cross2 = clamp(sin(gp.x.mul(Math.PI / 5.333)).mul(5), -1, 1);
  const lay = stripe.mul(view.y.mul(0.55).add(0.45));
  grass.mulAssign(onField.mul(lay.mul(0.16).add(cross2.mul(0.03))).add(1));
  const off = abs(gp.x.sub(CENTER_X)).toVar();
  const mid = one(smoothstep(2, 9, off));
  const side = one(smoothstep(1, 4.5, abs(off.sub(CENTER_X + 6)))).mul(one(smoothstep(18, 24, abs(gp.y.sub(50)))));
  const wear = clamp(max(mid.mul(0.55), side.mul(0.6)).mul(nz2.g.mul(0.9).add(nz1.r.mul(0.5)).add(nz3.b.mul(0.4)).sub(0.45)), 0, 1);
  grass.assign(mix(grass, vec3(0.11, 0.105, 0.05).mul(grain), wear.mul(0.45)).mul(mix(0.82, 1, onField)));

  const mk = T("tMarks", vec2(gp.x.div(FW), gp.y.add(10).div(120))).rgb.mul(onField).toVar();
  mk.assign(mix(mk, smoothstep(vec3(0.3), vec3(0.7), mk), one(smoothstep(0.01, 0.04, max(foot.x, foot.y)))));
  const zone = edge(inY.negate(), foot.y).mul(onField);
  const paintG = mix(1, grain, 0.7).toVar();
  const alb = mix(grass, shared.zone.mul(paintG).mul(nz2.r.mul(0.1).add(0.95)), zone).toVar();
  alb.assign(mix(alb, shared.edgeC.mul(paintG), mk.b));
  alb.assign(mix(alb, shared.text.mul(paintG), mk.g));
  const lw = 0.065, d5 = nearTo(gp.y, 5).toVar(), d1 = nearTo(gp.y, 1);
  const field = step(0.5, inY).mul(edge(inX.sub(0.11), foot.x)).toVar();
  const hx = min(abs(gp.x.sub(HASH_LEFT)), abs(gp.x.sub(HASH_RIGHT))).toVar();
  const hs = max(band(hx, 0.333, foot.x), band(inX.sub(0.44), 0.333, foot.x));
  const ln = band(d5, lw, foot.y).mul(field).toVar();
  ln.assign(max(ln, band(inY.add(0.05), 0.11, foot.y).mul(onField)));
  ln.assign(max(ln, hs.mul(band(d1, lw, foot.y)).mul(field)));
  ln.assign(max(ln, band(hx, lw, foot.x).mul(band(d5, 0.35, foot.y)).mul(field)));
  ln.assign(max(ln, band(gp.x.sub(CENTER_X), 0.5, foot.x).mul(band(inY.sub(2), lw, foot.y)).mul(onField)));
  ln.assign(max(ln, mk.r));
  ln.assign(max(ln, band(inF.add(1), 1, bpx)));
  const paint = ln.mul(clamp(grain.sub(1).mul(0.25).add(0.94), 0, 1));
  alb.assign(mix(alb, vec3(0.62, 0.62, 0.6).mul(mix(1, grain, 0.4)).mul(nz2.b.mul(0.08).add(0.94)), paint));
  const dash = band(inX.add(4), 0.06, foot.x).mul(band(nearTo(gp.y, 1.5), 0.4, foot.y)).mul(step(abs(gp.y.sub(50)), 25));
  alb.assign(mix(alb, vec3(0.7, 0.5, 0.05), dash.mul(0.85)));

  const occ = float(1).toVar();
  Loop(22, ({ i }) => {
    const c = contact.element(i).toVar();
    const cd = gp.sub(c.xy);
    If(c.z.greaterThan(0), () => { occ.mulAssign(one(exp(dot(cd, cd).div(c.z.mul(c.z)).mul(-2.5)).mul(0.6))); });
  });
  const tn = sn.rg.mul(2).sub(1).mul(mix(1.1, 0.5, ln));
  return {
    color() { diffuseColor.rgb.assign(alb); },
    rough: mix(0.92, 0.8, ln),
    ao: mix(1, clamp(sn.b.div(GRASS.ao), 0.5, 1.3), 0.6).mul(occ),
    normal: normalize(cameraViewMatrix.mul(vec4(normalize(vec3(tn, 1)), 0)).xyz),
    light(r, sun) {
      r.directDiffuse.mulAssign(mix(1, occ, 0.35));
      r.directSpecular.mulAssign(0.12);
      r.indirectSpecular.mulAssign(0.18);
      const gr = pow(one(view.z.saturate()), 4).toVar();
      r.indirectDiffuse.addAssign(diffuseColor.rgb.mul(L.skyAvg).mul(gr).mul(0.5));
      r.directDiffuse.addAssign(diffuseColor.rgb.mul(L.sunCol).mul(sun.mul(0.05)).mul(gr).mul(dot(view.xy.negate(), normalize(L.sunDir.xy)).saturate()));
      If(lines.z.greaterThan(0.5), () => {
        const inside = edge(inX, foot.x).mul(one(ln.mul(0.3))).mul(0.85);
        const lit = clamp(dot(r.directDiffuse.add(r.indirectDiffuse), vec3(0.33)).mul(1.2).add(0.55), 0, 1.3).toVar();
        const a = band(gp.y.sub(lines.x), 0.14, foot.y).mul(inside).toVar();
        r.directDiffuse.mulAssign(one(a));
        r.indirectDiffuse.assign(r.indirectDiffuse.mul(one(a)).add(shared.losC.mul(a).mul(lit)));
        const b = band(gp.y.sub(lines.y), 0.14, foot.y).mul(inside).mul(step(0.5, lines.w)).toVar();
        r.directDiffuse.mulAssign(one(b));
        r.indirectDiffuse.assign(r.indirectDiffuse.mul(one(b)).add(shared.gainC.mul(b).mul(lit)));
      });
    },
  };
}
turf.init = (U, L) => ({
  U, L,
  lines: uniform(U.uLines.value), contact: uniformArray(U.uContact.value),
  zone: uniform(U.uZone.value), text: uniform(U.uText.value), edgeC: uniform(U.uEdge.value),
  losC: uniform(U.uLosC.value), gainC: uniform(U.uGainC.value),
});
gear.init = (U) => ({ tNum: U.tNum.value });
gear.each = (m, U) => { m.gxCell = U.uCell.value; m.gxGlove = U.uGlove.value; };

export const SURFACES = { built, gear, turf, body, player: () => dim, helmet: () => dim };
