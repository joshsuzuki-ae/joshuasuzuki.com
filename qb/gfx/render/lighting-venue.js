// Fitting the light to the stadium it falls on.
import { THREE, CENTER_X, MID_Y } from "./shared.js";
import { standsAfter, crowdLift, flagLight } from "./lighting-stands.js";
import { venueFor, measure, fitFor } from "./lighting-venue-fit.js";

// Clear daylight only: relit weather and night bring light of their own.
const daylight = (look) => !!look && !look.rig && look.stageSun !== false && !(look.weather && look.weather.relit) && Number.isFinite(look.shadeElev);

// A resolved look as it should be for the home team of `theme`. May return
// a changed copy, with `setup` and `build` of its own (see looks/index.js)
// wrapped around any the look has. Called for every look world.js builds.
export function venueLook(look, theme) {
  if (!daylight(look)) return look;
  const venue = venueFor(theme);
  if (!venue) return look;
  const wrap = (inner) => async (ctx) => {
    fit(ctx);
    return inner ? inner(ctx) : null;
  };
  const out = { ...look, venue, build: wrap(look.build) };
  // A setup may hand back a build of its own.
  if (look.setup) out.setup = async (ctx) => {
    const more = await look.setup(ctx);
    return more && more.build && !more.rig ? { ...more, build: wrap(more.build) } : more;
  };
  return out;
}

const SLOTS = {
  bowl: ["uGxTune", 0], stands: ["uGxTune", 2], standsSun: ["uGxTune", 3], standsWarm: ["uGxForm", 1],
  crowd: ["uGxForm2", 2], ends: ["uGxForm2", 3], lean: ["uGxForm3", 0], model: ["uGxForm3", 1],
};
const fitted = new WeakSet();

// Sets one build's light for the stadium that stands in it.
function fit(ctx) {
  const { light, parts, settings } = ctx || {};
  const U = light && light.U, st = parts && parts.stadium;
  if (!U || !U.uGxVenue || !st || !st.venue || fitted.has(U)) return;
  fitted.add(U);
  const look = light.look || {};
  const F = fitFor(measure(st), look);
  for (const [k, s] of Object.entries(F.tune)) {
    const [u, i] = SLOTS[k] || [];
    if (u && U[u]) U[u].value.setComponent(i, U[u].value.getComponent(i) * s);
  }
  U.uGxVenue.value.set(...F.venue);
  U.uGxVenue2.value.set(...F.venue2);
  if (settings && Number.isFinite(settings.exposure)) settings.exposure *= F.exposure;
}

// More for one build (see `extend` in lighting.js). The GLSL is the same
// for every stadium; only uniforms differ.
export function venueExt(ctx) {
  const { look, rig, T } = ctx || {};
  if (!look || !look.venue || !rig || rig.given || !rig.stadiumShadow || rig.floodlit || !(T && T.stands > 0)) return null;
  const uniforms = { uGxVenue: { value: new THREE.Vector4(0, 0, 0, 0) }, uGxVenue2: { value: new THREE.Vector4(0, 0, 0, 0) } };
  return {
    uniforms,
    // After the material's own light, which adds daylight through roofs.
    post: (o, role, tag) => (role === "stands" ? standsAfter(o, tag) : ""),
    edit(sh, tag, m) {
      if (!m || !m.isShaderMaterial || typeof sh.vertexShader !== "string") return;
      const was = sh.vertexShader;
      sh.vertexShader = tag === "stadium-flags" ? flagLight(was) : crowdLift(was);
      if (sh.vertexShader !== was) for (const u of ["uGxTune", "uGxForm", "uGxForm2", "uGxForm3"]) if (ctx.U && ctx.U[u]) sh.uniforms[u] ||= ctx.U[u];
    },
  };
}

// The elevation the stadium casts its shade from, in radians. `shadeClear`
// is the share of the field that shade must leave in sun: a taller venue
// casts from higher still. A lower one, fitted to its venue, casts from
// nearer the sun's own height, so the shade the look means to keep shows.
export function castElev(look, scene, cam) {
  if (!(look.shadeClear > 0)) return look.shadeElev;
  const share = Math.min(look.shadeClear, 1);
  const [need, enough] = clearElevs(scene, cam, look.yaw, [share, Math.min(share + 0.07, 0.99)]);
  // Past 12 degrees more, shade in the stands stops matching their light.
  if (need > look.shadeElev) return Math.min(need, look.shadeElev + 0.21);
  if (need === null || !look.venue || !Number.isFinite(look.elev) || look.elev >= look.shadeElev || enough >= look.shadeElev) return look.shadeElev;
  // A look that wants nearly all the field in sun keeps its cast.
  const want = Math.min(1, Math.max(0, (0.93 - share) / 0.1));
  return look.shadeElev + (Math.max(enough, look.elev) - look.shadeElev) * want;
}

