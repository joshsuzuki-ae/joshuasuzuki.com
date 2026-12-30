// The Situation tools of First Person's HUD read the same in the dock and on
// the result bar.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { BROKEN } from "./qb-sim/hud-snaps.mjs";
import { SITUATIONS, startSituation, advancePossession } from "../qb/js/sim/situations.js";
import { applyPlay, applyTry } from "../qb/js/sim/series.js";
import { createRng } from "../qb/js/sim/rng.js";
import { createSituationsController } from "../qb/js/app/situations-flow.js";
import { situationClockTools } from "../qb/js/ui/situations-ui.js";
import { situationTools, runoffWords } from "../qb/fp/js/hud/tools-model.js";
import { toolOf, resultTools, nextRunoffText } from "../qb/fp/js/hud/tools-result-model.js";
import { dockTools, toolClass, TOOLS_NAME } from "../qb/fp/js/hud/tools-dock.js";
import { createTools, nextSubOf } from "../qb/fp/js/hud/tools-result.js";
import { dockItem } from "../qb/fp/js/hud/presnap-model.js";

const read = (file) => fs.readFileSync(new URL(`../${file}`, import.meta.url), "utf8");

// Just enough of a DOM for the game's buttons and the tools row.
class FakeNode {
  constructor() {
    this.kids = [];
    this.parentNode = null;
  }
  get firstChild() {
    return this.kids[0] || null;
  }
  append(...list) {
    for (const n of list) {
      n.remove();
      n.parentNode = this;
      this.kids.push(n);
    }
  }
  prepend(n) {
    n.remove();
    n.parentNode = this;
    this.kids.unshift(n);
  }
  after(n) {
    n.remove();
    n.parentNode = this.parentNode;
    this.parentNode.kids.splice(this.parentNode.kids.indexOf(this) + 1, 0, n);
  }
  replaceWith(n) {
    this.after(n);
    this.remove();
  }
  removeChild(n) {
    n.remove();
  }
  remove() {
    if (this.parentNode) this.parentNode.kids.splice(this.parentNode.kids.indexOf(this), 1);
    this.parentNode = null;
  }
}
class FakeText extends FakeNode {
  constructor(t) {
    super();
    this.nodeType = 3;
    this.textContent = t;
  }
  get outerHTML() {
    return this.textContent;
  }
}
class FakeEl extends FakeNode {
  constructor(tag) {
    super();
    this.nodeType = 1;
    this.tag = tag;
    this.className = "";
    this.attrs = {};
    this.on = {};
    this.hidden = false;
    const names = () => this.className.split(/\s+/).filter(Boolean);
    this.classList = {
      contains: (c) => names().includes(c),
      add: (c) => (this.className = [...new Set([...names(), c])].join(" ")),
      toggle: (c, on) => (this.className = [...names().filter((x) => x !== c), ...(on ? [c] : [])].join(" ")),
    };
  }
  get children() {
    return this.kids.filter((k) => k.nodeType === 1);
  }
  get childElementCount() {
    return this.children.length;
  }
  get textContent() {
    return this.kids.map((k) => k.textContent).join("");
  }
  set textContent(t) {
    this.kids = [];
    if (t !== "") this.append(new FakeText(String(t)));
  }
  get outerHTML() {
    return `<${this.tag} ${this.className} ${JSON.stringify(this.attrs)}>${this.kids.map((k) => k.outerHTML).join("")}</${this.tag}>`;
  }
  setAttribute(k, v) {
    this.attrs[k] = String(v);
    if (k === "hidden") this.hidden = true;
  }
  getAttribute(k) {
    return k in this.attrs ? this.attrs[k] : null;
  }
  hasAttribute(k) {
    return k in this.attrs;
  }
  removeAttribute(k) {
    delete this.attrs[k];
  }
  addEventListener(k, fn) {
    this.on[k] = fn;
  }
  querySelectorAll(sel) {
    const hit = (e) => (sel[0] === "." ? e.classList.contains(sel.slice(1)) : e.tag === sel);
    return this.children.flatMap((c) => [...(hit(c) ? [c] : []), ...c.querySelectorAll(sel)]);
  }
  querySelector(sel) {
    return this.querySelectorAll(sel)[0] || null;
  }
}

