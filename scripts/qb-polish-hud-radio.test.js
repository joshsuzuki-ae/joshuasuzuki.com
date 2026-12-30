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

// Just enough of a page to run the caption itself.
class FakeNode {
  constructor(cls = "") {
    this.kids = [];
    this.parent = null;
    this.cls = new Set(cls.split(" ").filter(Boolean));
    this.text = "";
    this.dataset = {};
    this.style = { setProperty() {} };
    this.hidden = false;
    const c = this.cls;
    this.classList = {
      contains: (k) => c.has(k),
      add: (k) => c.add(k),
      remove: (...ks) => ks.forEach((k) => c.delete(k)),
      toggle: (k, on) => (on ? c.add(k) : c.delete(k)),
    };
  }
  set className(v) {
    this.cls.clear();
    for (const k of v.split(" ").filter(Boolean)) this.cls.add(k);
  }
  set textContent(v) {
    this.text = v;
  }
  get textContent() {
    return this.text;
  }
  get firstChild() {
    return this.kids[0] || null;
  }
  get children() {
    return this.kids;
  }
  setAttribute(k, v) {
    if (k === "class") this.className = v;
  }
  append(...ns) {
    for (const n of ns) {
      if (n.parent) n.parent.removeChild(n);
      n.parent = this;
      this.kids.push(n);
    }
  }
  prepend(n) {
    n.parent = this;
    this.kids.unshift(n);
  }
  replaceChildren(...ns) {
    this.kids = [];
    this.append(...ns);
  }
  removeChild(n) {
    this.kids.splice(this.kids.indexOf(n), 1);
    n.parent = null;
  }
  all(k) {
    return this.kids.flatMap((n) => [...(n.cls.has(k) ? [n] : []), ...n.all(k)]);
  }
  querySelector(sel) {
    return this.all(sel.slice(1))[0] || null;
  }
}

const CALL = [["personnel", "11"], ["formation", "Gun Split Right"], ["protection", "60 Ram"], ["concept", "Curl-Flat"], ["tag", "X Curl"], ["tag", "H Flat"], ["kill", "Kill Dragon"], ["count", "On one"]].map(([kind, text]) => ({ kind, text }));
const HURRY = { kind: "hurry", start: 25, huddle: false, holdAt: 0, lineAt: 25, jog: 0 };

// The caption on one screen, driven as tickRadio() in snap-flow.js drives it.
async function captionOn(L, len = 500) {
  const { C } = await mods();
  const { createRadio } = await load("qb/fp/js/hud/live-radio.js");
  globalThis.Node = FakeNode;
  globalThis.document = { createElement: () => new FakeNode(), createElementNS: () => new FakeNode(), querySelector: () => ({ namespaceURI: "svg" }) };
  const radio = new FakeNode("radio");
  const src = new FakeNode("radio-src");
  const radioMeta = new FakeNode();
  const radioText = new FakeNode("radio-text");
  src.append(radioMeta);
  radio.append(src, radioText);
  radio.hidden = true;
  const placed = new Map();
  const layout = { w: L.W, h: L.H, rects: new Map() };
  const measure = sizer(len, L.z);
  const app = { flow: null, radioShown: null };
  let talk = null;
  const arrange = () => talk.placeRadio();
  const placer = {
    layout, placed, arrange, appear: arrange,
    scale: () => L.z, edge: () => L.edge, fixed: () => L.obs, topOf: () => L.top,
    size: (el, cap) => measure(el.dataset.form, cap, parseFloat(el.style.minWidth) || 0),
    put: (name, el, x, y, w, h) => (placed.set(name, rect(name, x, y, w, h)), placed.get(name)),
  };
  talk = createRadio(placer, { els: { radio, radioText, radioMeta }, clock: { now: () => 0, later: () => 1, cancel() {} }, snapped: () => false, calm: () => true, board: L.seen ? () => L.seen : null, app });
  const state = { playClock: 25 };
  let reported = -1;
  let cutSent = false;
  const show = () => {
    const f = app.flow;
    app.radioShown = "call";
    reported = -1;
    cutSent = false;
    talk.caption(f.script.lines, f.lineReplay ? "Replay" : f.replaying ? "Replay · clock held" : "Coordinator", false);
  };
  return {
    state, app, talk, radio,
    start(plan = HURRY) {
      app.flow = C.createFlow(plan, C.callScript(C.callTokens(CALL)), {});
      show();
    },
    again(call) {
      if (call) app.flow.script = C.callScript(C.callTokens(call, { headsetCut: true }));
      assert.ok(C.replayCall(app.flow));
      show();
    },
    tick(dt = 0.05) {
      const f = app.flow;
      C.advanceFlow(f, state, dt);
      const n = C.wordsSaid(f);
      if (n !== reported) {
        reported = n;
        talk.said(n);
        if (f.cut && !cutSent) {
          cutSent = true;
          talk.cut();
        }
      }
      talk.keepClear();
    },
    run() {
      for (let i = 0; i < 600 && app.flow.stage === "call"; i++) this.tick();
      assert.notEqual(app.flow.stage, "call");
    },
    // The words the stylesheet leaves in view.
    seen() {
      const drops = radio.dataset.form !== "full" && radio.cls.has("cut") && !radio.cls.has("whole");
      return radioText.all("hud-cg").filter((g) => !(drops && g.cls.has("lost"))).flatMap((g) => g.all("rw")).filter((w) => !drops || w.cls.has("said")).map((w) => w.text);
    },
    lit: () => radioText.all("rw").filter((w) => w.cls.has("said")).length,
    notes: () => radioText.all("hud-radio-cut").length,
  };
}

