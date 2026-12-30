// Less work for First Person's HUD: text rewritten in place
// (qb/fp/js/hud/text.js), a replay bar the compositor carries
// (transport-glide.js), endless animations held under a menu
// (still-loops.js) and fewer forced layouts.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { putText, setText } from "../qb/fp/js/hud/text.js";
import { setText as resultText } from "../qb/fp/js/hud/result-kit.js";
import { setText as presnapText } from "../qb/fp/js/hud/presnap-kit.js";
import { createGlide, GLIDE } from "../qb/fp/js/hud/transport-glide.js";
import { transport, createDeck } from "../qb/fp/js/hud/result-transport.js";
import { LEAN, leanTenth, thins } from "../qb/fp/js/hud/transport-lean.js";
import { markLean } from "../qb/fp/js/hud/lean-mark.js";
import { createWeight } from "../qb/js/gameday/weight.js";
import { carry, liftOf } from "../qb/fp/js/hud/tags-carrier.js";
import { rankIn } from "../qb/fp/js/camera/head-turn-input.js";
import { chipClass } from "../qb/fp/js/hud/tags-model.js";
import { createStillLoops } from "../qb/fp/js/hud/still-loops.js";
import { showPlayClock, splitClock } from "../qb/fp/js/scoreboard/hud.js";
import { clockCell } from "../qb/fp/js/scoreboard/clock-cell.js";
import { updateSituationClockHud } from "../qb/js/ui/situations-ui.js";
import { createMomentStrip } from "../qb/fp/js/daily-moment/strip.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");

// ------------------------------------------------------------ a small DOM
const doc = { timeline: { currentTime: 1000 } };
const count = { replaced: 0, writes: 0, range: 0 };

class Node {
  constructor() { this.kids = []; this.parentNode = null; }
  get children() { return this.kids; }
  get firstChild() { return this.kids[0] || null; }
  get nextSibling() { const k = this.parentNode ? this.parentNode.kids : []; return k[k.indexOf(this) + 1] || null; }
  append(...ns) { for (const n of ns) { n.parentNode = this; this.kids.push(n); } }
  removeChild(n) { this.kids.splice(this.kids.indexOf(n), 1); n.parentNode = null; }
}
class Text extends Node {
  constructor(v) { super(); this.nodeType = 3; this.data = v; }
  get textContent() { return this.data; }
}
class Anim {
  constructor(keys, o) { Object.assign(this, { keys, o, playbackRate: 1, startTime: doc.timeline.currentTime, playState: "running" }); }
  get currentTime() { return this.playState === "idle" ? null : Math.min(this.o.duration, (doc.timeline.currentTime - this.startTime) * this.playbackRate); }
  cancel() { this.playState = "idle"; }
}
class El extends Node {
  constructor(tag) {
    super();
    Object.assign(this, { nodeType: 1, tagName: tag.toUpperCase(), attrs: {}, dataset: {}, on: {}, hidden: false, isConnected: true, ownerDocument: doc, anims: [], namespaceURI: "svg", val: "" });
    const st = {};
    this.style = new Proxy(st, { get: (o, k) => (k === "setProperty" ? (n, v) => (o[n] = v) : o[k]), set: (o, k, v) => ((o[k] = v), count.writes++, true) });
    const list = () => (this.attrs.class || "").split(" ").filter(Boolean);
    this.classList = {
      contains: (c) => list().includes(c),
      add: (c) => this.classList.toggle(c, true),
      remove: (c) => this.classList.toggle(c, false),
      toggle: (c, on = !list().includes(c)) => { const l = list().filter((x) => x !== c); if (on) l.push(c); this.attrs.class = l.join(" "); return on; },
    };
  }
  get className() { return this.attrs.class || ""; }
  set className(v) { this.attrs.class = v; }
  get value() { return this.val; }
  set value(v) { this.val = v; count.range++; }
  get textContent() { return this.kids.map((k) => k.textContent).join(""); }
  set textContent(v) { count.replaced++; this.kids = []; if (v !== null && v !== undefined && String(v) !== "") this.append(new Text(String(v))); }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; }
  hasAttribute(k) { return k in this.attrs; }
  addEventListener(k, fn) { (this.on[k] ||= []).push(fn); }
  removeEventListener(k, fn) { this.on[k] = (this.on[k] || []).filter((f) => f !== fn); }
  fire(k) { for (const fn of this.on[k] || []) fn({ target: this }); }
  animate(keys, o) { const a = new Anim(keys, o); this.anims.push(a); return a; }
  find(c) { for (const k of this.kids) { if (k.nodeType !== 1) continue; if (k.classList.contains(c)) return k; const d = k.find(c); if (d) return d; } return null; }
}
globalThis.Node = Node;
globalThis.document = { createElement: (t) => new El(t), createElementNS: (ns, t) => new El(t), createTextNode: (v) => new Text(v), querySelector: () => new El("svg") };

