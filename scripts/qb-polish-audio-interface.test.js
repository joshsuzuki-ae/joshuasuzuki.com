// First Person's interface cues over the menus and the HUD: one sound a press.
import test from "node:test";
import assert from "node:assert/strict";
import { CUES, isCue, renderCue } from "../qb/fp/js/audio/synth.js";
import { createUiAudio } from "../qb/fp/js/audio/ui.js";
import { createHudCues, hudCue, oneHudCue } from "../qb/fp/js/audio/hud-cues.js";
import { wireMenuCues } from "../qb/fp/js/audio/menu-cues.js";
import { settleMenu } from "../qb/fp/js/audio/interface-menus.js";
import { tick } from "./qb-audio/fp/test-kit.mjs";

// Just enough of a page: listeners, and elements that answer the selectors
// they are told they match.
function target(more = {}) {
  const on = {};
  return {
    ...more,
    addEventListener: (type, fn) => (on[type] ||= []).push(fn),
    fire(type, ev = {}) {
      for (const fn of on[type] || []) fn({ type, ...ev });
    },
  };
}
function el(attrs = {}, { cls = [], is = [], parent = null, kids = {} } = {}) {
  const e = {
    attrs,
    parent,
    tabIndex: 0,
    classList: { contains: (c) => cls.includes(c) },
    getAttribute: (n) => (n in attrs ? attrs[n] : null),
    hasAttribute: (n) => n in attrs,
    matches: (sel) => is.includes(sel),
    closest(sel) {
      for (let x = e; x; x = x.parent) if (x.matches(sel)) return x;
      return null;
    },
    contains(o) {
      for (let x = o; x; x = x.parent) if (x === e) return true;
      return false;
    },
    querySelector: (sel) => kids[sel] || null,
    querySelectorAll: () => [],
  };
  return e;
}

function rig({ menu = false } = {}) {
  let now = 1000;
  const heard = [];
  const sampled = [];
  const { api, inner } = createUiAudio({ store: null, target: null, now: () => (now += 1000) });
  inner.attach({ apply() {}, enabled: () => true, status: () => "ready", play: (n) => (heard.push(n), true), preview: (id) => (sampled.push(id), true) });
  const win = target();
  const card = { hidden: false, wide: false, isConnected: true, classList: { contains: (c) => c === "wide" && card.wide } };
  const doc = target({ activeElement: null, querySelector: (sel) => (sel === "[data-play]" ? card : null) });
  const layer = { children: [1] };
  const root = el({ "data-top": "home" }, { cls: ["qm"], kids: { ".qm-layer": layer } });
  const overlay = { hidden: !menu, firstElementChild: menu ? root : null, contains: () => true, querySelectorAll: () => [] };
  const app = { game: menu ? null : { mode: "daily" }, state: menu ? null : { phase: "presnap" }, pocket: { mode: "set" }, paused: false, frames: [1, 2, 3, 4] };
  const view = { mode: "helmet" };
  const game = { app, view, flow: { loopTape: null }, covered: () => !overlay.hidden, loadingScreen: () => false, lobArmed: () => false };
  const moves = [];
  const hud = createHudCues({ game, inner, api, transition: (n) => moves.push(n), doc });
  wireMenuCues({ api, inner, overlay, win, doc, game });
  const ask = (cue) => win.fire("fp-audio-cue", { detail: { cue } });
  // What one press sounds, through the frame after it.
  const press = async (fn) => {
    heard.length = 0;
    fn();
    await tick();
    if (!menu) hud.tick(0.016);
    await tick();
    return heard.slice();
  };
  if (!menu) hud.tick(0.016);
  return { api, inner, win, doc, card, layer, root, overlay, app, view, game, hud, ask, press, heard, sampled, moves };
}

test("the old cue names stay and the new ones are drawn", () => {
  for (const c of ["move", "select", "start", "back", "open", "close", "tab", "toggleOn", "toggleOff", "adjust", "error", "notify", "arm", "scrub"]) assert.ok(CUES.includes(c), c);
  for (const c of ["pick", "playbook", "situation"]) assert.ok(isCue(c) && renderCue(c).length > 400, c);
});

