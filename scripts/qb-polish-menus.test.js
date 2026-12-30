"use strict";

// First Person's menus (qb/fp/js/menus): what they say, the settings other
// parts of the game add to them, how the arrow keys move, and their styles.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const ROOT = path.join(__dirname, "..");
const DIR = path.join(ROOT, "qb", "fp");
const load = (file) => import(pathToFileURL(path.join(ROOT, "qb", file)).href);
const menus = (file) => load(`fp/js/menus/${file}`);
const read = (file) => fs.readFileSync(path.join(DIR, file), "utf8");
const bare = (css) => css.replace(/\/\*[\s\S]*?\*\//g, "");

const DAY = "2026-12-29";
const snap = (play, kind = "complete", yards = 8) => ({ concept: "Drive", coverage: "Cover 3", result: { kind, yards, td: false }, grade: { play, ceiling: 1.5, label: "" } });
const daily = (snaps = [], more = {}) => ({ mode: "daily", over: false, index: snaps.length, total: 5, snaps, stats: { att: snaps.length, comp: snaps.length, yds: 16, td: 0, ints: 0, sacks: 0 }, options: { dateKey: DAY, playbook: "mccarthy" }, ...more });

test("every menu module loads, and the page preloads each of them", async () => {
  const files = fs.readdirSync(path.join(DIR, "js", "menus")).filter((f) => f.endsWith(".js"));
  const html = read("index.html");
  for (const f of files) {
    await menus(f);
    assert.ok(html.includes(`./js/menus/${f}`), `${f} is preloaded`);
  }
  const tv = await menus("index.js");
  for (const name of ["wear", "page", "loading", "sheet", "createMenus"]) assert.equal(typeof tv[name], "function", name);
});

test("the link to the main game carries the renderer asked for, and nothing else", async () => {
  const { mainGameHref } = await menus("model.js");
  assert.equal(mainGameHref(""), "../");
  assert.equal(mainGameHref("?debug&date=2026-12-29"), "../");
  assert.equal(mainGameHref("?gfx=new&debug"), "../?gfx=new");
  assert.equal(mainGameHref("?gfx=a%26b"), "../?gfx=a%26b");
  assert.ok(!read("js/menus/index.js").includes('"../"'), "every link goes through mainGameHref");
});

test("team colors read on the dark ground and under white type", async () => {
  const { look, contrast, matchup } = await menus("model.js");
  const { TEAMS, HISTORICAL_TEAMS } = await load("js/render/teams.js");
  for (const [code, team] of Object.entries({ ...TEAMS, ...HISTORICAL_TEAMS })) {
    const t = look(team);
    assert.ok(contrast(t.glow, "#12141a") >= 4.5, `${code}: ${t.glow} on the ground`);
    assert.ok(contrast(t.wash, "#ffffff") >= 4.5, `${code}: white on ${t.wash}`);
  }
  const [home, away] = Object.values(TEAMS);
  assert.equal(matchup(null), null);
  const m = matchup({ home, away, road: true, time: "night" }, { kind: "wind", mph: 14 });
  assert.equal(m.us.name, away.label);
  assert.equal(m.joiner, "at");
  assert.equal(m.kickoff, "Night game");
  assert.equal(m.sky, "14 mph wind");
});

test("the start menu reads the Daily's saved progress and results as they were kept", async () => {
  const { dailyState, history, discardAsk } = await menus("model.js");
  const { saveDailyResume } = await load("fp/js/resume.js");
  const fresh = dailyState({}, DAY, "mccarthy");
  assert.equal(fresh.status, "new");
  assert.equal(fresh.date, "Tuesday, Dec 29");
  assert.deepEqual(fresh.marks, ["next", "open", "open", "open", "open"]);
  assert.equal(discardAsk(fresh), null);

  const prefs = {};
  saveDailyResume(prefs, daily([snap(1.2), snap(-1.5, "int", 0)]), DAY);
  const mid = dailyState(prefs, DAY, "mccarthy");
  assert.equal(mid.status, "resume");
  assert.equal(mid.progress.snap, 3);
  assert.deepEqual(mid.marks, ["dime", "danger", "next", "open", "open"]);
  assert.match(discardAsk(mid).say, /2 snaps/);

  const other = dailyState(prefs, DAY, "reid");
  assert.equal(other.status, "other");
  assert.equal(other.progress.book, "mccarthy");
  assert.ok(discardAsk(other, "reid").danger);

  const done = { daily: { [DAY]: { grade: 72.5, rating: 101, marks: ["dime", "plus", "even", "minus", "bogus"], done: true }, "2026-12-27": { grade: 81, done: true }, "2026-12-28": { done: false }, "2026-12-30": { grade: 99, done: true } } };
  const end = dailyState(done, DAY, "mccarthy");
  assert.equal(end.status, "done");
  assert.equal(end.result.text, "72.5");
  assert.equal(end.result.tone, "good");
  assert.equal(end.marks[4], "none");
  const past = history(done, DAY);
  assert.equal(past.played, 2);
  assert.equal(past.best, "81.0");
  assert.deepEqual(past.recent.map((d) => d.key), [DAY, "2026-12-27"]);
  assert.deepEqual(history({}, DAY), { played: 0, best: null, recent: [] });
});

test("every playbook and every play in it can be shown", async () => {
  const { bookCards, bookDiagram, DIAGRAM } = await menus("model.js");
  const { PLAYBOOKS, PLAYBOOK_ORDER } = await load("js/sim/playbooks.js");
  assert.deepEqual(bookCards().map((c) => c.id), PLAYBOOK_ORDER);
  for (const c of [...bookCards(), ...bookCards("book")]) {
    assert.equal(c.name, PLAYBOOKS[c.id].displayName);
    assert.ok(c.say && c.style && c.plays.length && c.look.code);
    for (const p of c.plays) {
      const men = bookDiagram(c.id, p.i, c.pool);
      assert.equal(men.length, 11, `${c.id} ${p.name}`);
      for (const m of men) for (const q of [m, ...m.route]) assert.ok(Number.isFinite(q.x) && Number.isFinite(q.y) && q.y <= DIAGRAM.ahead + 0.01, `${c.id} ${p.name}: ${m.label}`);
    }
  }
});

test("every situation has what its card shows", async () => {
  const { situationCards, situationGroups, situationCount, spotWords, downWords } = await menus("model.js");
  const cards = situationCards();
  assert.equal(cards.length, situationCount);
  assert.equal(situationGroups.reduce((n, g) => n + g.count, 0), situationCount);
  for (const c of cards) {
    for (const k of ["name", "event", "clock", "need", "brief", "down", "ball", "period", "level"]) assert.ok(c[k], `${c.id}: ${k}`);
    assert.ok(c.us.code && c.them.code && c.us.wash);
  }
  assert.equal(spotWords(25), "Own 25");
  assert.equal(spotWords(50), "Midfield");
  assert.equal(spotWords(88), "Opp 12");
  assert.equal(downWords(2, 7, 40), "2nd & 7");
  assert.equal(downWords(1, 10, 94), "1st & Goal");
});

test("leaving a game asks first, and says whether progress is kept", async () => {
  const { leaveAsk, gameState, situationCards } = await menus("model.js");
  const g = daily([snap(0.8), snap(0.2)]);
  const st = gameState(g, null, DAY);
  assert.equal(st.snap, 3);
  assert.equal(st.kept, true);
  assert.deepEqual(st.marks, ["plus", "even", "next", "open", "open"]);
  assert.equal(leaveAsk(g, "restart", { dateKey: DAY }).danger, true);
  assert.equal(leaveAsk(g, "book", { dateKey: DAY, book: "reid" }).danger, true);
  assert.equal(leaveAsk(g, "quit", { dateKey: DAY }).danger, false);
  assert.match(leaveAsk(g, "quit", { dateKey: DAY }).say, /saved/);
  assert.equal(leaveAsk(daily(), "main", { dateKey: DAY }).danger, false);
  for (const what of ["quit", "main", "switch"]) assert.equal(leaveAsk(g, what, { dateKey: DAY, to: "x", pending: true }).danger, true, what);
  assert.equal(leaveAsk(daily([], { over: true }), "quit", { dateKey: DAY }), null);
  assert.equal(leaveAsk(null, "quit", { dateKey: DAY }), null);

  const card = situationCards()[0];
  const s = { ...daily(), mode: "situation", situation: card.sit, sitGame: { series: { ...card.sit.start } } };
  for (const what of ["restart", "quit", "switch", "book", "main"]) assert.equal(leaveAsk(s, what, { dateKey: DAY, book: "reid", to: "x" }).danger, true, what);
  const now = gameState(s, null, DAY);
  assert.equal(now.kind, "situation");
  assert.equal(now.us.points, card.us.points);
  assert.equal(now.los, card.los);
  assert.equal(now.stats.length, 4);
});

test("the end screens say how the game went", async () => {
  const { dailyFinal, situationFinal, verdictOf, snapRow, situationCards, creditRow } = await menus("model.js");
  const f = dailyFinal(daily([snap(1.5), snap(0.5), snap(0), snap(-0.5, "incomplete", 0), snap(null, "run", 4)], { over: true, kept: { grade: 70 } }), DAY);
  assert.equal(f.snaps.length, 5);
  assert.equal(f.snaps[3].grade, "-0.5");
  assert.equal(f.snaps[3].outcome, "Incomplete");
  assert.match(f.ceiling, /Best possible today/);
  assert.match(f.kept, /70\.0/);
  assert.equal(f.replay, true);
  assert.equal(dailyFinal(daily([], { over: true }), DAY).band, "Not graded");
  assert.equal(snapRow({ result: { kind: "complete", yards: 20, td: true }, grade: { play: 2 } }).outcome, "Touchdown +20");

  const card = situationCards()[0];
  const g = { ...daily([snap(1)]), mode: "situation", situation: card.sit, sitGame: { over: { status: "win", achieved: true, us: 24, them: 23, reason: "You won it.", drives: [{ side: "us", kind: "td", points: 7, plays: 6 }] } } };
  const s = situationFinal(g);
  assert.equal(s.tone, "good");
  assert.equal(s.us.points, 24);
  assert.deepEqual([s.drives[0].text, s.drives[0].points, s.drives[0].plays, s.drives[0].ours], ["Touchdown", "+7", "6 plays", true]);
  assert.equal(verdictOf({ goal: { kind: "tie_or_win" } }, { achieved: true, status: "tie" }).text, "Overtime forced");
  assert.equal(verdictOf({ goal: { kind: "win" } }, { achieved: false, status: "loss" }).tone, "bad");
  assert.deepEqual(creditRow("Type: someone"), { head: "Type", text: "someone" });
  assert.deepEqual(creditRow("no subject"), { head: "", text: "no subject" });
});

test("arrow keys go to what lies that way", async () => {
  const { nearest, along } = await menus("nav.js");
  const r = (left, top, w = 100, h = 40) => ({ left, top, right: left + w, bottom: top + h });
  const grid = [r(0, 0), r(120, 0), r(0, 60), r(120, 60), r(400, 50)];
  assert.equal(nearest(grid[0], grid, "right"), 1);
  assert.equal(nearest(grid[0], grid, "down"), 2);
  assert.equal(nearest(grid[3], grid, "up"), 1);
  assert.equal(nearest(grid[3], grid, "left"), 2);
  assert.equal(nearest(grid[0], grid, "up"), -1);
  assert.equal(nearest(grid[1], grid, "right"), 4);
  assert.equal(along(0, -1, 3), 0);
  assert.equal(along(0, -1, 3, true), 2);
  assert.equal(along(2, 1, 3, true), 0);
  assert.equal(along(0, 1, 0), -1);
});

test("a swipe up a slider scrolls past it, and a tap or sideways drag sets it", async () => {
  const { touchSlide } = await menus("nav.js");
  const on = {};
  const input = { addEventListener: (k, fn) => (on[k] = fn), getBoundingClientRect: () => ({ left: 0, width: 100 }) };
  const got = [];
  const native = touchSlide(input, { min: 0, max: 1, step: 0.1 }, (v) => got.push(Math.round(v * 10) / 10), 0);
  const touch = (k, x, y) => on[k]({ touches: [{ clientX: x, clientY: y }], cancelable: true, preventDefault() {} });
  assert.ok(native());
  touch("touchstart", 50, 50);
  assert.ok(!native(), "the browser's own jump waits");
  touch("touchmove", 52, 20);
  touch("touchend");
  assert.deepEqual(got, []);
  touch("touchstart", 30, 50);
  touch("touchend");
  assert.deepEqual(got, [0.3]);
  touch("touchstart", 30, 50);
  touch("touchmove", 70, 53);
  touch("touchend");
  assert.deepEqual(got, [0.3, 0.7]);
  on.pointerdown({ pointerType: "mouse" });
  assert.ok(native(), "a mouse works as ever");

  // Another guard on the same slider puts back an old value after a drag.
  const heard = new Map();
  const doc = { addEventListener: (k, fn) => heard.set(k, fn), removeEventListener: (k) => heard.delete(k) };
  const shared = { ...input, ownerDocument: doc, value: 1 };
  let kept = 1;
  touchSlide(shared, { min: 0, max: 1, step: 0.1 }, (v) => (shared.value = kept = v), 0, () => (shared.value = kept));
  touch("touchstart", 80, 50);
  touch("touchmove", 40, 50);
  heard.get("input")({ target: shared });
  shared.value = 1;
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(shared.value, kept);
  shared.value = 1;
  touch("touchend");
  assert.equal(shared.value, kept);
  on.pointerdown({ pointerType: "mouse" });
  assert.equal(heard.size, 0);
});

test("the backdrop camera stays in the stadium and moves the formation where the menu asks", async () => {
  const { backdropCam } = await menus("backdrop.js");
  for (const los of [1, 20, 50, 80, 99]) for (const ballX of [23.5, 26.7, 30]) for (const aspect of [0.46, 1.6, 2.16]) {
    const cam = backdropCam({}, { los, ballX }, { x: -0.1, y: -0.2 }, aspect, undefined, 0.65);
    for (const k of ["x", "y", "z", "yaw", "pitch", "fov"]) assert.ok(Number.isFinite(cam[k]), k);
    assert.ok(cam.x >= -6 && cam.x <= 59 && cam.y >= -16 && cam.y <= 116 && cam.fov <= 80);
  }
  const s = { los: 40, ballX: 26.7 };
  const mid = backdropCam({}, s, { x: 0, y: 0 });
  const moved = backdropCam({}, s, { x: 0.2, y: 0.2 });
  assert.ok(moved.yaw > mid.yaw && moved.pitch > mid.pitch);
});

test("settings from other parts of the game are checked, kept and grouped", async () => {
  const S = await menus("settings.js");
  const seen = [];
  const off = S.onSettingChange((id, v) => seen.push([id, v]));
  const drop = [
    S.registerSetting({ id: "t.b", group: "Audio", label: "B", type: "range", min: 0, max: 10, step: 2, default: 4 }),
    S.registerSetting({ id: "t.a", group: "Game", label: "A", type: "choice", options: [["x", "X"], { value: "y", label: "Y" }] }),
    S.registerSetting({ id: "t.c", group: "Extra", label: "C", type: "toggle", when: (c) => c.inGame }),
    S.registerSetting({ id: "t.d", group: "Game", order: 1, label: "D", type: "action", run() {} }),
  ];
  assert.deepEqual(S.settingGroups({}).map((g) => g.name), ["Game", "Audio"]);
  assert.deepEqual(S.settingGroups({ inGame: true }).map((g) => g.name), ["Game", "Audio", "Extra"]);
  assert.deepEqual(S.settingGroups({})[0].items.map((d) => d.id), ["t.d", "t.a"]);
  assert.equal(S.settingValue("t.a"), "x");
  assert.equal(S.setSetting("t.a", "z"), "x");
  assert.equal(S.setSetting("t.b", 7.2), 8);
  assert.equal(S.setSetting("t.b", 99), 10);
  assert.deepEqual(seen, [["t.b", 8], ["t.b", 10]]);
  assert.throws(() => S.registerSetting({ id: "t.e", label: "E", type: "choice", options: [] }));
  assert.throws(() => S.registerSetting({ id: "t.e", label: "E", type: "nope" }));
  off();
  drop.forEach((d) => d());
  assert.deepEqual(S.settingGroups({ inGame: true }), []);

  const legacy = [["Group", [[["W", "A"], "Move"]]]];
  assert.deepEqual(S.controlsFor("keys", legacy)[0].rows[0], { keys: ["W", "A"], gesture: "", action: "Move", hint: "" });
  assert.equal(S.controlGroups([["Drag", "Look"]])[0].rows[0].gesture, "Drag");
  S.registerControls(() => ({ keys: [{ id: "basics", title: "Basics", rows: [{ keys: ["Space"], action: "Snap" }] }] }));
  assert.equal(S.controlsFor("keys", legacy)[0].id, "basics");
  assert.equal(S.controlsFor("touch", [["Drag", "Look"]])[0].rows[0].action, "Look");
  S.registerControls(null);
});

test("settings queued before the menu exists are taken in", async () => {
  const S = await menus("settings.js");
  const win = new EventTarget();
  let v = "enhanced";
  win.fpMenusQueue = [{ id: "graphics.renderer", group: "Graphics", type: "choice", label: "Graphics mode", options: [["enhanced", "Enhanced"], ["standard", "Standard"]], get: () => v, set: (x) => (v = x) }, { id: "" }];
  const heard = [];
  win.addEventListener("fp-setting-change", (e) => heard.push(e.detail.id));
  const warn = console.warn;
  console.warn = () => {};
  const api = S.exposeMenus(win);
  console.warn = warn;
  assert.equal(win.fpMenus, api);
  assert.equal(S.settingGroups({})[0].name, "Graphics");
  api.set("graphics.renderer", "standard");
  assert.equal(v, "standard");
  assert.deepEqual(heard, ["graphics.renderer"]);
  win.fpMenusQueue.push({ id: "late", label: "Late", type: "toggle" });
  assert.ok(S.hasSetting("late"));
  S.registerSetting({ id: "late", label: "Late" })();
  S.registerSetting({ id: "graphics.renderer", label: "x" })();
});

test("sound, controls, the tutorial and loading progress join the menu only where they exist", async () => {
  const B = await menus("bridge.js");
  const S = await menus("settings.js");
  B.joinOthers({});
  assert.deepEqual(S.settingGroups({}), []);
  assert.equal(B.guideOf({}), null);
  assert.equal(B.loadProgress(null), null);
  assert.equal(B.loadProgress({}), null);
  assert.equal(B.loadProgress({ progress: null }), null);
  assert.deepEqual(B.loadProgress({ progress: { stage: "build", share: 1.4 } }), { stage: "build", share: 1, words: "Building the stadium" });

  const vol = { master: 0.5 };
  const opt = { sens: 1, stick: true };
  let g = "enhanced";
  const win = {
    fpAudio: { CHANNELS: [{ id: "master", label: "Volume" }], getVolume: (i) => vol[i], setVolume: (i, v) => (vol[i] = v), resetVolumes() {} },
    fpControls: {
      options: () => [{ id: "sens", kind: "range", label: "Sensitivity", min: 0.5, max: 2, step: 0.1, default: 1, device: "all" }, { id: "stick", kind: "toggle", label: "Stick", default: true, device: "touch" }],
      get: (i) => opt[i], set: (i, v) => (opt[i] = v), reset() {},
      bindings: ({ device }) => [{ id: "basics", title: device, rows: [{ keys: ["Space"], action: "Snap" }] }],
      guide: { status: "new", replay: () => false },
    },
    fpGraphics: { get: () => g, set: (v) => (g = v) },
  };
  B.joinOthers(win);
  B.joinOthers(win);
  const ids = (ctx) => S.settingGroups(ctx).flatMap((x) => x.items.map((d) => d.id));
  assert.deepEqual(ids({ touch: false }), ["controls.sens", "controls.reset", "audio.master", "audio.reset", "graphics.renderer"]);
  assert.ok(ids({ touch: true }).includes("controls.stick"));
  assert.ok(win.fpAudio.ownSettings && win.fpControls.ownSettings);
  S.setSetting("audio.master", 0.8);
  S.setSetting("controls.sens", 1.5);
  S.setSetting("graphics.renderer", "standard");
  assert.deepEqual([vol.master, opt.sens, g], [0.8, 1.5, "standard"]);
  assert.equal(S.controlsFor("touch", [])[0].title, "touch");
  const guide = B.guideOf(win);
  assert.equal(guide.label, "How to play");
  assert.equal(guide.replay(), false);
  assert.equal(B.guideOf(win), null, "a tutorial that isn't there stops being offered");
  let attached = null;
  const other = { fpControls: { guide: { status: "new", replay: () => true }, attachGuide: (x) => (attached = x) } };
  B.watchGuide({});
  B.watchGuide(other);
  const stub = { available: false };
  other.fpControls.attachGuide(stub);
  assert.equal(attached, stub);
  assert.equal(B.guideOf(other), null);
  other.fpControls.attachGuide({});
  assert.ok(B.guideOf(other));
  for (const id of ids({ touch: true })) S.registerSetting({ id, label: "x" })();
  S.registerControls(null);

  B.joinGate({});
  B.joinGate({ gfxSetting: () => null });
  assert.ok(!S.hasSetting("graphics.renderer"));
  let pick = "enhanced";
  B.joinGate({ gfxSetting: () => ({ value: pick, options: [["enhanced", "Enhanced"], ["standard", "Standard"]], note: "", set: (v) => (pick = v) }) });
  S.setSetting("graphics.renderer", "standard");
  assert.equal(pick, "standard");

  const target = new EventTarget();
  let cue = null;
  target.addEventListener("fp-audio-cue", (e) => (cue = e.detail.cue));
  B.cue("select", target);
  assert.equal(cue, "select");
});

test("the menus' styles keep to the page's policy and move only what the compositor moves", () => {
  const tokens = bare(read("menus-tokens.css"));
  const sheets = fs.readdirSync(DIR).filter((f) => /^menus(-[a-z-]+)?\.css$/.test(f) && f !== "menus-tokens.css");
  for (const f of sheets) assert.ok(read("index.html").includes(`./${f}?`), `${f} is loaded`);
  const css = bare(sheets.map(read).join("\n"));
  const fonts = [...tokens.matchAll(/url\("([^"]+)"\)/g)].map((m) => m[1]);
  assert.equal(fonts.length, 4);
  for (const f of fonts) assert.ok(fs.existsSync(path.join(DIR, f)), f);
  assert.ok(fs.existsSync(path.join(DIR, "fonts", "menus", "CREDITS.md")));
  for (const text of [tokens, css]) {
    assert.ok(!/https?:\/\/|url\(["']?(data|blob):/.test(text));
    assert.ok(!/backdrop-filter/.test(text), "no blur");
  }
  const frames = [...css.matchAll(/@keyframes [\w-]+ \{((?:[^{}]*\{[^{}]*\})*)\s*\}/g)];
  assert.equal(frames.length, (css.match(/@keyframes/g) || []).length);
  for (const [, body] of frames) for (const [, prop] of body.matchAll(/([a-z-]+)\s*:/g)) assert.ok(["transform", "opacity"].includes(prop), `${prop} is animated`);
  for (const [, name] of css.matchAll(/var\((--ds-[\w-]+)/g)) assert.ok(tokens.includes(`${name}:`), `${name} is a token`);
  assert.match(css, /prefers-reduced-motion/);
  for (const f of fs.readdirSync(path.join(DIR, "js", "menus"))) {
    const src = read(`js/menus/${f}`);
    assert.ok(!/innerHTML|setAttribute\("style"|Math\.random/.test(src), f);
    assert.ok(!/madden/i.test(src) && !/\b(EA|PFF)\b/.test(src), f);
  }
});

test("Escape goes back a screen and closes one opened by itself over the game", async (t) => {
  const { createShell } = await menus("shell.js");
  class Node {
    dataset = {};
    hidden = false;
    parentNode = null;
    setAttribute() {}
    hasAttribute() { return false; }
    querySelectorAll() { return []; }
    contains() { return false; }
    focus() {}
    append(...kids) { for (const k of kids) k.parentNode = this; }
    remove() { this.parentNode = null; }
  }
  const keys = [];
  Object.assign(globalThis, {
    Node,
    document: { createElement: () => new Node(), activeElement: null },
    window: { addEventListener: (name, fn) => name === "keydown" && keys.push(fn) },
    MutationObserver: class { observe() {} },
  });
  t.after(() => { for (const k of ["Node", "document", "window", "MutationObserver"]) delete globalThis[k]; });
  const overlay = new Node();
  let closed = 0;
  const shell = createShell({ overlay, open: (root) => overlay.append(root), close: () => closed++ });
  const esc = () => keys[0]({ code: "Escape", preventDefault() {}, stopPropagation() {} });
  const screen = (id) => ({ id, el: new Node() });

  shell.show(screen("home"));
  shell.push(screen("controls"));
  esc();
  assert.equal(shell.top.id, "home");
  esc();
  assert.equal(closed, 0, "the start menu stays");

  shell.root.remove();
  shell.push(screen("controls"));
  assert.equal(shell.root.dataset.kind, "alone");
  shell.push(screen("settings"));
  esc();
  assert.equal(shell.top.id, "controls");
  esc();
  assert.equal(closed, 1, "back to the game");
});

test("main.js hands the menus everything they ask of it", () => {
  const main = read("js/main.js");
  const at = main.indexOf("tv.createMenus({");
  assert.ok(at > 0);
  const given = main.slice(at, main.indexOf("\n});", at));
  const asked = new Set([...read("js/menus/index.js").matchAll(/host\.(\w+)/g)].map((m) => m[1]));
  for (const k of asked) assert.match(given, new RegExp(`\\n  (async )?${k}\\b`), `host.${k}`);
});

test("the game's own controls, volumes and graphics choice each get one row and work", async () => {
  const B = await menus("bridge.js");
  const S = await menus("settings.js");
  const { createControlsApi } = await load("fp/js/controls/api.js");
  const { createUiAudio, CHANNELS } = await load("fp/js/audio/ui.js");
  const { nextGate } = await load("fp/js/picture-next.js");
  const drop = (id) => S.registerSetting({ id, label: "x" })();
  drop("graphics.renderer");
  const memory = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) }; };

  const win = new EventTarget();
  win.fpControls = createControlsApi({ storage: memory(), tell() {} });
  win.fpAudio = createUiAudio({ store: memory(), target: null }).api;
  const device = { side: 900, memory: 8, webgl: true, hardware3d: true, halfFloat: true };
  const gate = nextGate("?gfx=new", { device, storage: memory(), page: win, load: () => ({}) });
  S.exposeMenus(win);
  B.watchGuide(win);
  win.fpControls.attachGuide({ available: false, status: "new", replay: () => false });
  assert.equal(B.guideOf(win), null, "no tutorial action before there is a tutorial");
  win.fpControls.attachGuide({ status: "done", replay: () => true });
  assert.ok(B.guideOf(win));
  B.joinOthers(win);
  B.joinOthers(win);
  assert.deepEqual(win.fpControls.legacySettings(), []);
  assert.ok(win.fpAudio.ownSettings);

  const rows = (ctx) => S.settingGroups(ctx).flatMap((g) => g.items);
  for (const touch of [false, true]) {
    const all = rows({ touch });
    assert.equal(new Set(all.map((d) => d.label)).size, all.length, "no row twice");
    const opts = win.fpControls.options({ device: touch ? "touch" : "desktop" });
    assert.deepEqual(all.filter((d) => d.group === "Controls").map((d) => d.id), [...opts.map((o) => `controls.${o.id}`), "controls.reset"]);
    for (const o of opts) {
      const next = o.kind === "toggle" ? !o.default : o.kind === "range" ? o.max : o.choices.find((c) => c.value !== o.default).value;
      S.setSetting(`controls.${o.id}`, next);
      assert.equal(win.fpControls.get(o.id), next, o.id);
      assert.equal(S.settingValue(`controls.${o.id}`), next, o.id);
    }
    const move = all.find((d) => d.id === "controls.moveRelative");
    assert.equal(move.dim({ touch }), touch, "on touch the move direction dims with the stick off");
    all.find((d) => d.id === "controls.reset").run();
    assert.equal(move.dim({ touch }), false);
    for (const o of opts) assert.equal(S.settingValue(`controls.${o.id}`), o.default, o.id);
  }

  const all = rows({});
  assert.deepEqual(win.fpAudio.CHANNELS.map((c) => c.id), CHANNELS.map((c) => c.id));
  const audio = all.filter((d) => d.group === "Audio");
  assert.deepEqual(audio.map((d) => d.id), [...CHANNELS.map((c) => `audio.${c.id}`), "audio.reset"]);
  for (const c of CHANNELS) {
    S.setSetting(`audio.${c.id}`, 0.4);
    assert.equal(win.fpAudio.getVolume(c.id), 0.4);
  }
  audio.at(-1).run();
  assert.equal(S.settingValue("audio.master"), win.fpAudio.getVolume("master"));
  assert.notEqual(S.settingValue("audio.master"), 0.4);

  assert.deepEqual(all.filter((d) => d.group === "Graphics").map((d) => d.id), ["graphics.renderer"]);
  assert.equal(S.settingValue("graphics.renderer"), "enhanced");
  S.setSetting("graphics.renderer", "standard");
  assert.equal(gate.setting().value, "standard");
  gate.setting().set("enhanced");
  assert.equal(S.settingValue("graphics.renderer"), "enhanced");

  for (const [kind, dev] of [["keys", "desktop"], ["touch", "touch"]]) {
    const want = win.fpControls.bindings({ device: dev }).filter((g) => g.rows.length);
    assert.deepEqual(S.controlsFor(kind, []).map((g) => [g.id, g.rows.length]), want.map((g) => [g.id, g.rows.length]));
  }
  for (const d of [...rows({ touch: true }), ...rows({ touch: false })]) drop(d.id);
  S.registerControls(null);
});

test("the menus word a snap as the result bar does, also after a resume", async () => {
  const { snapRow, tellSnap } = await menus("model.js");
  const { snapshotDaily, applyDailyResume } = await load("fp/js/resume.js");
  const { reasonOf } = await load("fp/js/hud/result-model.js");
  const a = snap(1.2, "complete", 13), b = snap(-0.5, "incomplete", 0), c = snap(-1.5, "sack", -7);
  a.firstDown = true;
  a.scenario = { down: 3, togo: 12, los: 30 };
  a.grade.why = "The right read.";
  b.result.why = "thrown away";
  b.grade.label = "Throwaway";
  c.grade.label = "Sack";
  c.grade.why = "Held it: H was the answer at 1.92 s.";
  const want = reasonOf(null, c).text;
  assert.notEqual(want, c.grade.why);
  for (const x of [a, b, c]) tellSnap(x, {});
  const said = (g) => g.snaps.map((x, i) => { const r = snapRow(x, i); return [r.outcome, r.label, r.why]; });
  const g = daily([a, b, c]);
  assert.deepEqual(said(g).map((r) => r.slice(0, 2)), [["First down +13", "Dime"], ["Throwaway", "Minus play"], ["Sacked -7", "Danger play"]]);
  assert.equal(said(g)[2][2], want);
  const again = daily();
  assert.equal(applyDailyResume(again, JSON.parse(JSON.stringify(snapshotDaily(g, DAY)))), true);
  assert.deepEqual(said(again), said(g));
  assert.equal(again.snaps[0].told.down, "3rd & 12");
  assert.equal(snapRow({ ...a, told: {} }).outcome, said(g)[0][0], "a damaged record falls back");
  assert.equal(snapRow({ result: { kind: "int", yards: 0, pick6: true }, grade: { play: -2, label: "Pick" } }).outcome, "Pick six");
  assert.equal(snapRow({ result: {}, grade: {} }).outcome, "");
});

test("the pause menu agrees with the score bug and the card in play", async () => {
  const { gameState, situationCards, situationCard } = await menus("model.js");
  for (const c of situationCards()) assert.deepEqual([c.us.code, c.them.code], [c.sit.offense, c.sit.defense], c.id);
  const card = situationCard("2003-mnf-colts-down-21-bucs");
  const at = (more = {}, game = {}, elapsed = null) => gameState({ ...daily(), mode: "situation", situation: card.sit, sitGame: { series: { ...card.sit.start, ...more } }, ...game }, null, DAY, elapsed);
  const us = card.sit.start.us;
  assert.equal(at().need, "Three scores");
  const tried = at({ us: us + 6, down: 2, togo: 1, los: 99, pendingTry: { atClock: 200 } });
  assert.deepEqual([tried.down, tried.ball, tried.los, tried.need], ["Touchdown, try next", "Opp 2", 98, "Two scores after the try"]);
  assert.equal(at({ us: us + 6, pendingTry: {} }, { pendingTwoPt: true }).down, "2-pt try");
  assert.equal(at({ us: us + 8 }).need, "Two scores");
  assert.equal(at({ us: us + 14 }).need, "Touchdown to tie");
  assert.equal(at({ us: us + 22 }).need, "Run out the clock");
  assert.equal(at({ clock: 0, over: { kind: "clock" } }).need, "", "nothing is needed after the final whistle");
  assert.equal(at({ clock: 100, over: { kind: "int" } }).need, "Three scores");
  assert.equal(at({ clock: 100 }, {}, 2).clock, "1:38");
  assert.equal(at({ clock: 100, untimedDown: true }, {}, 2).clock, "1:40");
});

test("what a situation still needs counts the points scored and the goal it is judged on", async () => {
  const { needLive, situationCards, situationCard } = await menus("model.js");
  for (const c of situationCards()) assert.equal(needLive(c.sit, c.sit.start), c.need, c.id);
  const after = (sit, us, them) => needLive(sit, { ...sit.start, us: sit.start.us + us, them: sit.start.them + them });
  const td = situationCard("2016-wc-packers-q2-halftime-td").sit;
  assert.equal(after(td, 7, 0), "No more points");
  assert.equal(after(td, 3, 0), "Field goal before the half");
  assert.equal(after(td, 3, 7), "Touchdown before the half");
  assert.equal(after(td, 0, 8), "Two scores before the half", "no two-point try is offered");
  assert.equal(after(situationCard("sb57-eagles-q2-halftime-fg").sit, 7, 7), "No more points");
  const win = situationCards().find((c) => c.sit.goal.kind === "win").sit;
  assert.equal(after(win, 0, 3), "Touchdown to win");
  assert.equal(after(win, 0, 6), "Touchdown to win");
  assert.equal(after(win, 0, 7), "Two scores", "no two-point try is offered");
  assert.equal(after(win, 0, 14), "Three scores");
});

test("a snap whose film is still running counts in the question about leaving", async () => {
  const { leaveAsk } = await menus("model.js");
  const g = daily();
  assert.match(leaveAsk(g, "quit", { dateKey: DAY, filmed: true }).say, /first snap is saved/);
  assert.match(leaveAsk(g, "main", { dateKey: DAY, filmed: true }).say, /saved/);
  assert.equal(g.snaps.length, 0);
});

test("raising Quality from Low brings in the enhanced graphics the setting shows", async () => {
  const { createGate, createSwitchingWorld } = await load("js/gameday/gfx-gate.js");
  const m = new Map();
  const world = () => ({ resize() {}, setQuality() {}, onLost() {}, dispose() {}, prepare: async () => {} });
  const gate = createGate({ flag: "new", device: { side: 900, memory: 8, webgl: true, hardware3d: true, halfFloat: true }, storage: { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) }, load: () => ({ createWorld: world }) });
  let quality = "low";
  const w = createSwitchingWorld({}, { gate, mount: world, swap: (c) => c, quality: () => quality, first: null, later: (fn) => fn() });
  await w.change({ key: "a", time: "dusk", weather: "clear", road: false, home: {} });
  assert.deepEqual([w.renderer, gate.setting().value], ["current", "standard"]);
  w.resize(1280, 720);
  assert.equal(w.renderer, "current");
  quality = "high";
  w.resize(1280, 720);
  await w.settled();
  assert.deepEqual([w.renderer, gate.setting().value], ["new", "enhanced"]);
  w.dispose();
});
