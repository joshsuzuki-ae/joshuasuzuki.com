// The audible menu of First Person: its keys, how its names fit, and the
// room it takes.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { shippedSnaps, atLine, BROKEN } from "./qb-sim/hud-snaps.mjs";
import { command } from "../qb/js/sim/engine.js";
import { FORMATIONS } from "../qb/js/sim/offense.js";
import { AUDIBLE_PLAYS } from "../qb/js/sim/audible-codes.js";
import { PLAYBOOK_ORDER, bookSetup } from "../qb/js/sim/playbooks.js";
import { dailyBookSetup } from "../qb/js/sim/daily-plays.js";
import { layoutCardMarkers } from "../qb/fp/js/play-card.js";
import { keyCode } from "../qb/fp/js/controls/keys.js";
import { PREVIEW, PREVIEW_TOUCH, audibleModel, audiblePreview, audibleKey, capsWidth, nameFit } from "../qb/fp/js/hud/presnap-model.js";
import { createAudibles } from "../qb/fp/js/hud/presnap-audibles.js";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), "utf8");
const snaps = shippedSnaps(300);

test("arrows move the highlight around the menu and Enter picks it", () => {
  assert.deepEqual(audibleKey("ArrowDown", 0, 4), { at: 1, pick: false });
  assert.deepEqual(audibleKey("ArrowDown", 3, 4), { at: 0, pick: false });
  assert.deepEqual(audibleKey("ArrowUp", 0, 4), { at: 3, pick: false });
  assert.deepEqual(audibleKey("Enter", 2, 4), { at: 2, pick: true });
  assert.deepEqual(audibleKey(keyCode({ code: "NumpadEnter" }), 1, 4), { at: 1, pick: true });
  assert.deepEqual(audibleKey(keyCode({ key: "Enter" }), 1, 4), { at: 1, pick: true });
  for (const code of ["Space", "Digit1", "KeyA", "Escape", "ArrowLeft", "ArrowRight", "Tab"]) assert.equal(audibleKey(code, 1, 4), null, `${code} stays the game's`);
  assert.equal(audibleKey("Enter", 0, 0), null, "an empty menu takes no keys");
});

// Just enough of a page to build the menu and press keys in it.
class FakeNode {
  constructor() {
    this.kids = [];
    this.parentNode = null;
  }
  get firstChild() {
    return this.kids[0] || null;
  }
  append(...n) {
    for (const k of n) {
      k.parentNode = this;
      this.kids.push(k);
    }
  }
  removeChild(k) {
    this.kids.splice(this.kids.indexOf(k), 1);
  }
}
class FakeEl extends FakeNode {
  constructor(tag) {
    super();
    this.tagName = tag.toUpperCase();
    this.className = "";
    this.attrs = {};
    this.on = {};
    this.style = {};
    this.namespaceURI = "svg";
    this.text = "";
    const set = () => new Set(this.className.split(/\s+/).filter(Boolean));
    const put = (c) => (this.className = [...c].join(" "));
    this.classList = {
      contains: (c) => set().has(c),
      add: (c) => put(set().add(c)),
      remove: (c) => {
        const all = set();
        all.delete(c);
        put(all);
      },
      toggle: (c, on) => (on ? this.classList.add(c) : this.classList.remove(c)),
    };
  }
  get textContent() {
    return this.text + this.kids.map((k) => k.textContent).join("");
  }
  set textContent(t) {
    this.text = String(t);
    this.kids = [];
  }
  setAttribute(k, v) {
    if (k === "class") this.className = v;
    this.attrs[k] = v;
  }
  addEventListener(k, fn) {
    this.on[k] = fn;
  }
  closest(sel) {
    return this.tagName === "BUTTON" && sel.includes("button") ? this : null;
  }
  all(c, out = []) {
    for (const k of this.kids) {
      if (!k.classList) continue;
      if (k.classList.contains(c)) out.push(k);
      k.all(c, out);
    }
    return out;
  }
}

