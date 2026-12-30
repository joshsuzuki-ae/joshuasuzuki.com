// The Situation card steps aside while a teach tape plays.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { SITUATIONS, getSituation, startSituation } from "../qb/js/sim/situations.js";
import { applyPlay } from "../qb/js/sim/series.js";
import { ownCard } from "../qb/fp/js/hud/result-situation-card.js";
import { stepAside } from "../qb/fp/js/hud/sidecard-tape.js";

const read = (file) => fs.readFileSync(new URL(`../${file}`, import.meta.url), "utf8");

class FakeNode {}
class FakeEl extends FakeNode {
  constructor(cls = "") {
    super();
    this.className = cls;
    this.hidden = false;
    this.dataset = {};
    this.children = [];
    this.classList = { contains: (c) => this.className.split(" ").includes(c) };
  }
  setAttribute() {}
  append(...n) {
    this.children.push(...n);
  }
}
const docOf = (panel) => ({
  createElement: () => new FakeEl(),
  createElementNS: () => new FakeEl(),
  createTextNode: (t) => String(t),
  querySelector: (q) => (q === "[data-panel]" ? panel : q === "svg" ? { namespaceURI: "svg" } : null),
});

function atTry(sit) {
  const sitGame = startSituation(sit);
  const s = sitGame.series;
  applyPlay(s, { kind: "complete", yards: 100 - s.los, td: true }, { playTime: 5 });
  return { situation: sitGame.situation, sitGame, snaps: [{ grade: { play: 0.5 } }], stats: { att: 1, comp: 1, yds: 10, td: 1, ints: 0, sacks: 0 }, tempo: false, snapSeq: 1, recap: null, specialResult: null, pendingTwoPt: false };
}

function inPage(fn) {
  const was = [globalThis.document, globalThis.Node];
  const panel = new FakeEl("fp-side");
  globalThis.Node = FakeNode;
  globalThis.document = docOf(panel);
  // As main.js and the breakdown's fill() do it.
  const fill = (app, own = false) => {
    panel.hidden = false;
    panel.className = `fp-side ${own ? "rs-panel" : "rs-drive"}`;
    return ownCard(app, new FakeEl(own ? "card sit-panel sit-panel-compact" : "card sit-panel"));
  };
  try {
    fn(panel, fill);
  } finally {
    [globalThis.document, globalThis.Node] = was;
  }
}

test("at every Situation's try choice the card leaves for the tape and returns after it", () => {
  inPage((panel, fill) => {
    let tries = 0;
    for (const sit of SITUATIONS) {
      const game = atTry(sit);
      if (!game.sitGame.series.pendingTry) continue;
      tries++;
      const app = { game, replay: null };
      assert.equal(fill(app).className, "rs-sit");
      assert.equal(panel.hidden, false, sit.id);
      app.replay = { i: 0 };
      fill(app);
      assert.equal(panel.hidden, true, sit.id);
      fill(app);
      assert.equal(panel.hidden, true, `${sit.id} stays away through later refreshes`);
      app.replay = null;
      fill(app);
      assert.equal(panel.hidden, false, sit.id);
    }
    assert.ok(tries > 10, `tries seen: ${tries}`);
  });
});

test("the card comes back even when nothing else shows the panel again", () => {
  inPage((panel, fill) => {
    const app = { game: atTry(getSituation("2003-mnf-colts-down-21-bucs")), replay: { i: 0 } };
    fill(app);
    assert.equal(panel.hidden, true);
    app.replay = null;
    ownCard(app, new FakeEl("card sit-panel"));
    assert.equal(panel.hidden, false);
    // A panel someone else hid stays hidden.
    panel.hidden = true;
    ownCard(app, new FakeEl("card sit-panel"));
    assert.equal(panel.hidden, true);
  });
});

test("the breakdown panel and other cards are left alone", () => {
  inPage((panel, fill) => {
    const app = { game: atTry(getSituation("2003-mnf-colts-down-21-bucs")), replay: { i: 0 } };
    assert.match(fill(app, true).className, /compact/);
    assert.equal(panel.hidden, false);
    fill(app);
    assert.equal(panel.hidden, true);
    app.replay = null;
    fill(app, true);
    assert.equal(panel.hidden, false);
    app.replay = { i: 0 };
    panel.className = "fp-side rs-drive";
    const other = new FakeEl("card");
    assert.equal(ownCard(app, other), other);
    assert.equal(panel.hidden, false);
  });
});

test("with no page there is nothing to do", () => {
  assert.equal(stepAside({ replay: {} }, null), false);
  assert.equal(stepAside({ replay: {} }, {}), false);
  assert.equal(stepAside({ replay: {} }, docOf(null)), false);
});

test("what stepping aside relies on in the page still holds", () => {
  const main = read("qb/fp/js/main.js");
  const html = read("qb/fp/index.html");
  assert.match(html, /data-panel/);
  assert.match(main, /panel\.hidden = !cards;[\s\S]{0,80}resultHud\.fill\(cards, own\)/);
  assert.match(main, /if \(!!app\.replay !== shownTape\) \{[\s\S]{0,400}?refreshAll\(\);/);
  assert.match(read("qb/fp/js/hud/result-breakdown.js"), /toggle\("rs-drive", !own\)[\s\S]*ownCard\(app, el\)/);
  assert.match(html, /class="fp-sideline-card"[\s\S]*class="tape-caption"/);
  assert.match(read("qb/fp/hud-result-situation.css"), /\.sideline:has\(> \.tape-caption:not\(\[hidden\]\)\) > \.fp-sideline-card \{ visibility: hidden; \}/);
});
