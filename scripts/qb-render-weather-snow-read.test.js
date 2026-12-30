"use strict";

// Reading the ball and white uniforms over floodlit snow.

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const load = (file) => import(pathToFileURL(path.join(__dirname, "..", "qb", file)).href);
const mods = Promise.all(["gfx/football/look.js", "gfx/football/flight.js", "js/gameday/vendor/three.module.min.js", "gfx/weather/inputs.js", "gfx/weather/turf.js", "gfx/turf/contact.js", "gfx/turf/ground.js"].map(load))
  .then(([look, flight, THREE, weather, turf, contact, ground]) => ({ look, flight, THREE, weather, turf, contact, ground }));

const snow = (m, night) => m.weather.createWeatherInputs({ id: "snow", kind: "snow", active: true, relit: true, snow: 1, overcast: 1, night, ball: 1.3 });

function ball(m, wx) {
  const { THREE } = m;
  let o;
  const light = {
    look: { exposure: 0.8 },
    U: { uSunCol: { value: new THREE.Vector3(2.5, 2.5, 2.4) }, uSkyAvg: { value: new THREE.Vector3(0.16, 0.17, 0.21) }, uSunDir: { value: new THREE.Vector3(0, 0, 1) } },
    std(p, opts) { o = opts; return new THREE.MeshStandardMaterial(p); },
  };
  const L = m.look.createBallLook(THREE, { light, wx });
  const trail = L.group.getObjectByName("football-trail").material.uniforms;
  const pose = m.flight.pose([1, 0, 0], [0, 0, 1]);
  const seen = (z, tune) => {
    const camera = new THREE.PerspectiveCamera(50, 1.6, 0.05, 1000);
    camera.position.set(0, -25, z);
    L.show({ at: [0, 0, 3], pose, size: 0.4, smear: 0.2, vel: [22, 0, 0], camera, pxH: 1080, far: 1, tune });
    assert.ok(L.trail({ at: (k) => [-2 * (1 - k), 0, 3], size: 0.4, camera, strength: 1, tune }));
    const u = o.uniforms;
    return { over: u.uFbOver ? u.uFbOver.value : 0, rim: u.uFbLook.value.z, lift: u.uFbLook.value.y, core: trail.uCore.value.y, body: trail.uBody.value.y };
  };
  return { L, o, seen };
}

for (const [name, night] of [["night", 1], ["dusk", 0.8]]) {
  test(`${name} snow: the ball and trail go dark from above only`, async () => {
    const m = await mods;
    const b = ball(m, snow(m, night));
    assert.match(b.o.post, /outgoingLight/);
    assert.match(b.o.fPars, /uniform float uFbOver;/);
    const eye = b.seen(3.2), high = b.seen(14);
    assert.equal(eye.over, 0);
    assert.ok(high.over > 0.9);
    assert.ok(high.rim < eye.rim && high.lift < eye.lift);
    assert.ok(high.core < eye.core / 3 && high.body < eye.body);
    assert.deepEqual(b.seen(3.2), eye, "the eye view comes back unchanged");
    const kick = b.seen(14, { gain: 1 });
    assert.equal(kick.over, 0, "kicks keep their own look");
    assert.equal(kick.core, eye.core);
    b.L.dispose();
  });

  test(`${name} snow: calmer cover and wider shade around players`, async () => {
    const m = await mods;
    const W = m.turf.turfWeather(snow(m, night));
    assert.match(W.cover, /tCalm/);
    assert.match(m.ground.groundBody(W), /tAround/);
    const touch = m.contact.createContact(26.67);
    m.contact.part({ W, touch });
    touch.set([{ x: 26, y: 40 }], 1);
    touch.paint(new m.THREE.Scene(), 26, 40, false);
    const { data, width } = touch.map.image;
    const at = (x) => data[(Math.floor((40 - touch.box.y) * touch.box.z * width) * width + Math.floor((x - touch.box.x) * touch.box.z * width)) * 2];
    assert.ok(at(26) > 160 && at(27.5) > 0);
  });
}

test("day snow and clear nights keep their ball and shade", async () => {
  const m = await mods;
  for (const wx of [snow(m, 0), m.weather.createWeatherInputs({ id: "night", active: true, relit: true, night: 1 })]) {
    const b = ball(m, wx);
    assert.equal(b.o.post, undefined);
    assert.equal(b.seen(14).core, b.seen(3.2).core);
    b.L.dispose();
    const W = m.turf.turfWeather(wx);
    assert.doesNotMatch(W.cover, /tCalm/);
    assert.deepEqual(m.contact.hooks(W), {});
  }
});
