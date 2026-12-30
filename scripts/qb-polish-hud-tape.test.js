"use strict";

// The teach tape's compact strip and its at-a-glance captions.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const ROOT = path.join(__dirname, "..");
const load = (file) => import(pathToFileURL(path.join(ROOT, file)).href);
const read = (file) => fs.readFileSync(path.join(ROOT, file), "utf8");
const DT = 1 / 60;

let kit;
async function setup() {
  if (kit) return kit;
  const [M, W, snaps, tape, def, flowMod, evMod] = await Promise.all([
    load("qb/fp/js/hud/result-tape-model.js"),
    load("qb/fp/js/hud/tape-words.js"),
    load("scripts/qb-sim/hud-snaps.mjs"),
    load("qb/fp/js/hud/result-tape.js"),
    load("qb/js/sim/defense.js"),
    load("qb/js/app/snap-flow.js"),
    load("qb/js/app/game-events.js"),
  ]);
  kit = { M, W, snaps, tape, def, flowMod, evMod, played: snaps.playedSnaps(300).filter((p) => def.COVERAGES[p.state.coverageKey]) };
  return kit;
}

// The shared flow over a finished snap, with a tape of made-up frames.
function flowOver({ state, entry, game, scenario }) {
  const { flowMod, evMod } = kit;
  const clock = { t: 1000 };
  const shown = [];
  const noop = () => {};
  const n = (state.offense.length + state.defense.length) * 7 + 5;
  const frames = Array.from({ length: Math.ceil(((state.result.t || state.t || 4) + 1) / DT) }, (_, i) => {
    const f = new Float32Array(n);
    f[0] = i;
    return f;
  });
  const app = { game, scenario, state, paused: false, frames, replay: null, loopReplay: null, eventsSeen: 0, lastPhase: "dead", lastEntry: entry, recorded: true };
  const ui = { refresh: noop, closeMenu: noop, loading: noop, loaded: noop, gameReady: noop, summary: noop, snapStarting: noop, snapStarted: noop, bark: noop, banner: noop, shake: noop, cheer: noop, lowerThird: noop, dots: noop, replayStarted: noop, tape: (b) => shown.push(b), radio: { call: noop, relay: noop, said: noop, cut: noop, hide: noop } };
  const flow = flowMod.createSnapFlow({ app, events: evMod.createGameEvents(), oracle: { analyze: async () => null, daily: async () => null }, prefs: { playbook: "mccarthy" }, savePrefs: noop, tendencies: { observe: noop }, dateKey: "2026-12-16", ui, clock: { now: () => clock.t, later: () => 1, cancel: noop } });
  const ctl = kit.tape.createTapeControl({ app, flow, now: () => clock.t, dt: DT });
  const hear = () => {
    while (shown.length) ctl.reached(!!shown.shift());
  };
  const run = (ms) => {
    for (let i = 0; i < ms; i += 20) {
      clock.t += 20;
      flow.tick(0.02, clock.t);
      hear();
    }
  };
  const act = (fn) => {
    const r = fn(ctl);
    hear();
    return r;
  };
  const start = () => {
    flow.startReplay();
    ctl.attach((beats, dur) => kit.M.closingBeat(beats, state, entry, dur));
  };
  return { app, flow, ctl, run, act, start, clock };
}

const EYES = [
  "You had looked the safety off the post.",
  "Your eyes had taken the safety off the post.",
  "You had stared it down: the safety was still over the post.",
  "Your eyes had been on it: the safety was still over the post.",
  "Your eyes had given him nothing to jump: the safety was still over the post.",
];

function sound(t, where) {
  assert.ok(!kit.snaps.BROKEN.test(t.replace(/[+-]0\.5\b/g, "half")), `${where}: "${t}"`);
  assert.equal(t, t.trim(), `${where}: stray space in "${t}"`);
  assert.ok(!/[,:;]\.$|^[,.:;]/.test(t), `${where}: "${t}"`);
}

test("every caption reads at a glance over hundreds of snaps", async () => {
  const { M, W, played } = await setup();
  const kinds = new Set();
  let n = 0;
  let total = 0;
  played.forEach((p, i) => {
    const t = flowOver(p);
    t.start();
    const kind = p.entry.result.kind;
    kinds.add(kind);
    const beats = t.ctl.beats;
    if (kind === "sack") assert.equal(beats[beats.length - 1].title, "Sack", "a sack's tape ends on the sack");
    if (kind === "int") assert.equal(beats[beats.length - 1].title, "Catch point");
    for (const beat of beats) {
      const c = M.tapeCaption(beat, p.state, p.entry);
      for (const x of Object.values(c)) sound(x, beat.title);
      assert.ok(c.head, `${beat.title} has a headline`);
      assert.ok(c.text, `${beat.title} [${kind}] says something`);
      assert.ok(c.text.length <= W.TAPE_ROOM + 12, `${beat.title} [${kind}]: "${c.text}"`);
      assert.ok(c.aside.length <= 14 && !c.aside.includes("·"), c.aside);
      assert.ok((c.text.match(/: /g) || []).length <= 1, c.text);
      assert.ok(!c.text.startsWith(`${c.head}.`), `"${c.text}" repeats "${c.head}"`);
      n++;
      total += c.text.length;
      if (beat.title === "Release") {
        const eyes = EYES[i % EYES.length];
        const e = M.tapeCaption(beat, p.state, p.entry, { tape: eyes });
        sound(e.text, "eyes");
        assert.ok(e.text.endsWith(W.eyesWords(eyes)) && e.text.length <= 100, e.text);
      }
    }
  });
  for (const k of ["complete", "incomplete", "int", "sack"]) assert.ok(kinds.has(k), k);
  assert.ok(total / n < 42, `average caption ${total / n}`);
});

