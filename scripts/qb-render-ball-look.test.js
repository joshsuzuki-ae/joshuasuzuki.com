"use strict";

// The look of the football in the new renderer (qb/gfx/football/look*.js).

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const load = (file) => import(pathToFileURL(path.join(__dirname, "..", "qb", file)).href);
const mods = Promise.all(["gfx/football/look.js", "gfx/football/look-tex.js", "gfx/football/look-mesh.js", "gfx/football/shape.js", "gfx/football/flight.js", "js/gameday/vendor/three.module.min.js", "gfx/weather/inputs.js"].map(load))
  .then(([look, tex, mesh, shape, flight, THREE, weather]) => ({ look, tex, mesh, shape, flight, THREE, weather }));

function stub(THREE, more = {}) {
  const made = [];
  return {
    made,
    U: { uSunCol: { value: new THREE.Vector3(7, 5.5, 4) }, uSkyAvg: { value: new THREE.Vector3(0.3, 0.4, 0.55) }, uSunDir: { value: new THREE.Vector3(0, 0, 1) } },
    std(p, o) { const m = new THREE.MeshStandardMaterial(p); made.push({ m, o }); return m; },
    ...more,
  };
}
const camAt = (THREE, x, y, z) => { const c = new THREE.PerspectiveCamera(50, 1.6, 0.05, 1000); c.position.set(x, y, z); return c; };
const state = (L, o) => JSON.stringify({
  u: Object.values(o.uniforms).filter((u) => u.value && !u.value.isTexture).map((u) => [].concat(u.value).map((v) => (v && v.toArray ? v.toArray() : v))),
  kids: L.group.children.map((c) => [c.visible, c.position.toArray(), c.quaternion.toArray(), c.scale.x, c.geometry.drawRange, Array.from(c.geometry.attributes.position.array.slice(0, 60))]),
});

test("the maps are made once, ahead of time, and fit the memory budget", async () => {
  const { look, tex, mesh } = await mods;
  const data = await look.loadBallLook({ aniso: 4 });
  assert.equal((await look.loadBallLook({ aniso: 4 })).tex, data.tex);
  assert.equal(data.aniso, 4);
  assert.equal(data.tex, tex.ballTextures());
  const { grain, hide } = data.tex;
  assert.equal(grain.data.length, grain.size * grain.size * 4);
  assert.equal(hide.data.length, hide.width * hide.height * 4);
  assert.ok(grain.mean > 0.4 && grain.mean < 0.8, `grain height ${grain.mean}`);
  assert.ok(grain.rough > 0.35 && grain.rough < 0.65, `grain roughness ${grain.rough}`);
  const s = mesh.ballShape();
  const geo = Object.values(s).reduce((n, a) => n + (a.byteLength || 0), 0);
  const bytes = ((grain.data.length + hide.data.length) * 4) / 3 + geo;
  assert.ok(bytes < 5e6, `${bytes} bytes`);
  // Broad marks nearly agree with the ball turned end for end.
  let diff = 0;
  const n = hide.width * hide.height;
  for (let i = 0; i < n; i++) diff += Math.abs(hide.data[i * 4] - hide.data[(n - 1 - i) * 4]);
  assert.ok(diff / n < 12, `mottling differs by ${diff / n}`);
});

test("the shape stays close to the outline hands are fitted to", async () => {
  const { mesh, shape } = await mods;
  const s = mesh.ballShape(), P = s.position, A = s.aSkin;
  assert.equal(s.ranges.length, 2);
  assert.ok(s.ranges[1].count < s.ranges[0].count / 2);
  let lo = 1, hi = -1, worst = 0, top = 0;
  for (let i = 0; i < P.length / 3; i++) {
    const x = P[i * 3], y = P[i * 3 + 1], z = P[i * 3 + 2], r = Math.hypot(x, z);
    assert.ok(Number.isFinite(r) && Number.isFinite(s.normal[i * 3]));
    if (A[i * 4 + 2] === 0) {
      lo = Math.min(lo, y); hi = Math.max(hi, y);
      if (Math.abs(y) < 0.48) worst = Math.max(worst, Math.abs(r - shape.profile(y)));
      if (Math.abs(y) < 0.4) assert.ok(s.normal[i * 3] * x + s.normal[i * 3 + 2] * z > 0, "normals face out");
    } else {
      assert.ok(x > 0.2, "laces on +X");
      top = Math.max(top, r - shape.profile(y));
    }
  }
  assert.ok(Math.abs(lo + 0.5) < 1e-6 && Math.abs(hi - 0.5) < 1e-6);
  assert.ok(worst < 0.015, `outline off by ${worst}`);
  assert.ok(top > 0.005 && top < 0.025, `laces stand ${top} proud`);
});