function withDom(fn) {
  const was = [globalThis.document, globalThis.Node];
  globalThis.Node = FakeNode;
  globalThis.document = { createElement: (t) => new FakeEl(t), createTextNode: (t) => new FakeText(t) };
  try {
    fn();
  } finally {
    [globalThis.document, globalThis.Node] = was;
  }
}

const CALLS = { next: "nextSnap", pat: "chooseTry:pat", two: "chooseTry:two", onside: "advancePossessionStep:true", kickoff: "advancePossessionStep:false", timeout: "callOffenseTimeout", spike: "doSpike", kneel: "doKneel", fg: "doFieldGoal", punt: "doPunt", tempo: "toggleTempo" };
function fakeCtrl(info) {
  const ctrl = { hit: "", availableActions: () => info };
  for (const c of Object.values(CALLS)) {
    const name = c.split(":")[0];
    ctrl[name] = (a) => (ctrl.hit = a === undefined ? name : `${name}:${typeof a === "object" ? a.onside : a}`);
  }
  return ctrl;
}
const buttonsOf = (list) => (list || []).flatMap((n) => (n.tag === "button" ? [n] : n.children));
const said = (t) => `${t.id}|${t.label}|${t.sub}|${t.tone}`;

function bar(ctrl) {
  const root = new FakeEl("div");
  const top = new FakeEl("div");
  const actions = new FakeEl("div");
  const deck = new FakeEl("div");
  top.append(actions);
  root.append(top, deck);
  const tools = createTools({ actions, top, next: null, host: { drive: () => ctrl } });
  root.append(tools.el);
  return { root, top, actions, deck, tools };
}

const WAYS = [
  (s) => ({ kind: "complete", yards: 100 - s.los, td: true }),
  (s, i) => (i % 3 === 2 ? { kind: "complete", yards: 100 - s.los, td: true } : { kind: "complete", yards: 9 }),
  (s, i) => (i % 3 === 2 ? { kind: "int", yards: 0 } : { kind: "incomplete", yards: 0 }),
  () => ({ kind: "sack", yards: -6 }),
  (s, i) => (i % 2 ? { kind: "run", yards: 4 } : { kind: "run", yards: 1 }),
];

// Every state the tools are offered in, over every shipped Situation.
function* states() {
  for (const sit of SITUATIONS) {
    for (const [w, way] of WAYS.entries()) {
      const dice = createRng(`${sit.id}:${w}`);
      const sitGame = startSituation(sit, w === 3 ? { start: { los: 62, clock: 150 } } : w === 4 ? { start: { los: 55 } } : {});
      const game = { mode: "situation", situation: sitGame.situation, sitGame, tempo: false, needRunoff: false, recap: null, pendingTwoPt: false };
      const app = { game, state: { phase: "dead" } };
      const ctrl = createSituationsController({ app, flow: {}, prefs: {}, ui: {} });
      yield ctrl.availableActions();
      for (let i = 0; i < 16 && sitGame.series && !sitGame.over; i++) {
        const s = sitGame.series;
        game.recap = null;
        applyPlay(s, way(s, i), { playTime: 5 });
        game.needRunoff = true;
        yield ctrl.availableActions();
        if (s.pendingTry) {
          applyTry(s, i % 2 ? "two" : "pat", dice);
          yield ctrl.availableActions();
        }
        if (!s.over) continue;
        const step = advancePossession(sitGame, dice, { onside: i % 2 === 0 });
        if (step.kind !== "final" && sitGame.series) {
          game.recap = step;
          yield ctrl.availableActions();
        }
      }
    }
  }
}

