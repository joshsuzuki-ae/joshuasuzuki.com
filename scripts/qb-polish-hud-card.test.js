// The head of First Person's play card: the play's name and its tags.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { shippedSnaps, atLine } from "./qb-sim/hud-snaps.mjs";
import { command } from "../qb/js/sim/engine.js";
import { CONCEPTS, FORMATIONS } from "../qb/js/sim/offense.js";
import { PLAYBOOKS } from "../qb/js/sim/playbooks.js";
import { dailyPlays } from "../qb/js/sim/daily-plays.js";
import { playDiagram, layoutCardMarkers, CARD_FRAME } from "../qb/fp/js/play-card.js";
import { arrange } from "../qb/fp/js/hud/presnap-model.js";
import { headSpec, planHead, headRoom, nameStyle, tagsWidth, textWidth, tagWord, cardTags, TAG_STYLE, STRIP_ROW, BESIDE_GAP } from "../qb/fp/js/hud/card-head.js";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), "utf8");

const TAGS = ["Kill", "Audible", "Max protect", "Cut"];
const SETS = Array.from({ length: 16 }, (_, m) => TAGS.filter((_, i) => (m >> i) & 1));
const card = (title, set, formation = "Shotgun") => ({ title, formation, tags: set.filter((t) => t !== "Cut"), words: set.includes("Cut") ? [{ kind: "cut", text: "radio cut at 15" }] : [] });

const NAMES = new Set(Object.values(CONCEPTS).map((c) => c.name));
for (const b of Object.values(PLAYBOOKS)) {
  for (const p of [...b.plays, ...(dailyPlays(b.id) || [])]) NAMES.add(p.name);
  for (const v of Object.values(b.conceptNames || {})) NAMES.add(v);
}

const SCREENS = [
  [1536, 864, false, 24],
  [1440, 900, false, 24],
  [1280, 720, false, 24],
  [1366, 650, false, 24],
  [1024, 640, false, 24],
  [390, 844, true, 12],
  [844, 390, true, 12],
  [844, 390, false, 12],
  [667, 375, true, 12],
];
// Every size the card takes on those screens, alone and beside a panel.
const BOXES = [];
for (const [w, h, touch, edge] of SCREENS) {
  const dw = Math.min(560, w - 2 * edge);
  const left = touch ? w - edge - dw : (w - dw) / 2;
  const dock = { left, right: left + dw, top: h - edge - 54, bottom: h - edge };
  for (const expanded of [false, true]) {
    for (const panel of [null, { kind: "drawer", h: 300 }, { kind: "audibles", h: 290 }]) {
      const c = arrange({ w, h, inset: { left: edge, right: edge, bottom: edge }, top: edge + 60, dock, card: { expanded }, panel, touch, align: touch ? "right" : "center" }).card;
      if (c) BOXES.push({ ...c, touch, at: `${w}x${h}${touch ? " touch" : ""} ${c.w}px${c.expanded ? " large" : ""}` });
    }
  }
}
BOXES.push({ w: 236, dw: 234, dh: 131, expanded: false, side: false, touch: true, at: "narrowest" });

const specFor = (d, c, hear = true) => headSpec(d, { W: c.dw, width: c.dw + (c.side ? CARD_FRAME.factsSide : 0), expanded: c.expanded, hear });
const rowWidth = (spec, words, form) => {
  const st = nameStyle(spec);
  return textWidth(spec.title, st.px, st.track) + (form ? textWidth(form, 14, 0.05, 600) + st.gap : 0) + st.gap + tagsWidth(words, TAG_STYLE.row, textWidth, st.gap);
};