test("show places the ball, hides the trail and holds still on a held frame", async () => {
  const { look, flight, THREE } = await mods;
  const light = stub(THREE);
  const L = look.createBallLook(THREE, { light });
  const { o, m } = light.made[0];
  assert.equal(L.mesh.parent, L.group);
  assert.equal(L.mesh.name, "football");
  assert.equal(m.transparent, false);
  assert.equal(o.tag, "ball"); assert.equal(o.role, "ball"); assert.equal(o.weather, "own"); assert.equal(o.player, true);
  assert.notEqual(o.vision, false);
  for (const c of L.group.children) assert.equal(c.material.userData.weather, "own");

  const pose = flight.pose([1, 0.2, 0.1], [0, 0, 1]);
  L.show({ at: [1, 2, 3], pose, size: 0.4 });
  const dir = (x, y, z) => new THREE.Vector3(x, y, z).applyQuaternion(L.mesh.quaternion).toArray();
  assert.ok(flight.dot(dir(0, 1, 0), pose.nose) > 0.9999 && flight.dot(dir(1, 0, 0), pose.lace) > 0.9999);
  assert.deepEqual(L.mesh.position.toArray(), [1, 2, 3]);
  assert.deepEqual(L.mesh.scale.toArray(), [0.4, 0.4, 0.4]);

  const camera = camAt(THREE, 1, -15, 4);
  const f = { at: [1, 2, 3], pose, size: 0.4, smear: 0.2, vel: [22, 4, 2], dt: 1 / 60, camera, pxH: 1080, far: 1, eyes: 0, grip: 0, dirt: 0.3 };
  const line = { at: (k) => [1 - 2 * (1 - k), 2, 3], size: 0.4, camera, strength: 1 };
  const trail = L.group.getObjectByName("football-trail"), blur = L.group.getObjectByName("football-blur");
  L.show(f);
  assert.ok(o.uniforms.uFbSpin.value.z > 0.9, "help far off");
  assert.ok(blur.visible && !trail.visible);
  assert.ok(L.trail(line) && trail.visible && !blur.visible);
  const held = state(L, o);
  L.show({ ...f, dt: 0 });
  assert.equal(trail.visible, false);
  L.trail(line);
  assert.equal(state(L, o), held);
  assert.equal(L.trail({ ...line, strength: 0 }), false);

  L.show({ ...f, at: [1, -14.6, 4], size: 0.145, smear: 0, vel: null, far: 0, eyes: 1, grip: 1 });
  assert.equal(o.uniforms.uFbSpin.value.z, 0, "no help in the hand");
  assert.equal(o.uniforms.uFbSpin.value.y, 0, "raised laces up close");
  assert.equal(o.uniforms.uFbHold.value.y, 1);
  assert.equal(blur.visible, false);
  L.dispose();
});