const series = { down: 4, togo: 8, los: 72, quarter: 4, clock: 100, timeouts: 2, us: 17, them: 20, running: true, over: null };
const base = { series, timeout: true, spike: true, kneelOffered: true, canKneelOut: false, tempo: true, fg: true, fgInfo: { dist: 45, p: 0.78 }, punt: true, spikeRunoff: { seconds: 14 }, kickRunoff: { seconds: 13 }, nextRunoff: { seconds: 30 } };
const RUNOFFS = [null, { seconds: 1 }, { seconds: 13 }, { seconds: 5, hitsTwoMin: true }, { seconds: 5, expires: true }, { seconds: 8, hitsQuarter: true }];
const CASES = [
  ...RUNOFFS.map((r) => ({ ...base, spikeRunoff: r, kickRunoff: r, nextRunoff: r })),
  { ...base, canKneelOut: true, tempo: false },
  { series, timeout: false },
  { ...base, recap: {} },
  ...[17, 18, 19, 30].map((us) => ({ ...base, pendingTry: true, series: { ...series, us } })),
  { ...base, pendingTry: true, series: {} },
  { ...base, series: { ...series, over: {} } },
  { ...base, series: { ...series, over: {}, clock: 30 }, canOnside: true },
  { ...base, series: { ...series, over: {}, clock: 400 }, canOnside: true },
];

test("after the whistle every tool keeps the dock's words, order, action and key", () => {
  withDom(() => {
    const seen = new Set();
    let n = 0;
    for (const info of [...CASES, ...states()]) {
      const ctrl = fakeCtrl(info);
      const want = situationTools(info, { phase: "dead", tempoKey: "T" });
      const list = buttonsOf(situationClockTools(ctrl, { phase: "dead", tempoKey: "T" }));
      const labels = list.map((b) => b.firstChild.textContent);
      const got = resultTools(labels, info, "dead");
      assert.deepEqual(got.map((g) => said(g.tool)), want.map(said), labels.join(" / "));
      for (const { at, tool } of got) {
        list[at].on.click();
        assert.equal(ctrl.hit, CALLS[tool.id], labels[at]);
        assert.equal(list[at].querySelector("kbd").textContent, tool.key);
        assert.equal(list[at].classList.contains("primary"), tool.primary, labels[at]);
        assert.doesNotMatch(`${tool.label} ${tool.sub}`, /2MW|expires|-\d+s|PAT|Ices/);
        assert.doesNotMatch(`${tool.label} ${tool.sub}`, BROKEN);
        seen.add(tool.id);
        if (tool.tone) seen.add(tool.sub);
      }
      // Read from the label alone, only what the label leaves out differs.
      const alone = resultTools(labels);
      alone.forEach(({ tool }, i) => {
        const quarter = [info.spikeRunoff, info.kickRunoff].some((r) => r && r.hitsQuarter);
        const giveaway = tool.id === "kneel" && want[i].sub === "Loses ball";
        if (quarter || giveaway) assert.equal(tool.id, want[i].id);
        else assert.equal(said(tool), said(want[i]), labels[alone[i].at]);
      });
      if (info.nextRunoff) {
        const sub = nextSubOf({ label: "Next Snap", sub: "-30s runoff", runoff: info.nextRunoff });
        assert.equal(sub, dockItem({ label: "Next Snap", runoff: info.nextRunoff }).sub);
        assert.ok(sub.length <= 15, sub);
      }
      n++;
    }
    assert.ok(n > 300, `${n} states`);
    for (const id of [...Object.keys(CALLS), "Clock runs out", "To 2:00 warning", "Ends quarter", "Wins it"]) assert.ok(seen.has(id), id);
  });
});

test("the line under Next snap is the dock's", () => {
  assert.equal(nextSubOf({ sub: "-30s runoff", runoff: { seconds: 30 } }), "−30s");
  assert.equal(nextSubOf({ sub: "Clock expires", runoff: { seconds: 8, expires: true } }), "Clock runs out");
  assert.equal(nextRunoffText({ sub: "", runoff: null }), "");
  assert.equal(nextRunoffText({ sub: "Kept" }), "Kept");
  for (const r of RUNOFFS) assert.equal(nextRunoffText({ sub: "", runoff: r }), runoffWords(r).text);
  assert.deepEqual(toolOf("Something (else)"), { group: "", name: "Something", detail: "else", tone: "" });
});

