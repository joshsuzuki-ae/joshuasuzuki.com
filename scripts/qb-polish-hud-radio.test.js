"use strict";

// The radio caption in First Person: a low strip over an open panel, a
// compact caption on phones that keeps off the far screen, and one place
// held from its first frame.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const ROOT = path.join(__dirname, "..");
const load = (file) => import(pathToFileURL(path.join(ROOT, file)).href);

let ready = null;
function mods() {
  ready ||= Promise.all(["qb/fp/js/hud/radio-spot.js", "qb/fp/js/hud/live-radio-words.js", "qb/fp/js/hud/live-spot.js", "qb/fp/js/hud/live-board.js", "qb/fp/js/view.js", "qb/fp/js/scoreboard/sideline.js", "scripts/qb-sim/hud-snaps.mjs", "qb/js/app/call-flow.js"].map(load)).then(([R, W, S, B, V, Side, F, C]) => ({ R, W, S, B, V, Side, F, C }));
  return ready;
}

const rect = (name, left, top, w, h) => ({ name, left, top, right: left + w, bottom: top + h });
const boxOf = (s) => ({ left: s.left, top: s.top, right: s.left + s.w, bottom: s.top + s.h });

// A stand-in for the caption's layout: `len` pixels of words on one line.
const FORMS = { full: [1.3, 48, 39], strip: [1, 24, 14], dense: [0.9, 22, 12], compact: [0.92, 22, 10], tight: [0.8, 19, 9] };
const sizer = (len, z = 1) => (form, cap, min) => {
  const [k, line, pad] = FORMS[form];
  const run = len * k * z + 60 * z;
  const rows = Math.ceil(run / cap);
  return { w: Math.max(min, Math.min(cap, run)), h: (rows * line + pad) * z };
};

function desk(W, H) {
  const z = H > 900 && W >= 1400 ? 1 + (H - 900) / 720 : 1;
  const m = 24 * z;
  const obs = [rect("score", m, m, 215 * z, 32 * z), rect("clock", W - m - 120 * z, m, 120 * z, 32 * z), rect("card", m, H - m - 200 * z, 300 * z, 200 * z), rect("dock", W / 2 - 265 * z, H - m - 50 * z, 530 * z, 50 * z)];
  return { W, H, z, edge: m, top: m + 32 * z, obs };
}
function phone(W, H) {
  const tall = H > W;
  const obs = [rect("score", 12, 18, 197, 32), rect("clock", W - 120, 12, 108, 44), tall ? rect("card", 12, H - 267, 288, 191) : rect("card", 12, H - 187, 240, 175), tall ? rect("dock", 12, H - 68, W - 24, 56) : rect("dock", W - 476, H - 68, 464, 56)];
  return { W, H, z: 1, edge: 12, top: 56, obs };
}
function assertClear(S, spot, L, what) {
  assert.ok(spot, `${what}: placed`);
  const b = boxOf(spot);
  assert.ok(b.left >= 0 && b.top >= L.top && b.right <= L.W && b.bottom <= L.H, `${what}: on screen`);
  for (const o of L.obs) assert.ok(!S.overlaps(b, o), `${what}: clear of ${o.name}`);
}

test("with a panel open the caption rests on the panel's measured top edge", async () => {
  const { R, S } = await mods();
  for (const [W, H] of [[1920, 1080], [1440, 900], [1280, 720], [1366, 650], [1024, 700]]) {
    for (const name of ["drawer", "audibles"]) {
      for (const [pw, ph] of [[680, 250], [672, 156], [660, 204], [520, 160], [400, 300]]) {
        for (const len of [300, 600, 1000]) {
          const L = desk(W, H);
          const dock = L.obs[3];
          const w = Math.min(pw * L.z, W - 2 * L.edge - 320 * L.z);
          const left = Math.max(L.obs[2].right + 12 * L.z, W / 2 - w / 2);
          const panel = rect(name, left, dock.top - 12 * L.z - ph * L.z, w, ph * L.z);
          L.obs.push(panel);
          const what = `${W}x${H} ${name} ${pw}x${ph} call ${len}`;
          const spot = R.radioSpot({ ...L, measure: sizer(len, L.z) });
          assertClear(S, spot, L, what);
          assert.ok(spot.form === "strip" || spot.form === "dense", what);
          assert.equal(spot.side, "over", what);
          assert.ok(Math.abs(spot.top + spot.h - (panel.top - 10 * L.z)) < 0.5, `${what}: on the panel`);
          assert.ok(spot.w >= w - 0.5, `${what}: as wide as the panel`);
          assert.ok(spot.h <= 96 * L.z || W < 1280, `${what}: ${spot.h} tall`);
        }
      }
    }
  }
});