test("setQuality changes no material, and disposing the material frees the maps", async () => {
  const { look, flight, THREE, mesh } = await mods;
  const light = stub(THREE);
  const L = look.createBallLook(THREE, { light, data: await look.loadBallLook() });
  const { o, m } = light.made[0];
  const kids = L.group.children.map((c) => [c, c.material, c.geometry, c.material.version]);
  const f = { at: [0, 0, 3], pose: flight.pose([1, 0, 0], [0, 0, 1]), size: 0.4, smear: 0.2, vel: [20, 0, 0], camera: camAt(THREE, 0, -3.5, 3), pxH: 1080, far: 1 };
  L.show(f);
  assert.equal(L.mesh.geometry.drawRange.start, 0);
  L.setQuality(2); L.show(f);
  assert.equal(L.mesh.geometry.drawRange.start, mesh.ballShape().ranges[1].start);
  assert.equal(o.uniforms.uFbSpin.value.w, 2);
  assert.equal(L.group.getObjectByName("football-blur").visible, false);
  L.setQuality(0);
  assert.equal(light.made.length, 1);
  assert.deepEqual(L.group.children.map((c) => [c, c.material, c.geometry, c.material.version]), kids);

  let freed = 0;
  for (const k of ["tFbGrain", "tFbHide"]) o.uniforms[k].value.addEventListener("dispose", () => freed++);
  // Nothing listens on the material, so its shader can be kept.
  assert.ok(!(m._listeners && m._listeners.dispose && m._listeners.dispose.length));
  L.mesh.geometry.dispose();
  assert.equal(freed, 2);
  L.dispose();
  assert.equal(freed, 2);
});

test("weather and newer lighting reach the material", async () => {
  const { look, THREE, weather } = await mods;
  const banks = [0, 1, 2, 3].map((i) => ({ dir: [0.6, 0, 0.8], at: [60, 0, 58], color: [1.5, 1.5, 1.6], key: i === 0, glint: 0.9 }));
  const wx = weather.createWeatherInputs({ active: true, relit: true, wet: 1, night: 1, ball: 1.4, banks });
  const light = stub(THREE);
  look.createBallLook(THREE, { light, wx }).dispose();
  const o = light.made[0].o;
  assert.ok(o.fPars.includes("#define WX_WET") && o.uniforms.uWxState);
  assert.ok(o.light.includes(wx.stdLight({ player: true, gloss: 0.6 })));
  assert.ok(Math.abs(o.uniforms.uFbLook.value.x - 1.4) < 1e-6);

  const v2 = stub(THREE, { version: 2, rig: { key: { ball: 0.7 }, ambient: 1, floods: { ball: 0.7 }, banks: [{ dir: [0, 0, 1], color: [1, 1, 1] }] }, glsl: "uniform vec3 uSunDir;" });
  const L = look.createBallLook(THREE, { light: v2, wx: weather.createWeatherInputs({ active: true, relit: true, snow: 1, rigged: true }) });
  assert.ok(v2.made[0].o.fPars.includes("#define FB_RIG") && v2.made[0].o.fPars.includes("#define FB_KEY 0.7000"));
  assert.ok(!o.fPars.includes("#define FB_RIG"));
  const hand = stub(THREE, { version: 2, rig: { apply: false, key: { ball: 1 }, banks: [] } });
  look.createBallLook(THREE, { light: hand }).dispose();
  assert.ok(!hand.made[0].o.fPars.includes("#define FB_RIG"), "hand-lit looks keep the older shading");
  assert.ok(v2.made[0].o.uniforms.uFbLevel.value.toArray().every((v) => v > 0 && Number.isFinite(v)));
  assert.ok(L.group.getObjectByName("football-trail").material.fragmentShader.includes("gxVision("));
  assert.ok(L.group.getObjectByName("football-trail").material.fragmentShader.includes("clamp(vUv.x, 0.0, 1.0)"), "no pow() of a negative at the trail's end");
  L.dispose();
});

test("in a page, maps nobody loaded ahead fill in after construction", async () => {
  const { look, tex, THREE } = await mods;
  (await look.loadBallLook()).onWorldGone();
  assert.equal(tex.texturesMade(), null);
  const light = stub(THREE);
  globalThis.document = {};
  let L;
  try { L = look.createBallLook(THREE, { light }); } finally { delete globalThis.document; }
  const grain = light.made[0].o.uniforms.tFbGrain.value, stand = grain.image.data;
  assert.equal(tex.texturesMade(), null, "nothing generated on the spot");
  await L.ready;
  assert.notEqual(grain.image.data, stand);
  assert.equal(grain.image.data, tex.texturesMade().grain.data);
  L.dispose();
});