const zero = () => Object.assign(count, { replaced: 0, writes: 0, range: 0 });
const pass = (ms) => (doc.timeline.currentTime += ms);

// ------------------------------------------------------------ text
test("text is rewritten in place and comes out as textContent would leave it", () => {
  assert.equal(resultText, setText);
  assert.equal(presnapText, setText);
  const el = new El("span");
  setText(el, "one");
  const node = el.firstChild;
  zero();
  setText(el, "two");
  setText(el, "two");
  putText(el, 7);
  assert.equal(el.textContent, "7");
  assert.equal(el.firstChild, node);
  assert.equal(count.replaced, 0);

  setText(el, "");
  assert.equal(el.firstChild, null, "empty text leaves no node, as before");
  putText(el, "x");
  putText(el, null);
  assert.equal(el.firstChild, null);

  el.append(new Text("a"), new El("b"));
  setText(el, "c");
  assert.equal(el.kids.length, 1);
  assert.equal(el.textContent, "c");
});

test("elements whose children are watched still replace them", () => {
  const stage = new El("div"), piece = new El("div"), dock = new El("div");
  stage.setAttribute("data-stage", "");
  dock.setAttribute("data-actions", "");
  stage.append(piece);
  piece.append(dock);
  for (const el of [piece, dock]) {
    setText(el, "a");
    zero();
    setText(el, "b");
    assert.equal(count.replaced, 1);
    assert.equal(el.textContent, "b");
  }
});

test("the play clock keeps its text node", () => {
  const el = new El("span");
  showPlayClock(el, { playClock: 20 }, false);
  zero();
  showPlayClock(el, { playClock: 19 }, false);
  assert.equal(el.textContent, "19");
  assert.equal(count.replaced, 0);
});

test("a split game clock is written only when it changes", () => {
  const bug = new El("div"), cell = new El("span"), q = new El("b"), fig = new Text(" 5:00");
  let writes = 0, v = fig.data;
  Object.defineProperty(fig, "nodeValue", { get: () => v, set: (x) => { writes++; v = x; fig.data = x; } });
  q.className = "sb-q";
  q.textContent = "Q4";
  bug.querySelector = (sel) => (sel === "[data-sit-clock]" ? cell : null);
  cell.querySelector = (sel) => (sel === ".sb-q" && cell.kids.includes(q) ? q : null);
  Object.defineProperty(cell, "lastChild", { get: () => cell.kids[cell.kids.length - 1] || null });
  const game = { sitGame: { series: { quarter: 4, clock: 300, running: false } } };
  const write = (e) => { updateSituationClockHud(clockCell(bug), game, null, e); splitClock(cell); };

  cell.append(fig);
  assert.equal(clockCell(bug), bug, "an unsplit clock is written directly");
  cell.kids = [];
  cell.append(q, fig);
  for (let i = 0; i < 10; i++) write(null);
  assert.equal(writes, 0);
  write(3);
  write(3.2);
  assert.equal(writes, 1);
  assert.equal(cell.textContent, "Q4 4:57");
  assert.ok(cell.classList.contains("running"));
  game.sitGame.series.quarter = 5;
  write(null);
  assert.equal(cell.textContent, "Q5 5:00");
  assert.ok(!cell.classList.contains("running"));
  fig.nodeValue = "Q5 4:00";
  write(null);
  assert.equal(fig.nodeValue, " 5:00");
  assert.match(read("qb/fp/js/main.js"), /updateSituationClockHud\(scoreboard\.clockCell\(\), app\.game, panel, liveElapsed\)/);
});