test("a panel that cued itself is not cued again on a late frame", async () => {
  const r = rig();
  assert.deepEqual(await r.press(() => ((r.app.menu = {}), r.ask("open"))), ["open"]);
  assert.deepEqual(await r.press(() => ((r.app.menu = null), r.ask("close"))), ["close"]);
  assert.deepEqual(await r.press(() => (r.app.drawer = "adjust")), ["open"], "a silent one still gets its guess");
  assert.deepEqual(await r.press(() => ((r.app.drawer = null), r.ask("close"), (r.app.menu = {}), r.ask("open"))), ["open"]);
  assert.deepEqual(await r.press(() => ((r.app.menu = null), r.ask("close"), (r.app.state.audibled = "slant"))), ["select"], "picked by number");
  assert.equal(oneHudCue(["select", "close"]), "select");
});

test("the play card and the camera answer once, by key or by button", async () => {
  const r = rig();
  assert.deepEqual(await r.press(() => (r.card.hidden = true)), ["close"]);
  assert.deepEqual(await r.press(() => (r.ask("open"), (r.card.hidden = false))), ["open"]);
  assert.deepEqual(await r.press(() => (r.card.wide = true)), ["open"]);
  assert.deepEqual(await r.press(() => (r.card.wide = false)), ["close"]);
  assert.deepEqual(await r.press(() => ((r.app.menu = {}), r.ask("open"), (r.card.hidden = true))), ["open"], "the card stepping aside");
  assert.deepEqual(await r.press(() => ((r.app.menu = null), r.ask("close"), (r.card.hidden = false))), ["close"]);
  assert.deepEqual(await r.press(() => (r.view.mode = "sky")), ["tab"]);
  assert.deepEqual(await r.press(() => (r.ask("tab"), (r.view.mode = "helmet"))), ["tab"]);
  assert.deepEqual(await r.press(() => ((r.app.state.phase = "live"), (r.card.hidden = true))), [], "the snap puts the card away");
  assert.deepEqual(await r.press(() => ((r.app.state.phase = "dead"), (r.view.mode = "sky"))), [], "the game's own cut");
  assert.deepEqual(await r.press(() => ((r.app.state = { phase: "presnap" }), (r.view.mode = "helmet"), (r.card.hidden = false))), []);
  r.overlay.hidden = true;
  r.hud.tick(0.016);
  r.view.mode = "sky";
  assert.deepEqual(await r.press(() => (r.overlay.hidden = false)), [], "a camera chosen in the settings");
});

test("the teach tape answers when started and stopped, and ends quietly", async () => {
  const r = rig();
  const loop = () => ((r.app.replay = null), (r.app.loopReplay = {}), (r.game.flow.loopTape = { t: 0 }), (r.view.mode = "sky"));
  const tape = () => ((r.app.loopReplay = null), (r.app.replay = { i: 1, speed: 0.5 }), (r.view.mode = "sky"));
  await r.press(() => ((r.app.state.phase = "dead"), loop()));
  assert.deepEqual(r.moves, ["replay.in"]);
  assert.deepEqual(await r.press(tape), ["select"]);
  assert.deepEqual(await r.press(() => (r.view.mode = "helmet")), ["tab"]);
  assert.deepEqual(await r.press(() => ((r.app.replay.speed = 1), r.ask("adjust"))), ["toggleOff"]);
  assert.deepEqual(await r.press(() => ((r.app.replay.speed = 0.5), r.ask("adjust"))), ["toggleOn"]);
  assert.deepEqual(await r.press(loop), ["close"]);
  assert.deepEqual(await r.press(() => (r.ask("select"), tape())), ["select"]);
  assert.deepEqual(await r.press(() => (loop(), r.ask("close"))), ["close"]);
  await r.press(tape);
  assert.deepEqual(await r.press(() => ((r.app.replay.i = 4.2), loop())), []);
  assert.equal(hudCue("adjust", null, null), "adjust");
});

test("a tempo the player chose answers, and the clock's own does not", async () => {
  const r = rig();
  const g = (r.app.game = { mode: "situation", tempo: false, tempoRegime: "normal" });
  r.hud.tick(0.016);
  assert.deepEqual(await r.press(() => (g.tempo = true)), ["toggleOn"]);
  assert.deepEqual(await r.press(() => (r.ask("toggleOff"), (g.tempo = false))), ["toggleOff"]);
  assert.deepEqual(await r.press(() => Object.assign(g, { tempo: true, tempoRegime: "hurry" })), []);
});

