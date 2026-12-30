// The stadium's fixed signs (qb/gfx/stadium/signs.js).
import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const signs = await import(pathToFileURL(path.join(root, "qb/gfx/stadium/signs.js")).href);

test("ribbons of any length keep their proportions", () => {
  let i = 0;
  for (let k = 0.02; k < 6; k += 0.013) {
    const run = signs.ribbonRun(k, () => i++);
    assert.ok(Math.abs(run.reduce((s, r) => s + r.share, 0) - 1) < 1e-9);
    for (const { share, uv } of run) {
      const drawn = (uv[2] - uv[0]) * 2.01, stretch = (share * k) / drawn;
      assert.ok(drawn < 0.03 || (stretch > 0.8 && stretch < (drawn < 0.1 ? 1.75 : 1.45)), `a ribbon ${k.toFixed(2)} long stretches ${stretch.toFixed(2)}`);
    }
  }
});

test("short ribbons in a row show different words", () => {
  let i = 0;
  const seen = new Set();
  for (let n = 0; n < 8; n++) seen.add(signs.ribbonRun(1 / 3, () => i++)[0].uv.join());
  assert.equal(seen.size, 8);
});

const load = (f) => import(pathToFileURL(path.join(root, "qb", f)).href);
const [{ palette, L: lum }, { padRun }, { stirSigns, signMaterial }, { KINDS }, teams, { THREE }] = await Promise.all(
  ["gfx/stadium/sign-kit.js", "gfx/stadium/sign-parts.js", "gfx/stadium/sign-shade.js", "gfx/stadium/sign-art.js", "js/render/teams.js", "gfx/render/shared.js"].map(load));

test("the atlas keeps its groups, shapes and counts", () => {
  const want = { ribbon: [16, 10], pad: [512 / 96, 8], hero: [2, 2], wing: [0.6, 4], banner: [0.5, 6], mural: [1.5, 2], ad: [2, 4], sign: [4, 12], num: [2, 8], crest: [16, 2] };
  for (const [name, [a, n]] of Object.entries(want)) {
    assert.ok(Math.abs(signs.aspect(name) - a) < 1e-9, name);
    assert.ok(signs.count(name) >= n, name);
  }
  assert.equal(signs.SIGN.home, 0);
  assert.equal(signs.SIGN.lounge, 11);
});

test("wall padding of any length keeps its proportions", () => {
  let i = 0;
  for (let k = 0.25; k < 8; k += 0.037) {
    const run = padRun(k, () => i++ % 8, () => 2);
    assert.ok(Math.abs(run.reduce((s, r) => s + r.share, 0) - 1) < 1e-9);
    for (const { share, uv } of run) {
      const drawn = (uv[2] - uv[0]) * 2048 / 507, stretch = (share * k) / drawn;
      assert.ok(k < 0.875 ? stretch > 0.6 && stretch < 1.5 : stretch > 0.87 && stretch < 1.13, `padding ${k.toFixed(2)} long stretches ${stretch.toFixed(2)}`);
    }
  }
});