function check(spec, c) {
  const plan = planHead(spec, { touch: c.touch });
  const where = `${c.at}: ${spec.title} [${spec.tags.join(", ")}] ${plan.mode}`;
  assert.equal(plan.words.length, spec.tags.length, `${where} keeps every tag`);
  plan.words.forEach((w, i) => assert.ok([tagWord(spec.tags[i], true), tagWord(spec.tags[i], false)].includes(w), `${where} keeps the tag's words`));
  const room = headRoom({ ...spec, touch: c.touch, labeled: plan.labeled });
  if (!spec.tags.length) {
    assert.ok(plan.plain, where);
    return plan;
  }
  if (plan.mode === "row") {
    assert.ok(rowWidth(spec, plan.words, plan.form) <= room, `${where} fits on one line`);
    return plan;
  }
  assert.ok(!plan.wrap && plan.size >= 12, `${where}: the name stays on one line at a readable size (${plan.size})`);
  assert.ok(textWidth(spec.title, plan.size, 0.01) <= room, `${where}: the name fits`);
  const style = plan.tight ? TAG_STYLE.tight : TAG_STYLE.stack;
  if (plan.mode === "stack") {
    assert.ok(tagsWidth(plan.words.slice(plan.beside), style) <= room, `${where}: the tags stop short of the buttons`);
    if (plan.beside) assert.ok(textWidth(spec.title, plan.size, 0.01) + BESIDE_GAP + tagsWidth(plan.words.slice(0, plan.beside), style) <= room, `${where}: the tag beside the name fits`);
    assert.equal(plan.strip, 0);
    const tall = plan.size + (c.touch ? 3 + 16 : 2 + 14);
    assert.ok(tall <= (c.touch ? CARD_FRAME.headTouch : CARD_FRAME.head), `${where}: both lines fit the head`);
  } else {
    assert.equal(plan.strip, STRIP_ROW, `${where}: one row of tags`);
    assert.ok(tagsWidth(plan.words, style) <= spec.width - 20, `${where}: the tags fit across the card`);
  }
  return plan;
}

test("measured widths agree with the display face", () => {
  // Widths read off the page, padding included.
  for (const [w, px] of [["Kill", 31.8], ["Audible", 51], ["Max pro", 52.5], ["Max protect", 77.4], ["Radio cut", 61.5]]) {
    assert.ok(Math.abs(tagsWidth([w], TAG_STYLE.row) - px) < 1.5, w);
  }
  assert.ok(Math.abs(textWidth("Snap-Motion Slant-Flat", 18, 0.02) - 183) < 4);
  assert.equal(headRoom({ width: 238, touch: true }), 135);
  assert.equal(headRoom({ width: 278 }), 199);
});

test("a head with no tags, or with tags that fit, is left as it was", () => {
  for (const c of BOXES) {
    for (const title of NAMES) {
      for (const set of [[], ["Kill"], ["Audible"], ["Max protect"], ["Cut"]]) {
        const d = card(title, set);
        const spec = specFor(d, c);
        // The choices the card made before fitting.
        const len = set.join("").length;
        const width = c.dw + (c.side ? 132 : 0);
        const roomy = width >= 440;
        assert.equal(spec.long, title.length + len * 0.8 > (c.dw - 80) / 9);
        assert.equal(!!spec.form, !!(c.expanded && title.length * 10 + 7 * 7 + len * 7 + (roomy ? 180 : 100) < width));
        assert.equal(spec.labeled, !!(c.expanded && roomy));
        const plan = planHead(spec, { touch: c.touch });
        const words = set.map((t) => (c.expanded ? (t === "Cut" ? "Radio cut" : t) : { "Max protect": "Max pro", Cut: "Radio cut" }[t] || t));
        if (!set.length || rowWidth(spec, words, spec.form) <= headRoom({ ...spec, touch: c.touch })) {
          assert.ok(plan.plain && plan.mode === "row" && plan.strip === 0, `${c.at} ${title}`);
          assert.deepEqual([plan.words, plan.form, plan.labeled], [words, spec.form, spec.labeled]);
        }
      }
    }
  }
  // What the page measured decides.
  const spec = specFor(card("Drive", ["Kill"]), { dw: 278 });
  assert.ok(planHead(spec, { seen: { fits: true } }).plain);
  assert.equal(planHead(spec, { seen: { fits: false, bare: 199 } }).mode, "stack");
});