// ------------------------------------------------------------ the bar
const pair = () => { const f = new El("i"), s = new El("div"); return { f, s, g: createGlide(f, s) }; };
const at = (el) => el.anims[el.anims.length - 1].currentTime / 1000;

test("a steady replay is carried without being corrected", () => {
  const { f, s, g } = pair();
  let t = 0.5;
  assert.ok(g.follow(t, 6, 1));
  for (let i = 0; i < 120; i++) { pass(16); t += 0.016; assert.ok(g.follow(t + (i % 2 ? 0.01 : 0), 6, 1)); }
  assert.deepEqual(g.tally, { starts: 1, fixes: 0, rests: 0 });
  assert.ok(Math.abs(at(f) - t) < 1e-6 && Math.abs(at(s) - t) < 1e-6);

  assert.ok(g.follow(t, 6, 0.5));
  pass(400); t += 0.2;
  assert.ok(g.follow(t, 6, 0.5));
  assert.ok(Math.abs(at(f) - t) < 1e-6, "a new speed takes over where the replay is");
  assert.equal(g.tally.fixes, 0);

  t = 0.1;
  assert.ok(g.follow(t, 6, 0.5));
  assert.ok(Math.abs(at(f) - t) < 1e-6, "a jump is followed at once");

  assert.equal(g.follow(t, 6, 0), false);
  assert.ok([...f.anims, ...s.anims].every((a) => a.playState === "idle"));
});

test("a replay that stalls or can't keep up is drawn frame by frame", () => {
  const { g } = pair();
  assert.ok(g.follow(1, 60, 1));
  pass(GLIDE.stall + 1);
  assert.equal(g.follow(1, 60, 1), false);
  let t = 1;
  let on = true;
  for (let i = 0; i < 20 && on; i++) { pass(200); t += 0.1; on = g.follow(t, 60, 1); }
  assert.equal(on, false);
  assert.equal(g.tally.rests, 1);
  pass(GLIDE.rest + 1); t += 3;
  assert.ok(g.follow(t, 60, 1), "and tried again later");
  assert.equal(g.follow(60, 60, 1), false, "the end is drawn in place");

  const bare = createGlide({ style: {} }, { style: {} });
  assert.equal(bare.follow(1, 5, 1), false);
});

function bar() {
  const seeks = [];
  const tr = transport({ what: "replay", onToggle() {}, onRestart() {}, onSpeed() {}, onSeek: (t) => seeks.push(t), onGrab() {}, onDrop() {} });
  tr.track.setup(10, []);
  return { tr, seeks, fill: tr.track.el.find("rs-fill"), slide: tr.track.el.find("rs-slide"), range: tr.track.range };
}

test("while the bar glides the page is left alone, and stopping puts it in place", () => {
  const { tr, fill, slide, range } = bar();
  let t = 1;
  tr.draw(t, 10, "pause", false, 1);
  zero();
  for (let i = 0; i < 60; i++) { pass(1000 / 60); t += 1 / 60; tr.draw(t, 10, "pause", false, 1); }
  assert.equal(count.writes, 0);
  assert.equal(count.replaced, 0);
  assert.ok(count.range <= 1000 / GLIDE.range + 1);
  assert.equal(tr.time.textContent, "2.0 / 10.0 s");

  pass(16); t += 0.016;
  tr.draw(t, 10, "pause", false, 1);
  range.fire("keydown");
  assert.equal(range.value, t.toFixed(3), "a key finds the range where the bar is");
  pass(16); t += 0.016;
  tr.draw(t, 10, "pause", false, 1);
  range.fire("focus");
  assert.equal(range.value, t.toFixed(3));

  tr.draw(t, 10, "play", false, 0);
  assert.equal(fill.anims[0].playState, "idle");
  assert.equal(slide.style.transform, `translateX(${Math.round(t * 100) / 10}%)`);
  assert.equal(fill.style.transform, `scaleX(${Math.round(t * 100) / 10 / 100})`);
  assert.equal(range.value, t.toFixed(3));
});