const bare = (said) => {
  const ok = (...a) => assert.ok(a.every(Number.isFinite), `bad number in ${a}`);
  const grad = (...a) => { ok(...a); return { addColorStop(o, c) { assert.ok(o >= 0 && o <= 1 && /^#|^rgb/.test(c) && !/NaN|undefined/.test(c), `stop ${o} ${c}`); } }; };
  const g = {
    font: "", measureText(s) { return { width: String(s).length * parseFloat(/(\d+(?:\.\d+)?)px/.exec(this.font)[1]) * 0.5 }; },
    fillText(s, x, y) { ok(x, y); said.push(s); }, fillRect: ok, moveTo: ok, lineTo: ok, rect: ok, translate: ok,
    arc(...a) { ok(...a); assert.ok(a[2] >= 0); }, createLinearGradient: grad, createRadialGradient: grad,
    beginPath() {}, closePath() {}, fill() {}, stroke() {}, clip() {}, save() {}, restore() {},
  };
  globalThis.document = { createElement: () => ({ getContext: () => g }) };
};

test("every kind of venue paints on a bare canvas", () => {
  const said = [];
  bare(said);
  for (const kind of [...KINDS, undefined]) for (const team of ["KC", "LV", "NO", "DEN", "NYJ"]) {
    const t = signs.createSigns(teams.resolveTheme({ team, opponent: "GB" }), { seed: 7 + team.length, style: 1, kind, variant: team === "LV" || team === "NO" ? 1 : 0, venue: "TEST FIELD" });
    assert.ok(t.image.width <= 2048 && t.image.height <= 1280);
  }
  assert.ok(said.includes("TEST FIELD"));
  assert.ok(!said.some((s) => /undefined|NaN|null/.test(s)));
  delete globalThis.document;
});

test("screens quiet down while the ball is live and answer a home score", () => {
  const st = new THREE.Vector4(0, 0, 1, 0);
  let o;
  signMaterial({ std: (p, opts) => ((o = opts), {}) }, new THREE.Texture(), { U: { uSt: { value: st } }, venue: { kind: "halo" } });
  assert.equal(o.tag, "stadium-signs");
  const m = o.uniforms.uSg.value;
  const run = (L, n = 30) => { for (let i = 0; i < n; i++) stirSigns(st, { now: 5, dt: 0.1, cut: false, calm: true, since: 1, ...L }); };
  run({ phase: "presnap" });
  const idle = m.x;
  run({ phase: "live" });
  assert.ok(m.x - idle < idle * 0.5);
  assert.equal(st.z, 0);
  assert.equal(m.z, 0);
  run({ phase: "dead", won: { home: true, size: 1 } }, 1);
  assert.ok(m.z > 0 && m.z < 0.5, "eases in");
  run({ phase: "dead", won: { home: true, size: 1 } }, 3);
  assert.equal(m.z, 1, "fully in well before First Person cuts away");
  run({ phase: "dead", won: { home: true, size: 1 } });
  assert.equal(m.z, 1);
  assert.ok(st.y > 0.4 && st.y <= 0.5);
  run({ phase: "presnap" });
  assert.equal(m.z, 0);
});

test("a replay celebrates at its end and holds still when paused", () => {
  const st = new THREE.Vector4(0, 0, 1, 0);
  let o;
  signMaterial({ std: (p, opts) => ((o = opts), {}) }, new THREE.Texture(), { U: { uSt: { value: st } }, venue: { kind: "halo" } });
  const m = o.uniforms.uSg.value;
  const run = (L, n = 10) => { for (let i = 0; i < n; i++) stirSigns(st, { now: 5, dt: 0.1, cut: false, calm: true, since: 0.5, ...L }); };
  const tape = (L, n) => run({ replay: true, length: 5, won: null, outcome: null, ...L }, n);
  run({ phase: "dead", won: { home: true, size: 0.75 } });
  tape({ phase: "dead", t: 5, cut: true }, 1);
  assert.equal(m.z, 1, "carried into the hold that opens the replay");
  tape({ phase: "live", t: 0, cut: true }, 1);
  assert.equal(m.z, 0);
  tape({ phase: "yac", t: 3 });
  assert.equal(m.z, 0);
  tape({ phase: "yac", t: 4.5 });
  assert.equal(m.z, 1, "on again as the tape ends");
  const held = m.toArray();
  tape({ phase: "dead", t: 5, paused: true });
  assert.deepEqual(m.toArray(), held);
  run({ phase: "presnap" });
  tape({ phase: "dead", t: 5, cut: true }, 1);
  assert.equal(m.z, 0, "forgotten by the next play");
  run({ replay: true, phase: "dead", outcome: { home: true, size: 1 }, cut: true }, 1);
  assert.equal(m.z, 1, "a replay that kept its result");
  run({ replay: true, phase: "dead", outcome: { home: false, size: 1 }, cut: true }, 1);
  assert.equal(m.z, 0);
});

test("celebrations leave out calls to the defense", () => {
  const said = [];
  bare(said);
  const theme = teams.resolveTheme({ team: "KC", opponent: "GB" });
  for (const kind of KINDS) for (let seed = 1; seed <= 12; seed++) signs.createSigns(theme, { seed, kind });
  const words = new Set(said);
  assert.ok(words.has("OUR HOUSE") && words.has("ROAR"));
  for (const w of ["DEFENSE", "STOP", "LINE"]) assert.ok(!words.has(w), w);
  delete globalThis.document;
});

test("red and orange type stays red and orange", () => {
  for (const team of ["BUF", "ATL", "CIN", "CLE", "NE", "DEN"]) {
    const p = palette(teams.resolveTheme({ team, opponent: "GB" })), c = new THREE.Color(p.T).getHSL({}, THREE.SRGBColorSpace);
    assert.ok(c.l < 0.66 && c.s > 0.9, `${team} ${p.T}`);
    assert.ok((lum(p.T) + 0.05) / (lum(p.M) + 0.05) > 2.2, `${team} ${p.T} on ${p.M}`);
  }
});