test("the reported cases get their name back", () => {
  const phone = { dw: 238, expanded: false, touch: true, at: "844x390" };
  const two = check(specFor(card("Curl-Flat", ["Audible", "Cut"]), phone), phone);
  assert.equal(two.mode, "stack");
  assert.equal(two.size, 17);
  assert.equal(check(specFor(card("Dragon", ["Max protect", "Cut"]), phone), phone).mode, "stack");
  const three = ["Audible", "Max protect", "Cut"];
  const split = check(specFor(card("Curl-Flat", three), phone), phone);
  assert.deepEqual([split.mode, split.beside], ["stack", 1]);
  assert.equal(check(specFor(card("Play-Action Crossers", three), phone), phone).mode, "strip");
  const desk = { dw: 278, expanded: false, touch: false, at: "1280x720" };
  assert.equal(check(specFor(card("Dagger", ["Audible", "Max protect", "Cut"]), desk), desk).mode, "stack");
});

test("every play name and every set of tags fits at every card size", () => {
  const forms = Object.values(FORMATIONS).map((f) => f.name);
  const seen = new Set();
  for (const c of BOXES) {
    const key = `${c.dw}|${c.expanded}|${c.side}|${c.touch}`;
    if (seen.has(key)) continue;
    seen.add(key);
    let i = 0;
    for (const title of NAMES) {
      for (const set of SETS) {
        const plan = check(specFor(card(title, set, forms[i++ % forms.length]), c), c);
        if (set.length <= 2) assert.equal(plan.strip, 0, `${c.at}: two tags leave the diagram alone`);
        if (c.w >= 280) assert.equal(plan.strip, 0, `${c.at}: the diagram is untouched`);
      }
    }
  }
});

test("names and tags from real snaps fit the head", () => {
  const boxes = BOXES.filter((c) => /^(1280x720|390x844|844x390 touch)/.test(c.at));
  let many = 0;
  for (const sn of shippedSnaps(300)) {
    const s = atLine(sn);
    const before = playDiagram(s, sn.scenario);
    command(s, { type: "kill" });
    command(s, { type: "maxProtect" });
    if (s.audibles && s.audibles.length) command(s, { type: "audible", concept: s.audibles[0] });
    const after = playDiagram({ ...s, headsetCut: true }, sn.scenario);
    if (cardTags(after).length >= 3) many++;
    for (const c of boxes) for (const d of [before, after]) check(specFor(d, c), c);
  }
  assert.ok(many > 100, `${many} snaps with three or more tags`);
});

test("the diagram still lays out under a row of tags", () => {
  for (const sn of shippedSnaps(40)) {
    const d = playDiagram(atLine(sn), sn.scenario);
    for (const dh of [133, 100]) {
      const H = dh - STRIP_ROW;
      const L = layoutCardMarkers(d, { w: 234, h: H });
      for (const n of L.nodes) assert.ok(Number.isFinite(n.x) && n.y >= 0 && n.y <= H, `${d.title} at ${H}px`);
    }
  }
});

test("a name too long for one line wraps over a row of tags", () => {
  const plan = planHead(specFor(card("Play-Action Deep Over Crossers Flood", ["Audible", "Cut"]), { dw: 238 }), { touch: true });
  assert.ok(plan.mode === "strip" && plan.wrap && plan.size >= 14);
});

test("the stylesheet draws the sizes the plan counts on", () => {
  const css = read("qb", "fp", "hud-presnap-card.css");
  const rule = (sel) => css.slice(css.indexOf(`${sel} {`)).split("}")[0];
  assert.match(rule(".pc-tags"), /gap: 4px;/);
  assert.match(rule(".pc-tags .pc-tag"), /padding: 1px 4px;\s*letter-spacing: 0\.04em;/);
  assert.match(rule(".pc-tags.tight"), /gap: 3px;/);
  assert.match(rule(".pc-tags.tight .pc-tag"), /padding-inline: 3px;\s*letter-spacing: 0\.01em;/);
  assert.match(rule(".pc .pc-strip"), /row-gap: 3px;\s*padding: 0 8px 3px 12px;/);
  assert.equal(STRIP_ROW, 12 + 2 + 3);
  assert.match(read("qb", "fp", "js", "hud", "card-view.js"), /if \(redraw \|\| shown\) fit\(\);/);
});