test("the result bar dresses the game's own buttons as the dock's", () => {
  withDom(() => {
    const ctrl = fakeCtrl({ ...base, kickRunoff: { seconds: 8, hitsQuarter: true } });
    const { root, deck, tools } = bar(ctrl);
    const build = () => situationClockTools(ctrl, { phase: "dead", tempoKey: "T" });
    const view = (list) => ({ s: { phase: "dead" }, next: { label: "Next Snap" }, tools: list });
    const list = build();
    const own = new Set(buttonsOf(list));
    tools.render(view(list));
    assert.equal(tools.el.hidden, false);
    assert.deepEqual(root.children.slice(-2), [deck, tools.el], "the tools follow the deck");
    const strip = tools.el.children[0];
    assert.equal(strip.getAttribute("data-n"), "6");
    assert.equal(strip.getAttribute("aria-label"), TOOLS_NAME);
    const dock = dockTools(ctrl, { phase: "dead", tempoKey: "T" });
    strip.children.forEach((b, i) => {
      const t = dock[i];
      assert.ok(own.has(b), "the game's button stays");
      for (const c of ["ps-btn", "tool", "rs-tool", "two"]) assert.ok(b.classList.contains(c), c);
      assert.ok(!b.classList.contains("btn"));
      assert.equal(b.classList.contains("on"), !!t.on);
      assert.equal(b.querySelector(".ps-label").textContent, t.label);
      assert.equal(b.querySelector(".ps-sub").textContent, t.sub);
      assert.equal(b.getAttribute("aria-label"), `${t.label}, ${t.sub}`);
      assert.equal(b.getAttribute("aria-keyshortcuts"), t.key);
      b.on.click();
      assert.equal(ctrl.hit, CALLS[t.sit]);
    });
    assert.equal(strip.children[0].querySelectorAll("i").filter((p) => p.classList.contains("on")).length, 2);
    assert.equal(strip.children[5].getAttribute("aria-pressed"), "true");
    assert.equal(strip.children[3].querySelector(".ps-sub").textContent, "Ends quarter");

    tools.render(view(build()));
    assert.equal(tools.el.children[0], strip, "the same tools are left standing");
    ctrl.availableActions = () => ({ ...base, kickRunoff: { seconds: 8 } });
    tools.render(view(build()));
    assert.equal(tools.el.children[0].children[3].querySelector(".ps-sub").textContent, "78% · −8s", "same label, other meaning");

    tools.render(view(null));
    assert.equal(tools.el.hidden, true);
  });
});

test("choices between possessions keep their places", () => {
  withDom(() => {
    const ctrl = fakeCtrl({ ...base, series: { ...series, over: {}, clock: 400 }, canOnside: true });
    const { root, top, actions, deck, tools } = bar(ctrl);
    const show = (info) => {
      ctrl.availableActions = () => info;
      tools.render({ s: { phase: "dead" }, next: null, tools: situationClockTools(ctrl, { phase: "dead", tempoKey: "T" }) });
    };
    show(ctrl.availableActions());
    assert.ok(root.classList.contains("choosing"));
    assert.deepEqual(root.children, [top, tools.el, deck]);
    assert.deepEqual(tools.el.children.map((b) => b.getAttribute("aria-label")), ["Onside kick, 7.5% chance", "Kickoff, Deep kick"]);
    for (const b of tools.el.children) assert.ok(b.classList.contains("btn"));

    show({ ...base, series: { ...series, over: {} } });
    assert.ok(!root.classList.contains("choosing"));
    assert.equal(tools.el.hidden, true);
    assert.equal(actions.children.length, 1);
    assert.ok(actions.children[0].classList.contains("rs-hold"));
    assert.equal(actions.children[0].firstChild.textContent, "Continue");
    tools.reset();
    assert.equal(actions.children.length, 0);
  });
});

test("long details are marked and the styles leave the bar's padding to the bar", () => {
  assert.equal(toolClass({ sub: "To 2:00 warning" }), "tl-long");
  assert.equal(toolClass({ sub: "Clock runs out" }), "tl-long");
  assert.equal(toolClass({ sub: "60% · −13s" }), "");
  const css = read("qb/fp/hud-tools.css").replace(/\/\*[\s\S]*?\*\//g, "");
  for (const [, sel, body] of css.matchAll(/([^{}]+)\{([^}]*)\}/g)) {
    if (/padding/.test(body) && /\.rs-tools\s*$/.test(sel)) assert.equal(sel.trim(), "body.fp .fp-stage .rs-tools");
  }
  assert.match(css, /body\.fp\.touch \.fp-stage \.rs-tool::after/);
  assert.match(css, /\.rs-root\.choosing/);
});