function withPage(fn) {
  const was = { document: globalThis.document, window: globalThis.window, Node: globalThis.Node };
  const heard = { keydown: [], keyup: [], blur: [] };
  const overlay = { hidden: true };
  const body = new FakeEl("body");
  const cues = [];
  globalThis.Node = FakeNode;
  globalThis.document = {
    body,
    createElement: (t) => Object.assign(new FakeEl(t), { ownerDocument: globalThis.document }),
    createElementNS: (ns, t) => new FakeEl(t),
    createTextNode: (t) => Object.assign(new FakeNode(), { textContent: t }),
    querySelector: (sel) => (sel === "svg" ? new FakeEl("svg") : sel === "[data-overlay]" ? overlay : null),
  };
  globalThis.window = {
    addEventListener: (k, f) => heard[k].push(f),
    removeEventListener: (k, f) => (heard[k] = heard[k].filter((x) => x !== f)),
    dispatchEvent: (e) => cues.push(e.detail.cue),
  };
  const send = (type, code, more = {}) => {
    const ev = { code, target: body, repeat: false, kept: false, stopped: false, preventDefault() { this.kept = true; }, stopImmediatePropagation() { this.stopped = true; }, ...more };
    for (const f of [...heard[type]]) {
      f(ev);
      if (ev.stopped) break;
    }
    return ev;
  };
  const open = (s, { shape = "wide", touch = false } = {}) => {
    const menu = { picked: [], app: { paused: false, touch } };
    const host = { app: menu.app, shape, resized() {}, mount: (kind, el, rest) => Object.assign(menu, rest, { el }) && el };
    createAudibles(host, s, { pick: (i) => { menu.picked.push(i); menu.drop(); }, close: () => menu.drop() });
    menu.rows = menu.el.all("ps-aud");
    menu.lit = () => menu.rows.findIndex((r) => r.classList.contains("at"));
    return menu;
  };
  try {
    fn({ open, heard, overlay, cues, down: (code, more) => send("keydown", code, more), up: (code) => send("keyup", code) });
  } finally {
    Object.assign(globalThis, was);
  }
}

test("Enter picks the highlighted audible and that press never reaches the game", () => {
  const s = atLine(snaps[0]);
  withPage(({ open, heard, overlay, cues, down, up }) => {
    const menu = open(s);
    assert.equal(menu.lit(), 0);
    down("ArrowDown");
    down("ArrowDown");
    down("ArrowUp");
    assert.equal(menu.lit(), 1);
    assert.deepEqual(cues, ["move", "move", "move"]);

    // Not while paused, under another menu, in a chord, or on another control.
    menu.app.paused = true;
    assert.ok(!down("Enter").stopped);
    menu.app.paused = false;
    overlay.hidden = false;
    assert.ok(!down("Enter").stopped);
    overlay.hidden = true;
    assert.ok(!down("Enter", { ctrlKey: true }).stopped);
    assert.ok(!down("Enter", { target: menu.el.all("ps-x")[0] }).stopped);
    assert.ok(!down("Space").stopped, "Space stays the game's");
    assert.ok(down("Enter", { repeat: true }).stopped);
    assert.deepEqual(menu.picked, [], "a held key from before picks nothing");

    const ev = down("Enter");
    assert.ok(ev.kept && ev.stopped);
    assert.deepEqual(menu.picked, [1]);
    assert.equal(cues.at(-1), "select");
    assert.ok(down("Enter", { repeat: true }).stopped, "holding Enter on does nothing more");
    up("Enter");
    assert.deepEqual([heard.keydown.length, heard.keyup.length, heard.blur.length], [0, 0, 0], "no listener is left behind");
    assert.ok(!down("Enter").stopped, "the next Enter is the game's");

    const again = open(s);
    down("NumpadEnter", { target: again.rows[0] });
    assert.deepEqual(again.picked, [0]);
    assert.ok(!down("Enter").stopped, "a fresh press gets through even if the release was missed");
    assert.equal(heard.keydown.length, 0);
  });
});

test("the keys are shown beside the rows, and work in a small window too", () => {
  const s = atLine(snaps[0]);
  withPage(({ open, down, up }) => {
    const menu = open(s);
    const [hint] = menu.el.all("ps-hint");
    assert.equal(hint.textContent, "PreviewEnterPick");
    assert.equal(hint.all("ps-arrow").length, 2);
    assert.ok(hint.all("ps-arrow").every((k) => k.kids[0].tagName === "SVG"), "arrows are drawn as icons");
    assert.equal(menu.el.kids[0].kids[0], menu.rows[0], "the first button is the first row");

    menu.update({ ...s, playClock: 2 });
    assert.ok(menu.el.all("ps-price")[0].classList.contains("warn"));
    assert.match(menu.el.all("ps-cost-brief")[0].textContent, /miss/);
    menu.drop();

    const small = open(s, { shape: "short" });
    assert.equal(small.el.all("ps-thumb").length, s.audibles.length);
    small.width("short", { w: 500, inset: { left: 12, right: 12 } });
    assert.equal(small.lit(), 0, "refitting names keeps the highlight");
    down("ArrowDown");
    down("Enter");
    up("Enter");
    assert.deepEqual(small.picked, [1]);

    const phone = open(s, { shape: "narrow", touch: true });
    assert.ok(!down("Enter").stopped);
    phone.rows[2].on.click();
    assert.deepEqual(phone.picked, [2]);

    const none = open({ ...s, audibles: [] });
    assert.equal(none.el.all("ps-hint").length, 0);
    assert.ok(!down("Enter").stopped);
    none.drop();
  });
});