function screens() {
  const open = desk(1440, 900);
  open.obs.push(rect("drawer", 384, 658, 672, 156));
  const crowded = desk(1280, 720);
  crowded.obs.push(rect("audibles", 400, 200, 560, 430));
  return [[desk(1440, 900), 500], [open, 500], [open, 1500], [crowded, 1200], [phone(390, 844), 500], [phone(844, 390), 500], [{ ...phone(844, 390), seen: { rect: rect("board", 379, 90, 100, 34), heads: 150 } }, 900]];
}
const wordsOf = (W, lines) => W.callGroups(lines).flatMap((g) => g.words.map((w) => w.text));

test("a replay of a call cut at 15 shows all its words in every form", async () => {
  const { W } = await mods();
  const forms = new Set();
  for (const [L, len] of screens()) {
    const c = await captionOn(L, len);
    c.start();
    forms.add(c.radio.dataset.form);
    for (let i = 0; i < 40; i++) c.tick();
    c.state.playClock = 15;
    c.tick();
    const heard = wordsOf(W, c.app.flow.script.lines);
    assert.ok(c.app.flow.cut && heard.length > 1 && heard.length < CALL.length);
    if (c.radio.dataset.form !== "full") assert.deepEqual(c.seen(), heard, "the cut itself drops what went unheard");
    assert.equal(c.notes(), 1);

    c.again();
    assert.deepEqual(c.seen(), heard, "from the replay's first frame");
    c.tick();
    assert.deepEqual(c.seen(), heard);
    for (let i = 0; i < 15; i++) c.tick();
    assert.deepEqual(c.seen(), heard);
    assert.equal(c.lit(), 1, "and they light up as spoken");
    assert.ok(!c.radio.cls.has("done"));
    c.run();
    assert.deepEqual(c.seen(), heard);
    assert.equal(c.lit(), heard.length);
    assert.equal(c.notes(), 1);

    // After a kill or an audible the new call may run longer than what was heard.
    const next = [...CALL, { kind: "formation", text: "Back Strong" }, { kind: "motion", text: "H Orbit" }, { kind: "concept", text: "Mesh" }];
    c.again(next);
    const all = wordsOf(W, c.app.flow.script.lines);
    assert.ok(all.length > heard.length);
    c.tick();
    assert.deepEqual(c.seen(), all);
    c.run();
    assert.deepEqual(c.seen(), all);
    assert.equal(c.lit(), all.length, "every word of the new call is lit at the end");
  }
  for (const f of Object.keys(FORMS)) assert.ok(forms.has(f), f);
});

test("a replay in the huddle of a cut call keeps its words too", async () => {
  const { W } = await mods();
  const c = await captionOn(phone(390, 844));
  c.start({ ...HURRY, huddle: true, holdAt: null });
  for (let i = 0; i < 40; i++) c.tick();
  c.state.playClock = 15;
  c.tick();
  assert.equal(c.app.flow.stage, "relay");
  c.again();
  assert.ok(c.app.flow.replaying);
  c.tick();
  assert.deepEqual(c.seen(), wordsOf(W, c.app.flow.script.lines));
  c.run();
  assert.equal(c.seen().length, c.app.flow.cutAt);
  // A replay of a call that was never cut stays plain.
  c.state.playClock = 25;
  c.start();
  c.run();
  c.again();
  c.tick();
  assert.ok(!c.radio.cls.has("cut") && c.notes() === 0);
  assert.equal(c.seen().length, CALL.length);
});

test("a cut before any word is heard leaves no empty caption", async () => {
  const { W } = await mods();
  const groups = W.callGroups(CALL);
  assert.equal(W.dropsUnheard(groups, 0), false);
  assert.equal(W.dropsUnheard(groups, 1), true);
  assert.equal(W.dropsUnheard(groups, 3, true), false);
  for (const [L, len] of screens()) {
    const c = await captionOn(L, len);
    c.state.playClock = 14;
    c.start();
    c.tick();
    assert.equal(c.app.flow.cutAt, 0);
    assert.ok(c.radio.cls.has("cut"));
    assert.equal(c.notes(), 1);
    assert.deepEqual(c.seen(), wordsOf(W, CALL));
    assert.equal(c.lit(), 0);
    // The next caption starts clean.
    c.state.playClock = 25;
    c.start();
    assert.ok(!c.radio.cls.has("cut") && !c.radio.cls.has("whole") && c.notes() === 0);
  }
  // A cut reported with no flow behind it.
  const c = await captionOn(phone(844, 390));
  c.talk.caption(CALL, "Coordinator", false);
  c.talk.cut();
  assert.equal(c.seen().length, CALL.length);
  c.talk.caption(CALL, "Replay", false);
  c.talk.cut();
  assert.equal(c.seen().length, CALL.length);
  const css = fs.readFileSync(path.join(ROOT, "qb/fp/hud-live-radio.css"), "utf8");
  for (const [sel] of css.matchAll(/[^{}]*(?:\.lost|\.rw:not\(\.said\))[^{]*(?=\{)/g)) assert.equal(sel.match(/\.cut/g).length, (sel.match(/\.cut:not\(\.whole\)/g) || []).length);
});