// The elevation from which `share` of the playing field sees the sun over
// whatever casts into `cam`'s layer, on the bearing `yaw`. Returns null
// where no caster's triangles can be read. A thin mast shades a few spots
// and so moves the answer little.
export const clearElev = (scene, cam, yaw, share) => clearElevs(scene, cam, yaw, [share])[0];

function clearElevs(scene, cam, yaw, shares) {
  const CELL = 2, R = 200, N = (2 * R) / CELL, LOW = 8, WIDE = 60;
  const cx = Math.cos(yaw), cy = Math.sin(yaw);
  let top = null;
  const put = (u, v, z) => {
    const i = Math.floor((u + R) / CELL), j = Math.floor((v + R) / CELL);
    if (i >= 0 && i < N && j >= 0 && j < N && z > top[j * N + i]) top[j * N + i] = z;
  };
  scene.updateMatrixWorld();
  scene.traverseVisible((o) => {
    const g = o.geometry, P = g && g.attributes && g.attributes.position;
    if (!o.isMesh || !P || !o.layers.test(cam.layers) || o.isSkinnedMesh || o.isInstancedMesh || g.isInstancedBufferGeometry) return;
    if (P.isInterleavedBufferAttribute || P.normalized || !P.array || P.array.length < P.count * 3 || P.itemSize !== 3) return;
    if (!g.boundingSphere) g.computeBoundingSphere();
    if (!g.boundingSphere || g.boundingSphere.radius < 30) return;
    const I = g.index ? g.index.array : null;
    if (g.index && !I) return;
    const e = o.matrixWorld.elements, a = P.array, Q = new Float32Array(P.count * 3);
    for (let i = 0; i < P.count * 3; i += 3) {
      const x = e[0] * a[i] + e[4] * a[i + 1] + e[8] * a[i + 2] + e[12] - CENTER_X, y = e[1] * a[i] + e[5] * a[i + 1] + e[9] * a[i + 2] + e[13] - MID_Y;
      Q[i] = x * cx + y * cy; Q[i + 1] = y * cx - x * cy; Q[i + 2] = e[2] * a[i] + e[6] * a[i + 1] + e[10] * a[i + 2] + e[14];
    }
    top ||= new Float32Array(N * N);
    const range = g.drawRange || { start: 0, count: Infinity };
    const end = Math.min(I ? I.length : P.count, range.start + range.count);
    for (let t = range.start; t + 2 < end; t += 3) {
      const p = (I ? I[t] : t) * 3, q = (I ? I[t + 1] : t + 1) * 3, r = (I ? I[t + 2] : t + 2) * 3;
      const u0 = Q[p], v0 = Q[p + 1], z0 = Q[p + 2], u1 = Q[q], v1 = Q[q + 1], z1 = Q[q + 2], u2 = Q[r], v2 = Q[r + 1], z2 = Q[r + 2];
      // Low things and anything beside the field's line to the sun shade none of it.
      if (!(Math.max(z0, z1, z2) > LOW) || Math.max(u0, u1, u2) < -WIDE || Math.min(v0, v1, v2) > WIDE || Math.max(v0, v1, v2) < -WIDE) continue;
      const du1 = u1 - u0, dv1 = v1 - v0, dz1 = z1 - z0, du2 = u2 - u0, dv2 = v2 - v0, dz2 = z2 - z0;
      const n = Math.min(150, Math.ceil(Math.max(Math.abs(du1), Math.abs(dv1), Math.abs(du2), Math.abs(dv2), Math.abs(du2 - du1), Math.abs(dv2 - dv1)) / CELL));
      if (n <= 1) { put((u0 + u1 + u2) / 3, (v0 + v1 + v2) / 3, Math.max(z0, z1, z2)); continue; }
      for (let i = 0; i <= n; i++) for (let j = 0; j <= n - i; j++) {
        const s = i / n, w = j / n;
        put(u0 + du1 * s + du2 * w, v0 + dv1 * s + dv2 * w, z0 + dz1 * s + dz2 * w);
      }
    }
  });
  if (!top) return shares.map(() => null);
  // For each spot on the field, the steepest rise to anything sunward.
  const need = [];
  for (let x = -25; x <= 25; x += 2.5) for (let y = -48; y <= 48; y += 4) {
    const u = x * cx + y * cy, v = y * cx - x * cy, row = Math.floor((v + R) / CELL) * N;
    let most = 0;
    for (let i = Math.floor((u + R) / CELL) + 1; i < N; i++) {
      const z = top[row + i];
      if (z > LOW) most = Math.max(most, z / ((i + 0.5) * CELL - R - u));
    }
    need.push(most);
  }
  need.sort((p, q) => p - q);
  return shares.map((share) => Math.atan(need[Math.min(need.length - 1, Math.max(0, Math.floor(share * need.length)))]));
}