test("a panel hung from the top or pushed aside still gets a clear strip", async () => {
  const { R, S } = await mods();
  const L = desk(1440, 900);
  const hung = { ...L, obs: [...L.obs, rect("audibles", 500, 70, 600, 300)] };
  const under = R.radioSpot({ ...hung, measure: sizer(500) });
  assertClear(S, under, hung, "hung");
  assert.equal(under.side, "under");
  const aside = { ...L, obs: [...L.obs, rect("audibles", 900, 400, 500, 400)] };
  const spot = R.radioSpot({ ...aside, measure: sizer(900) });
  assertClear(S, spot, aside, "aside");
  const wall = { ...L, obs: [...L.obs, rect("drawer", 400, 70, 600, 740)] };
  assertClear(S, R.radioSpot({ ...wall, measure: sizer(500) }), wall, "wall");
  // A panel tall enough to reach the Mike sends the strip up into the stands.
  const seen = { rect: rect("board", 620, 128, 230, 79), heads: 385 };
  const tall = { ...L, obs: [...L.obs, rect("drawer", 380, 430, 680, 384)] };
  const up = R.radioSpot({ ...tall, seen, measure: sizer(500) });
  assertClear(S, up, tall, "tall");
  assert.equal(up.side, "high");
  assert.ok(!S.overlaps(boxOf(up), seen.rect));
  const low = { ...L, obs: [...L.obs, rect("drawer", 384, 658, 672, 156)] };
  assert.equal(R.radioSpot({ ...low, seen, measure: sizer(500) }).side, "over");
});

test("with no panel open a wide screen keeps the full caption over the dock", async () => {
  const { R, S } = await mods();
  const L = desk(1440, 900);
  const spot = R.radioSpot({ ...L, measure: sizer(450) });
  assertClear(S, spot, L, "desk");
  assert.equal(spot.form, "full");
  assert.equal(spot.top + spot.h, L.obs[3].top - 10);
});

function seenAt({ B, V }, s, screen, los, W, H) {
  const view = V.createView();
  const aspect = W / H;
  V.updateView(view, { ...s, los }, { eye: [26.67, los - 5, 1.71], qbX: 26.67, qbY: los - 5, look: { yaw: 0, pitch: 0 }, mouseLook: true, ball: [0, 0, 0], deadFor: 0, calm: true, aspect, frame: true }, 1 / 60);
  return B.createBoardWatch({ picture: () => ({ isNew: true, world: { world: { board: screen } } }), camera: (c, a) => V.cameraOf(view, 0, c, a), los: () => los })(W, H);
}

test("on phones the caption keeps off the far screen along the field", async () => {
  const m = await mods();
  const { R, S, Side, F } = m;
  const s = F.atLine(F.shippedSnaps(1)[0]);
  for (const [W, H] of [[390, 844], [844, 390]]) {
    let n = 0;
    let clear = 0;
    for (const screen of [Side.STANDARD_SCREEN, { at: [26.67, 161.35, 42.73], w: 38, h: 19 }]) {
      for (let los = 5; los <= 97; los += 8) {
        const seen = seenAt(m, s, screen, los, W, H);
        for (const len of [450, 600, 800]) {
          const L = phone(W, H);
          const spot = R.radioSpot({ ...L, seen, measure: sizer(len) });
          assertClear(S, spot, L, `${W}x${H} los ${los}`);
          assert.notEqual(spot.form, "full");
          if (seen && len <= 600 && screen === Side.STANDARD_SCREEN) {
            n++;
            if (!S.overlaps(boxOf(spot), seen.rect)) clear++;
          }
        }
      }
    }
    assert.ok(n > 10 && clear / n >= 0.85, `${W}x${H}: clear of the far screen ${clear}/${n}`);
  }
});

test("an upright phone tucks the caption under the score bug when the sky is free", async () => {
  const { R, S } = await mods();
  const L = phone(390, 844);
  const seen = { rect: rect("board", 136, 183, 135, 49), heads: 337 };
  const spot = R.radioSpot({ ...L, seen, measure: sizer(550) });
  assert.equal(spot.top, 64);
  assert.equal(spot.form, "compact");
  // Near the goal line the screen is high, so it goes under it.
  const high = { rect: rect("board", 70, 45, 250, 94), heads: 337 };
  const low = R.radioSpot({ ...L, seen: high, measure: sizer(550) });
  assert.ok(low.top >= high.rect.bottom);
  // A long call over an open drawer on a sideways phone still shows.
  const side = phone(844, 390);
  side.obs = [...side.obs.filter((o) => o.name !== "card"), rect("audibles", 232, 162, 600, 152)];
  assertClear(S, R.radioSpot({ ...side, seen: { rect: rect("board", 379, 55, 100, 34), heads: 167 }, measure: sizer(900) }), side, "sideways");
  // No screen in view: high and centered.
  const none = R.radioSpot({ ...L, seen: null, measure: sizer(550) });
  assert.equal(none.top, 64);
});