test("dragging the bar and putting it away stop the glide", () => {
  const { tr, seeks, fill, range } = bar();
  tr.draw(3, 10, "pause", false, 1);
  pass(16);
  tr.draw(3.016, 10, "pause", false, 1);
  range.fire("pointerdown");
  assert.equal(range.value, "3.016");
  range.value = "5";
  range.fire("input");
  assert.deepEqual(seeks, [5]);
  tr.draw(5, 10, "pause", false, 1);
  assert.equal(fill.anims.length, 1);
  assert.equal(fill.style.transform, "scaleX(0.5)");
  range.fire("pointerup");
  tr.draw(5, 10, "pause", false, 1);
  assert.equal(fill.anims.length, 2);
  tr.reset();
  assert.equal(fill.anims[1].playState, "idle");
});

test("the replay's bar glides only while the game runs in real time", () => {
  const lp = { speed: 0.5, paused: false };
  const lt = { t: 0.5, duration: 8, holding: false, paused: false };
  let real = true, built = true;
  const host = { app: { loopReplay: lp, frames: [] }, flow: { loopTape: lt }, dt: 1 / 60, speed: () => lp.speed, dragging: () => false, realtime: () => real };
  const deck = createDeck(host, () => built);
  const fill = deck.deck.find("rs-fill");
  deck.sync();
  assert.equal(fill.anims[0].playbackRate, 0.5);
  real = false;
  deck.sync();
  assert.equal(fill.anims[0].playState, "idle");
  real = true;
  deck.sync();
  lt.holding = true;
  deck.sync();
  assert.equal(fill.anims[1].playState, "idle");
  lt.holding = false;
  deck.sync();
  built = false;
  deck.sync();
  assert.equal(fill.anims[2].playState, "idle");

  const plain = createDeck({ ...host, realtime: undefined }, () => true);
  plain.sync();
  assert.equal(plain.deck.find("rs-fill").anims.length, 0);
  assert.match(read("qb/fp/js/main.js"), /realtime: \(\) => !clock\.manual && !app\.paused/, "captures stepped by hand draw the bar in place");
});

// ------------------------------------------------------------ the lighter weight
test("under the lighter weight a running clock counts in coarser steps, the bar moves every frame and both are exact when stopped", () => {
  assert.equal(leanTenth(1.37, 10, 1), 10);
  assert.equal(leanTenth(1.62, 10, 1), 15);
  assert.equal(leanTenth(1.3, 10, 0.5), 12);
  assert.equal(leanTenth(1.37, 10, 0.25), 14);
  const weight = createWeight(true);
  const lean = thins({ weight });
  assert.equal(thins({})(), false);
  const tr = transport({ what: "replay", onToggle() {}, onRestart() {}, onSpeed() {}, onSeek() {}, onGrab() {}, onDrop() {}, lean });
  tr.track.setup(10, []);
  const { time } = tr, range = tr.track.range;
  let t = 1;
  const run = () => tr.draw(t, 10, "pause", false, 1);
  run();
  const seen = new Set();
  zero();
  for (let i = 0; i < 120; i++) { pass(1000 / 60); t += 1 / 60; run(); seen.add(time.textContent); }
  assert.ok(seen.size >= 2 && seen.size <= 2 / LEAN.clock + 1, [...seen].join());
  assert.ok(count.range <= 2000 / LEAN.range + 1);
  const fill = tr.track.el.find("rs-fill"), slide = tr.track.el.find("rs-slide");
  assert.equal(fill.anims.length, 0, "the bar moves on drawn frames");
  assert.ok(count.writes >= 2 * 110, String(count.writes));
  pass(1000 / 60); t += 1 / 60; run();
  range.fire("focus");
  assert.equal(range.value, t.toFixed(3));
  pass(1000 / 60); t += 1 / 60; run();

  tr.draw(t, 10, "play", false, 0);
  assert.equal(slide.style.transform, `translateX(${Math.round(t * 100) / 10}%)`, "stopped, the bar is exact");
  assert.equal(range.value, t.toFixed(3));
  tr.draw(3.3, 10, "play", false, 0);
  assert.equal(time.textContent, "3.3 / 10.0 s");
  assert.equal(range.value, "3.300");
  t = 3.3; run();
  weight.set(false);
  run();
  assert.equal(time.textContent, "3.3 / 10.0 s", "High counts every tenth");
  assert.equal(fill.anims[0].playState, "running", "and glides");
  weight.set(true);
  pass(1000 / 60); t += 1 / 60; run();
  assert.equal(fill.anims[0].playState, "idle");
  assert.equal(slide.style.transform, `translateX(${Math.round(t * 100) / 10}%)`);
  assert.match(read("qb/fp/js/hud/result-transport.js"), /lean: thins\(host\)/);
  assert.match(read("qb/fp/js/hud/result-tape-view.js"), /lean: thins\(host\)/);
});