test("each coverage has its own short line, true to the rush", async () => {
  const { W, def } = await setup();
  for (const key of Object.keys(def.COVERAGES)) {
    for (const rush of [null, { rushers: 4, free: 0 }, { rushers: 5, free: 1 }, { rushers: 6, free: 1 }]) {
      const t = W.coverWords(key, rush);
      assert.ok(t && t.length <= 52, `${key}: "${t}"`);
      sound(t, key);
    }
  }
  assert.ok(!/five/i.test(W.coverWords("fireZone", { rushers: 6, free: 1 })));
  assert.ok(!/four/.test(W.coverWords("simPressure", { rushers: 5, free: 1 })));
});

test("the engine's notes on picks and misses come out short", async () => {
  const { W } = await setup();
  const notes = [
    "Picked. You stared him down and the defender read your eyes all the way.",
    "Picked. His eyes had been on that man the whole way, and the defender read them.",
    "Picked. Late throws give the defense time to close.",
    "Picked by the FS. The ball went to his leverage.",
    "Picked off in the throwing lane. Find the underneath defender before you let it go.",
    "Picked by the corner: the ball was out before the slant came clear of him. Wait for the beat.",
    "Picked: the ball was out before the slant came clear. Wait for the beat.",
    "Right read, on time: the safety got a hand on it in the air. Nothing to change; that one's his.",
    "Right man, a beat late: the defender got a hand on it. That one's his.",
    "The best of what was left, on time. Broken up. Graded the same caught or not.",
    "Tipped: the Mike got a hand on it in the air. Move him with your eyes.",
    "Batted at the line. Find a throwing lane: slide a step before you throw.",
    "Tipped in the lane by an underneath defender. Move him with your eyes.",
    "Right read, on the move: 13 yd in the air, past the sticks, into a 1.1-yd window. Capped at the answer's +0.5.",
  ];
  for (const note of notes) {
    const t = W.glance(W.shorten(note));
    sound(t, note);
    assert.ok(t.length <= W.TAPE_ROOM && /^[A-Z]/.test(t) && !/^Picked[.:]|Capped/.test(t), `"${note}" -> "${t}"`);
  }
  assert.equal(W.shorten("Picked by the FS. The ball went to his leverage."), "The free safety had the leverage.");
  for (const e of EYES) assert.ok(W.eyesWords(e).length < e.length, e);
  assert.equal(W.eyesWords("You held the safety."), "You held the safety.");
});

test("the closing beat plays, holds and can be jumped to", async () => {
  const { M, played } = await setup();
  const p = played.find((x) => x.entry.result.kind === "sack");
  const { app, ctl, run, act, start } = flowOver(p);
  start();
  assert.equal(ctl.beats.length, 3);
  act((c) => c.jump(2));
  assert.ok(ctl.beat === 2 && ctl.holding && app.replay.tele.length === 1);
  act((c) => c.restart());
  for (let i = 0; i < 400 && ctl.beat < 2; i++) run(100);
  assert.equal(ctl.beat, 2, "the tape reaches it on its own");
  const thrown = played.find((x) => x.state.throwInfo);
  assert.equal(M.closingBeat([{ t: 0.4 }], thrown.state, thrown.entry), null);
  assert.equal(M.closingBeat([{ t: 0.4 }], p.state, p.entry, 0.5), null, "no room after the last beat");
});

test("a jump reaches a beat that falls a hair past a frame", async () => {
  const { played } = await setup();
  const p = played.find((x) => x.entry.result.kind === "complete" && x.state.throwInfo.t > 1.5);
  const { app, flow, ctl, act } = flowOver(p);
  flow.startReplay();
  app.replay.beats[2].t = 54 * DT + 1e-12;
  ctl.attach();
  act((c) => c.jump(2));
  assert.ok(ctl.beat === 2 && ctl.holding);
});

test("the strip's styles outweigh the shared ones and keep touch targets at 44 px", () => {
  const css = read("qb/fp/hud-result-tape.css").replace(/\/\*[\s\S]*?\*\//g, "");
  for (const [, sel] of css.matchAll(/([^{}]+)\{/g)) {
    if (/^\s*(@media|@keyframes|from$)/.test(sel.trim())) continue;
    for (const one of sel.split(/,(?![^(]*\))/)) assert.match(one.trim(), /^body\.fp(\.touch)? \.fp-stage \.rs-tape/, one);
  }
  assert.ok(!/#[0-9a-f]{3,8}\b|rgba?\(|backdrop-filter/i.test(css));
  assert.match(css, /body\.fp\.touch \.fp-stage \.rs-tape[^{]*\{ --hud-ctl-sm: 44px; \}/);
  assert.match(css, /prefers-reduced-motion: reduce/);
  const shared = read("qb/fp/hud.css") + read("qb/fp/menus-tokens.css");
  for (const [, name] of css.matchAll(/var\((--(?:hud|ds)-[\w-]+)\)/g)) assert.ok(shared.includes(`${name}:`), `${name} exists`);
  const js = read("qb/fp/js/hud/result-tape-view.js");
  for (const hook of ["rs-t-deck", "rs-t-cam", "rs-t-stop", "Next moment", "Previous moment", "all22Range"]) assert.ok(js.includes(hook), hook);
  assert.ok(!/offsetWidth|getBoundingClientRect/.test(js));
});