test("help eases off after a catch, holds on a held frame and snaps on a cut", async () => {
  const { look, flight, THREE } = await mods;
  const light = stub(THREE);
  const L = look.createBallLook(THREE, { light });
  const cue = () => light.made[0].o.uniforms.uFbHold.value.w;
  const f = { at: [0, 0, 3], pose: flight.pose([1, 0, 0], [0, 0, 1]), size: 0.4, dt: 1 / 60, camera: camAt(THREE, 0, -15, 3), pxH: 1080, far: 1 };
  L.show(f);
  assert.equal(cue(), 1);
  const held = { ...f, far: 0, grip: 1 };
  L.show(held);
  const first = cue();
  assert.ok(first > 0.8 && first < 1, `eases off (${first})`);
  L.show({ ...held, dt: 0 });
  assert.equal(cue(), first);
  for (let i = 0; i < 20; i++) L.show(held);
  assert.equal(cue(), 0);
  L.show(f); L.show({ ...held, dt: 0 });
  assert.equal(cue(), 0, "a cut snaps");
  L.show(f); L.show({ ...held, at: [8, 0, 3] });
  assert.equal(cue(), 0, "a jump snaps");
  L.show(f); L.show({ ...held, dt: undefined });
  assert.equal(cue(), 0, "no dt snaps");
  L.dispose();
});

test("palms on the ball shade it; palms off it are ignored", async () => {
  const { look, flight, THREE } = await mods;
  const light = stub(THREE);
  const L = look.createBallLook(THREE, { light });
  const H = light.made[0].o.uniforms.uFbHand.value;
  const f = { at: [0, 0, 2], pose: flight.pose([1, 0, 0], [0, 0, 1]), size: 0.4, grip: 1, hands: [[0, 0, 1.88], [0, 1, 2]] };
  L.show(f);
  assert.ok(Math.abs(H[0].x + 0.3) < 1e-6 && H[0].w === 1);
  assert.equal(H[1].w, 0);
  L.show({ ...f, grip: 0 });
  assert.equal(H[0].w, 0);
  L.show({ ...f, hands: null });
  assert.equal(H[0].w, 0);
  L.dispose();
});

test("far off, marks keep their light in dim looks and the trail pales; up close the trail thins", async () => {
  const { look, flight, THREE, weather } = await mods;
  const make = (k, wx) => {
    const light = stub(THREE, { look: { exposure: 0.8 } });
    light.U.uSunCol.value.multiplyScalar(k); light.U.uSkyAvg.value.multiplyScalar(k);
    const L = look.createBallLook(THREE, { light, wx });
    return { L, u: light.made[0].o.uniforms, trail: L.group.getObjectByName("football-trail") };
  };
  const clear = make(1), dim = make(0.5);
  assert.deepEqual(clear.u.uFbGlow.value.toArray(), clear.u.uFbLevel.value.toArray());
  const held = dim.u.uFbGlow.value.x / dim.u.uFbLevel.value.x;
  assert.ok(held > 1.2 && held <= 1.6, `dim looks hold up (${held})`);

  const pose = flight.pose([1, 0, 0], [0, 0, 1]);
  const drawn = (b, away) => {
    const camera = camAt(THREE, 0, -away, 3);
    b.L.show({ at: [0, 0, 3], pose, size: 0.4, smear: 0.2, vel: [22, 0, 0], camera, pxH: 1080, far: 1 });
    assert.ok(b.L.trail({ at: (k) => [-2 * (1 - k), 0, 3], size: 0.4, camera, strength: 1 }));
    const U = b.trail.material.uniforms;
    return { core: U.uCore.value.w, glow: U.uCore.value.y, alpha: U.uSmear.value.x, soft: U.uSoft.value, span: -b.trail.geometry.attributes.position.array[0] };
  };
  const far = drawn(clear, 20), near = drawn(clear, 2);
  assert.ok(far.core > 0.5 && near.core === 0);
  assert.ok(near.alpha < far.alpha / 2 && near.soft > far.soft && near.span < far.span);

  const snow = make(1, weather.createWeatherInputs({ active: true, relit: true, snow: 1, ball: 1.3 }));
  assert.ok(drawn(snow, 20).glow < far.glow / 3, "a dark trail over snow");
  assert.ok(snow.u.uFbLook.value.z < clear.u.uFbLook.value.z);
  for (const b of [clear, dim, snow]) b.L.dispose();
});