test("on a touch screen the range input keeps up with a running bar", () => {
  globalThis.matchMedia = () => ({ matches: true });
  try {
    for (const lean of [() => false, () => true]) {
      const tr = transport({ what: "replay", onToggle() {}, onRestart() {}, onSpeed() {}, onSeek() {}, onGrab() {}, onDrop() {}, lean });
      tr.track.setup(10, []);
      let t = 1;
      for (let i = 0; i < 20; i++) {
        pass(1000 / 60); t += 1 / 60;
        tr.draw(t, 10, "pause", false, 1);
        assert.equal(tr.track.range.value, t.toFixed(3));
      }
    }
  } finally { delete globalThis.matchMedia; }
});

test("tags in carriers keep their order for presses through a head turn", () => {
  const root = { children: [] };
  const [a, b] = [0, 1].map(() => { const box = { parentNode: root }; root.children.push(box); return { parentNode: box }; });
  assert.equal(rankIn(root, a), 0);
  assert.equal(rankIn(root, b), 1);
  const bare = { parentNode: root };
  root.children.push(bare);
  assert.equal(rankIn(root, bare), 2);
  assert.equal(rankIn(root, undefined), 1e4);
});

test("under the lighter weight the radio's words light up without a fade", () => {
  const stage = new El("div");
  stage.toggleAttribute = (k, on) => { if (on) stage.attrs[k] = ""; else delete stage.attrs[k]; };
  const weight = createWeight(true);
  markLean(stage, weight);
  assert.ok(stage.hasAttribute("data-lean"));
  weight.set(false);
  assert.ok(!stage.hasAttribute("data-lean"), "High keeps the fades");
  weight.set(true);
  assert.ok(stage.hasAttribute("data-lean"));
  markLean(stage, null);
  const css = read("qb/fp/hud-live-radio.css");
  assert.match(css, /\.fp-stage\[data-lean\] > \.radio\.hud-radio\[data-radio\] \.radio-text \.rw,\n[^}]*\.hud-cg-label \{\s*transition: none;/);
  assert.match(css, /transition: color 120ms linear/, "the fade itself stays for High");
  assert.match(read("qb/fp/js/main.js"), /markLean\(stage, weight\);/);
});