test("a menu press sounds like what it did", () => {
  const A = {};
  const at = (top, more = {}) => ({ root: A, top, depth: 1, asking: false, game: null, mode: null, loading: false, ...more });
  const gone = (game, mode) => ({ root: null, top: null, depth: 0, asking: false, game, mode, loading: false });
  const g = {};
  const paused = (top, more) => at(top, { game: g, mode: "daily", ...more });
  assert.equal(settleMenu(["select", "open"], paused("pause"), paused("pause", { asking: true })), "open");
  assert.equal(settleMenu(["start", "open"], paused("situations"), paused("situations", { asking: true })), "open");
  assert.equal(settleMenu(["select"], at("home"), at("settings", { depth: 2 })), "open");
  assert.equal(settleMenu(["select"], at("controls", { depth: 3 }), at("settings", { depth: 2 })), "back");
  assert.equal(settleMenu(["select"], paused("pause", { asking: true }), at("home", { root: {} })), "back");
  assert.equal(settleMenu(["select"], paused("pause", { asking: true }), gone({}, "daily")), "start");
  assert.equal(settleMenu(["start"], at("home"), gone({}, "daily")), "start");
  assert.equal(settleMenu(["start"], paused("pause"), gone(g, "daily")), "start", "Resume");
  assert.equal(settleMenu(["start"], at("situations"), gone({}, "situation")), "situation");
  assert.equal(settleMenu(["start"], at("home"), { ...gone(null, null), loading: true }, { nav: "featured" }), "situation");
  assert.equal(settleMenu(["select"], at("playbook", { depth: 2 }), at("home")), "playbook");
  assert.equal(settleMenu(["back"], at("playbook", { depth: 2 }), at("home")), "back");
  assert.equal(settleMenu(["select"], at("playbook"), at("playbook"), { row: true }), "pick");
  assert.equal(settleMenu(["select"], at("final-daily"), at("final-daily"), { fold: "true" }), "open");
  assert.equal(settleMenu(["select"], at("home"), at("home")), "select");
  assert.equal(settleMenu(["adjust"], at("settings"), at("settings"), { setting: "choice" }), "select");
  assert.equal(settleMenu(["error"], at("settings"), at("settings"), { setting: "range" }), null);
  assert.equal(settleMenu(["error"], at("home"), at("home")), "error");
  assert.equal(settleMenu(["tab"], at("home"), at("home")), "tab");
});

test("moving the Voices or Effects slider plays a sample of that channel", async () => {
  const r = rig({ menu: true });
  assert.deepEqual(await r.press(() => (r.api.setVolume("voice", 0.5), r.ask("adjust"))), []);
  assert.deepEqual(await r.press(() => (r.api.setVolume("effects", 0.5), r.ask("adjust"))), []);
  assert.deepEqual(r.sampled, ["voice", "effects"]);
  assert.deepEqual(await r.press(() => (r.api.setVolume("master", 0.5), r.ask("adjust"))), ["adjust"]);
  assert.deepEqual(await r.press(() => r.api.setVolume("voice", 0.4)), [], "no press, no sample");
  assert.deepEqual(await r.press(() => r.ask("adjust")), ["adjust"], "another slider");
  assert.deepEqual(await r.press(() => (r.ask("select"), r.api.resetVolumes())), ["select"]);
  assert.equal(r.sampled.length, 2);
  assert.equal(createUiAudio({ store: null, target: null }).inner.preview("voice"), false);
});

test("silent menu presses get a cue and empty ones lose theirs", async () => {
  const r = rig({ menu: true });
  const ROW = "[data-book][aria-current], [data-id][aria-current]";
  const row = el({ "aria-current": "false" }, { is: [ROW, "button, a[href]"], parent: r.root });
  const other = el({}, { is: ["button, a[href]"], parent: r.root });
  const click = () => {
    r.win.fire("pointerdown", { target: row });
    row.attrs["aria-current"] = "true";
    r.win.fire("click", { target: row });
  };
  assert.deepEqual(await r.press(click), ["pick"]);
  assert.deepEqual(await r.press(click), []);
  r.doc.activeElement = row;
  assert.deepEqual(await r.press(() => (r.win.fire("keydown", { key: "Tab", target: row }), (r.doc.activeElement = other))), ["move"]);
  assert.deepEqual(await r.press(() => (r.doc.fire("focusin", { target: row }), r.ask("move"), r.win.fire("keydown", { key: "Home", target: other }))), ["move"]);
  assert.deepEqual(await r.press(() => (r.ask("move"), r.win.fire("keydown", { key: "Home", target: other }))), []);
  assert.deepEqual(await r.press(() => (r.ask("select"), (r.root.attrs["data-top"] = "settings"), r.layer.children.push(2))), ["open"]);
});
