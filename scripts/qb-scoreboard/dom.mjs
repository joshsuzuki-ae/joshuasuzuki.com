// A small DOM and Situation fixtures for the scoreboard's tests.
import assert from "node:assert/strict";
import { clockText } from "../../qb/js/sim/series.js";
import { getSituation, startSituation } from "../../qb/js/sim/situations.js";
import { resolveTheme, situationRoad } from "../../qb/js/render/teams.js";

// ------------------------------------------------------------ a small DOM

export class FakeNode {
  constructor() { this.childNodes = []; this.parentNode = null; }
  appendChild(n) { if (n.parentNode) n.parentNode.removeChild(n); n.parentNode = this; this.childNodes.push(n); return n; }
  append(...ns) { for (const n of ns) this.appendChild(typeof n === "string" ? new FakeText(n) : n); }
  removeChild(n) { this.childNodes.splice(this.childNodes.indexOf(n), 1); n.parentNode = null; return n; }
  replaceChild(n, old) { this.childNodes[this.childNodes.indexOf(old)] = n; n.parentNode = this; old.parentNode = null; return old; }
  get firstChild() { return this.childNodes[0] || null; }
  get lastChild() { return this.childNodes[this.childNodes.length - 1] || null; }
}
export class FakeText extends FakeNode {
  constructor(v) { super(); this.nodeType = 3; this.nodeValue = v; }
  get textContent() { return this.nodeValue; }
}
export class FakeEl extends FakeNode {
  constructor(tag) {
    super();
    this.nodeType = 1; this.nodeName = tag.toUpperCase(); this.attrs = new Map(); this.hidden = false; this.writes = 0;
    const self = this;
    this.style = {
      get cssText() { return self.attrs.get("style") || ""; },
      set cssText(v) { self.attrs.set("style", v); },
      setProperty(k, v) { const m = new Map(this.cssText.split(";").filter(Boolean).map((p) => p.split(":"))); m.set(k, v); this.cssText = [...m].map((p) => p.join(":")).join(";"); },
      getPropertyValue(k) { return (new Map(this.cssText.split(";").filter(Boolean).map((p) => p.split(":"))).get(k)) || ""; },
    };
    const list = () => (this.getAttribute("class") || "").split(" ").filter(Boolean);
    this.classList = {
      contains: (c) => list().includes(c),
      add: (c) => this.classList.toggle(c, true),
      remove: (c) => this.classList.toggle(c, false),
      toggle: (c, on = !list().includes(c)) => { const l = list().filter((x) => x !== c); if (on) l.push(c); this.attrs.set("class", l.join(" ")); return on; },
    };
  }
  get attributes() { return [...this.attrs].map(([name, value]) => ({ name, value })); }
  getAttribute(k) { return this.attrs.has(k) ? this.attrs.get(k) : null; }
  hasAttribute(k) { return this.attrs.has(k); }
  setAttribute(k, v) { assert.notEqual(k, "style", "styles go through the style object"); this.writes++; this.attrs.set(k, String(v)); }
  removeAttribute(k) { this.attrs.delete(k); }
  set className(v) { this.attrs.set("class", v); }
  get textContent() { return this.childNodes.map((c) => c.textContent).join(""); }
  set textContent(v) { this.childNodes = []; if (v !== "") this.appendChild(new FakeText(String(v))); }
  get children() { return this.childNodes.filter((c) => c.nodeType === 1); }
  get firstElementChild() { return this.children[0] || null; }
  get parentElement() { return this.parentNode; }
  matches(q) { return q[0] === "." ? this.classList.contains(q.slice(1)) : this.hasAttribute(q.slice(1, -1)); }
  querySelector(q) { for (const c of this.children) { if (c.matches(q)) return c; const d = c.querySelector(q); if (d) return d; } return null; }
}
globalThis.Node = FakeNode;
globalThis.document = { createElement: (t) => new FakeEl(t), createTextNode: (v) => new FakeText(v) };
globalThis.getComputedStyle = (e) => ({ columnGap: e.gap || "0px" });

// ------------------------------------------------------------ fixtures

export const ID = "2026-wk14-buccaneers-down-9-ravens";
export function gameOf(id = ID, start = {}) {
  const situation = getSituation(id);
  return { mode: "situation", situation, road: !!situationRoad(situation), sitGame: startSituation(situation, { tryChoice: true, start }) };
}
export const themeOf = (g) => resolveTheme({ team: g.situation.offense, opponent: g.situation.defense, seedKey: g.situation.id, road: g.road });
export const appOf = (g = gameOf()) => ({ game: g, theme: themeOf(g), state: { phase: "presnap", t: 0, playClock: 25, down: 1, togo: 10, los: 35 }, scenario: {} });
export const secs = (text) => { const [m, s] = text.split(":").map(Number); return m * 60 + s; };
export const shownSecs = (ser, e) => secs(clockText(e === null ? ser.clock : Math.max(0, ser.clock - e)));