test("every play name in every playbook fits on one line, on every screen", () => {
  const seen = new Set();
  const check = (r, where) => {
    for (const t of [r.name, r.code]) assert.doesNotMatch(t, BROKEN, where);
    assert.equal(nameFit(r, "wide"), "", `${where}: ${r.name} / ${r.code} at full size on a laptop`);
    assert.notEqual(nameFit(r, "wide", { touch: true, less: PREVIEW_TOUCH.w - PREVIEW.wide.w }), "wrap", where);
    for (const shape of ["short", "narrow"]) {
      assert.equal(nameFit(r, shape, { touch: true }), "", `${where}: ${r.name} at full size on a ${shape} phone`);
      assert.notEqual(nameFit(r, shape), "wrap", `${where}: ${r.name} in a ${shape} window`);
    }
    seen.add(r.name);
  };
  for (const sn of snaps) {
    const s = atLine(sn);
    const m = audibleModel(s);
    for (const r of m.rows) check(r, `${sn.date} ${sn.book}`);
    for (const x of [m, audibleModel({ ...s, playClock: 2 })]) {
      assert.ok(x.costBrief && x.costBrief.length <= 20, x.costBrief);
      assert.doesNotMatch(x.costBrief, BROKEN);
    }
  }
  for (const id of [...PLAYBOOK_ORDER, null]) {
    for (const formation of Object.keys(FORMATIONS)) {
      const m = audibleModel({ book: id && bookSetup(id, null, formation), formation, audibles: AUDIBLE_PLAYS, playClock: 20 });
      assert.equal(m.rows.length, AUDIBLE_PLAYS.length);
      for (const r of m.rows) check(r, `${id} ${formation}`);
      if (id) for (const r of audibleModel({ book: dailyBookSetup(id, null, formation), formation, audibles: AUDIBLE_PLAYS, playClock: 20 }).rows) check(r, `${id} ${formation} in the Daily`);
    }
  }
  assert.ok(seen.size > 12);
});

test("a longer name steps down a size, then wraps", () => {
  assert.ok(capsWidth("Www") > capsWidth("Iii"));
  const row = (name) => ({ name, code: "Orange 23" });
  assert.equal(nameFit(row("Mesh")), "");
  assert.equal(nameFit(row("Double Moves Cross")), "long");
  assert.equal(nameFit(row("Mesh Post Wheel Combo Special")), "wrap");
  assert.equal(nameFit(row("Zone Glance RPO"), "short", { touch: true, less: 60 }), "long");
});

test("the preview keeps its markers apart at its new sizes", () => {
  const apart = (a, b) => Math.abs(a.x - b.x) >= a.hw + b.hw - 0.5 || Math.abs(a.y - b.y) >= a.hh + b.hh - 0.5;
  snaps.forEach((sn, i) => {
    const s = atLine(sn);
    if (i % 5 === 0) command(s, { type: "maxProtect" });
    const k = s.audibles[i % s.audibles.length];
    const d = audiblePreview(s, k);
    for (const size of [PREVIEW.wide, PREVIEW_TOUCH]) {
      const L = layoutCardMarkers(d, size);
      const all = [...L.nodes, ...L.badges, L.qb];
      all.forEach((a, j) => {
        const where = `${sn.date} ${sn.book} ${k} at ${size.w}x${size.h}`;
        assert.ok(a.x - a.hw >= 0 && a.y - a.hh >= 0 && a.x + a.hw <= size.w && a.y + a.hh <= size.h, `${where}: inside`);
        assert.ok(apart(a, L.line) && all.slice(j + 1).every((b) => apart(a, b)), `${where}: apart`);
      });
    }
  });
});

test("the menu's styles stay inside the menu and keep touch rows at 44 px", () => {
  const css = read("qb", "fp", "hud-presnap-audibles.css").replace(/\/\*[\s\S]*?\*\//g, "");
  for (const [, sel] of css.matchAll(/([^{}]+)\{/g)) {
    if (sel.trim().startsWith("@")) continue;
    for (const one of sel.split(/,(?![^(]*\))/)) assert.match(one, /\.ps-menu\b/, one);
  }
  assert.match(css, /body\.fp\.touch [^{]*\.ps-aud \{[^}]*min-height: 44px/);
  assert.match(css, /body\.fp\.touch [^{]*\.ps-x \{[^}]*width: 44px;[^}]*height: 44px/);
});