test("a placed caption holds still until something takes its place", async () => {
  const { R } = await mods();
  const L = desk(1440, 900);
  const spot = R.radioSpot({ ...L, measure: sizer(450) });
  const held = { ...spot, W: L.W, H: L.H, z: 1, obs: L.obs, panel: null, moved: false };
  assert.ok(R.mayHold(held, L));
  assert.ok(R.mayHold(held, { ...L, obs: [...L.obs.slice(0, 3), rect("dock", 500, 826, 440, 50)] }), "a dock that changes width");
  assert.ok(!R.mayHold(held, { ...L, W: 1280 }));
  const panel = rect("drawer", 384, 658, 672, 156);
  const open = { ...L, obs: [...L.obs, panel] };
  assert.ok(!R.mayHold(held, open));
  const up = { ...R.radioSpot({ ...open, measure: sizer(450) }), W: L.W, H: L.H, z: 1, obs: open.obs, panel, moved: true };
  assert.ok(R.mayHold(up, open));
  assert.ok(!R.mayHold(up, L), "goes home when the panel closes");
  assert.ok(!R.mayHold(up, { ...L, obs: [...L.obs, rect("drawer", 384, 700, 672, 114)] }), "follows the panel");
  // On a phone a panel opening below leaves it where it is.
  const P = phone(390, 844);
  const top = { ...R.radioSpot({ ...P, measure: sizer(500) }), W: P.W, H: P.H, z: 1, obs: P.obs, panel: null, moved: false };
  assert.ok(R.mayHold(top, { ...P, obs: [...P.obs.filter((o) => o.name !== "card"), rect("drawer", 12, 470, 366, 297)] }));
  const a = { rect: rect("board", 100, 180, 100, 40) };
  assert.ok(!R.boardJumped(a, { rect: rect("board", 101, 182, 100, 40) }, 844));
  assert.ok(R.boardJumped(a, { rect: rect("board", 100, 120, 100, 40) }, 844));
  assert.ok(R.boardJumped(null, a, 844));
});

test("the compact caption keeps every word and names what can't stand alone", async () => {
  const { W, F, C } = await mods();
  const leads = new Set();
  F.shippedSnaps(300).forEach((snap, i) => {
    const s = F.atLine(snap);
    const tokens = C.callTokens(s.call, i % 10 === 0 ? { wristband: 12 } : {});
    for (const lines of [C.callScript(tokens).lines, C.relayScript(C.relayTokens(tokens, i % 7 ? s.snapCount : "silent")).lines]) {
      const groups = W.callGroups(lines);
      assert.deepEqual(groups.flatMap((g) => g.words.map((w) => w.i)), lines.map((_, k) => k));
      for (const g of groups) {
        assert.equal(typeof g.lead, "string");
        assert.ok(!F.BROKEN.test(g.lead) && /^[A-Za-z ]*$/.test(g.lead), g.lead);
        if (g.lead) leads.add(g.lead);
        const said = lines[g.words[0].i];
        if (said.kind === "kill") assert.equal(`${g.lead} ${g.words[0].text}`.toLowerCase(), said.text.toLowerCase());
        if (said.kind === "wristband") assert.equal(g.lead, "Wristband");
      }
    }
  });
  assert.ok(leads.has("Kill") && leads.has("Wristband"));
  const lead = (kind, text) => W.callGroups([{ kind, text }])[0].lead;
  assert.equal(lead("kill", "Check Mesh"), "Check");
  assert.equal(lead("protection", "52"), "Protection");
  assert.equal(lead("concept", "525"), "Play");
  assert.equal(lead("count", "Silent"), "Count");
  assert.equal(lead("concept", "Mesh"), "");
  assert.deepEqual([W.radioTag("Coordinator", false), W.radioTag("Replay · clock held", false), W.radioTag("QB · huddle", true)], ["Coach", "Replay", "Huddle"]);
});

test("the caption's styles move only transform, opacity and translate", () => {
  const css = fs.readFileSync(path.join(ROOT, "qb/fp/hud-live-radio.css"), "utf8");
  for (const [, body] of css.matchAll(/@keyframes [\w-]+ \{([\s\S]*?)\n\}/g)) for (const [, prop] of body.matchAll(/([a-z-]+):/g)) assert.ok(["transform", "opacity", "translate"].includes(prop), prop);
  const js = fs.readFileSync(path.join(ROOT, "qb/fp/js/hud/live-radio.js"), "utf8");
  const frame = /function keepClear\(\) \{([\s\S]*?)\n {2}\}/.exec(js)[1];
  assert.match(frame.trim(), /^if \(hearing\) catchCut\(\);\n\s*if \(!fresh && !watchUntil\) return;/);
  assert.ok(!/getBoundingClientRect|offset|getComputedStyle/.test(/function catchCut\(\) \{([\s\S]*?)\n {2}\}/.exec(js)[1]));
  assert.ok(!/getBoundingClientRect|offset|getComputedStyle/.test(frame));
});