// ------------------------------------------------------------ tags
test("tags ride in a bare box that keeps their stacking", () => {
  assert.equal(liftOf(chipClass({ on: true })), "2");
  assert.equal(liftOf(chipClass({ hold: true, lob: true })), "2");
  assert.equal(liftOf(chipClass({ far: true, readTag: "C" })), "");
  assert.equal(liftOf("fp-mark fp-cue fp-tag on"), "");
  assert.equal(liftOf("fp-mark fp-pill fp-tag hold bullet"), "3");
  assert.equal(liftOf("fp-mark fp-pill fp-tag lob"), "");
  const css = read("qb/fp/hud-tags.css");
  assert.deepEqual([...css.matchAll(/([^{}]+)\{[^}]*z-index: (\d)/g)].map((m) => [m[1].trim().replace(/^[\s\S]*\*\/\s*/, ""), m[2]]), [
    ["body.fp .fp-stage .fp-marks .fp-mark.fp-tag.fp-target:is(.on, .holding)", "2"],
    ["body.fp .fp-stage .fp-marks .fp-mark.fp-tag.fp-pill.hold", "3"],
  ], "liftOf knows every stacked tag");

  let seen;
  globalThis.MutationObserver = class { constructor(fn) { seen = fn; } observe() {} };
  const root = new El("div"), e = new El("button");
  const box = carry(root, e, true);
  assert.equal(e.parentNode, box);
  assert.equal(box.parentNode, root);
  e.className = chipClass({ on: true });
  seen();
  assert.equal(box.style.zIndex, "2");
  e.classList.remove("on");
  seen();
  assert.equal(box.style.zIndex, "");
  delete globalThis.MutationObserver;
  assert.match(read("qb/fp/js/hud/tags.js"), /d\.box\.style\.transform = `translate/);
});

// ------------------------------------------------------------ endless animations
test("endless animations a menu hides hold still until it closes", async () => {
  let seen;
  globalThis.MutationObserver = class { constructor(fn) { seen = fn; } observe() {} };
  const anim = (iterations, visible) => ({ playState: "running", effect: { target: { checkVisibility: () => visible }, getComputedTiming: () => ({ iterations }) }, pause() { this.playState = "paused"; }, play() { this.playState = "running"; } });
  const loop = anim(Infinity, false), once = anim(1, false), shown = anim(Infinity, true);
  const list = [loop, once, shown];
  const stage = new El("div"), overlay = new El("div");
  stage.getAnimations = () => list;
  overlay.hidden = true;
  let told = 0;
  createStillLoops({ stage, overlay, changed: () => told++ });
  await null;
  assert.equal(loop.playState, "running");
  assert.equal(told, 0);

  overlay.hidden = false;
  seen();
  assert.deepEqual([loop, once, shown].map((a) => a.playState), ["paused", "running", "running"]);
  const late = anim(Infinity, false), gone = anim(Infinity, false);
  list.push(late, gone);
  stage.fire("animationstart");
  assert.equal(late.playState, "paused");
  gone.playState = "idle";

  overlay.hidden = true;
  seen();
  assert.deepEqual([loop, late, gone].map((a) => a.playState), ["running", "running", "idle"]);
  assert.equal(stage.on.animationstart.length, 0);
  assert.equal(told, 2);
  delete globalThis.MutationObserver;
});

test("hidden radio bars and dark rush edges don't animate", () => {
  assert.match(read("qb/fp/hud-live-radio.css"), /\.hud-radio:is\(\.hud-away, \[data-wait\]\) \.hud-wave i \{ animation-play-state: paused; \}/);
  assert.match(read("qb/fp/hud-live-choice.css"), /\.hud-rush\.urgent\.dark \.hud-rush-arc \{\s*animation-play-state: paused;/);
});

// ------------------------------------------------------------ forced layouts
test("the moment strip reads the stage's size only where it matters", () => {
  let reads = 0;
  const stage = { get clientWidth() { reads++; return 390; }, get clientHeight() { reads++; return 844; } };
  const app = { game: { mode: "daily" }, state: { phase: "dead" }, huddle: false, scenario: { moment: { id: "twoMinute", label: "Two-minute drill" }, quarter: "Q4", clock: "1:32", us: 20, them: 24, score: -4 } };
  const strip = createMomentStrip({ app, stage, bar: new El("div"), bug: new El("div") });
  strip.show();
  app.state.phase = "live";
  strip.show();
  assert.equal(reads, 0);
  app.state.phase = "presnap";
  strip.show();
  assert.ok(reads > 0, "at the line the size decides");
});

test("clearance is measured once in a refresh when nothing placed in between needs it", () => {
  const main = read("qb/fp/js/main.js");
  assert.match(main, /refreshHud\(true\);\n\s*syncBottomClearance\(\);/);
  assert.match(main, /if \(synced !== true \|\| presnapHud\.places\(s\) \|\| \(app\.pocket\.mode === "choose" && s\.phase === "live"\)\) syncBottomClearance\(\);/);
  assert.match(main, /const choosing = app\.pocket\.mode === "choose" && s\.phase === "live";/);
});
