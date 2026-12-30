// The pre-snap HUD of First Person: what the dock, the Adjust drawer and the
// audible menu say, where they sit, and how the play card lays out.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { shippedSnaps, atLine, snapBall, BROKEN } from "./qb-sim/hud-snaps.mjs";
import { command } from "../qb/js/sim/engine.js";
import { CONCEPTS } from "../qb/js/sim/offense.js";
import { killWord, codeFor } from "../qb/js/sim/audible-codes.js";
import { readColor } from "../qb/js/render/read-colors.js";
import { situationClockTools } from "../qb/js/ui/situations-ui.js";
import { checkdownBack } from "../qb/js/app/snap-flow.js";
import { playDiagram, layoutCardMarkers, createPlayCard, CARD_FRAME } from "../qb/fp/js/play-card.js";
import { ICON_NAMES } from "../qb/fp/js/hud/kit.js";
import { COST, costText, protectionSummary, drawerModel, conceptName, previewState, audibleModel, audiblePreview, runoffWords, situationTools, dockItem, dockMode, screenShape, PANEL, PREVIEW, arrange } from "../qb/fp/js/hud/presnap-model.js";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), "utf8");
const snaps = shippedSnaps(300);

function clean(text, what, most = 40) {
  assert.equal(typeof text, "string", `${what} is text`);
  assert.ok(text.trim().length > 0 && text === text.trim(), `${what} is filled in: "${text}"`);
  assert.doesNotMatch(text, BROKEN, `${what}: "${text}"`);
  assert.ok(text.length <= most, `${what} fits (${text.length} > ${most}): "${text}"`);
}

function checkDrawer(s, where) {
  const m = drawerModel(s);
  const sum = protectionSummary(s);
  clean(sum.text, `${where} summary`, 30);
  clean(sum.brief, `${where} short summary`, 22);
  clean(sum.spoken, `${where} spoken summary`, 60);
  assert.equal(sum.max, !!s.maxProtect);
  assert.equal(sum.left, s.slide < 0);
  clean(m.by, where);
  for (const g of [m.mike, m.slide, m.protect]) {
    clean(g.note, `${where} note`, 36);
    clean(g.brief, `${where} short note`, 22);
  }
  assert.ok(m.mike.men.length <= 9, `${where}: ${m.mike.men.length} Mike choices`);
  for (const d of m.mike.men) clean(d.num, `${where} Mike`, 4);
  assert.equal(m.mike.men.filter((d) => d.on).length, s.byId[s.mikeId] ? 1 : 0, `${where}: one Mike is lit`);
  for (const g of [m.slide, m.protect]) {
    assert.equal(g.options.filter((o) => o.on).length, 1, `${where}: one choice is lit`);
    for (const o of g.options) [o.title, o.name].forEach((t) => clean(t, where, 20));
  }
  for (const c of [...m.calls, ...m.cadence]) {
    clean(c.title, where, 12);
    clean(c.note, `${where} ${c.id}`, 21);
    clean(c.cost, where, 6);
    assert.match(c.key, /^[A-Z]$/);
    if (c.word) clean(c.word, where, 8);
  }
  return m;
}

test("the Adjust drawer reads cleanly over hundreds of snaps and follows every call", () => {
  snaps.forEach((sn, i) => {
    const s = atLine(sn);
    const where = `${sn.date} ${sn.book}`;
    const m = checkDrawer(s, where);
    const kill = m.calls.find((c) => c.id === "kill");
    const word = killWord(sn.book);
    assert.equal(kill.word || "Kill", word, `${where}: the kill keeps its word`);
    const secret = conceptName(s, s.killConcept);
    // The slide's fixed names are left out: a backup play may be called "Lion" too.
    const said = JSON.stringify(m).replace(/"title":"(Lion|Ram)"|"name":"Slide (Lion, left|Ram, right)"/g, "");
    assert.ok(!said.includes(secret), `${where}: the drawer never names the backup play`);
    const otherKill = s.audibles.find((k) => k !== s.killConcept);
    if (otherKill) assert.deepEqual(drawerModel({ ...s, killConcept: otherKill }), m, `${where}: the drawer reads the same whatever the backup play`);

    if (i % 6 === 0) {
      const other = m.mike.men.find((d) => !d.on);
      if (other) {
        assert.ok(command(s, { type: "mike", id: other.id }));
        const after = checkDrawer(s, where);
        assert.equal(after.mike.men.find((d) => d.on).id, other.id);
        assert.ok(after.mine);
      }
      const flip = drawerModel(s).slide.options.find((o) => !o.on);
      command(s, { type: "slide", value: flip.value });
      assert.equal(checkDrawer(s, where).slide.options.find((o) => o.on).id, flip.id);
      if (!m.protect.off) {
        command(s, { type: "maxProtect" });
        assert.ok(checkDrawer(s, where).protect.max);
        assert.match(protectionSummary(s).brief, /Max/);
      }
      command(s, { type: "hardCount" });
      command(s, { type: "dummy" });
      command(s, { type: "kill" });
      command(s, { type: "audible", concept: s.audibles[0] });
      const used = checkDrawer(s, where);
      assert.ok(used.calls.every((c) => c.off));
      assert.ok(used.cadence.every((c) => c.spent || c.off));
    } else if (i % 6 === 1) {
      const late = checkDrawer({ ...s, playClock: 2 }, where);
      assert.ok(late.calls.every((c) => c.warn || c.off));
      checkDrawer({ ...s, headsetCut: true, silent: true }, where);
      checkDrawer({ ...s, killConcept: null, audibles: [] }, where);
    }
  });
});

test("each call costs the play clock the drawer says", () => {
  const s = atLine(snaps.find((sn) => !atLine(sn).silent));
  const spend = (cmd) => {
    const before = s.playClock;
    assert.ok(command(s, cmd));
    return Math.round((before - s.playClock) * 10) / 10;
  };
  assert.equal(spend({ type: "kill" }), COST.kill);
  assert.equal(spend({ type: "hardCount" }), COST.hardCount);
  assert.equal(spend({ type: "dummy" }), COST.dummy);
  assert.equal(spend({ type: "audible", concept: s.audibles[0] }), COST.audible);
  assert.equal(costText(2), "−2s");
});

test("the audible menu names every play and previews what the engine then deals", () => {
  const sig = (x) => JSON.stringify([x.concept, x.dropKey, x.reads.map((r) => [r.id, r.n]), x.offense.map((p) => [p.routeKey, p.readNum || null])]);
  snaps.forEach((sn, i) => {
    const s = atLine(sn);
    const where = `${sn.date} ${sn.book}`;
    const m = audibleModel(s);
    assert.equal(m.rows.length, s.audibles.length);
    clean(m.costNote, where);
    m.rows.forEach((r, j) => {
      assert.equal(r.n, j + 1);
      assert.equal(s.audibles[r.i], r.concept, "the row's number picks its play");
      assert.equal(r.code, codeFor(sn.book, r.concept));
      clean(r.name, `${where} audible`, 20);
      clean(r.code, `${where} code`, 12);
      if (r.kind || !/rpo|screen|run/i.test(r.name)) clean(r.kind, `${where} kind of ${r.concept}`, 16);
    });
    if (i % 3 === 0) command(s, { type: "maxProtect" });
    if (i % 5 === 0) command(s, { type: "kill" });
    const r = m.rows[i % m.rows.length];
    const before = sig(s);
    const p = previewState(s, r.concept);
    assert.equal(sig(s), before, "a preview leaves the snap alone");
    assert.equal(p.defense, undefined);
    command(s, { type: "audible", concept: r.concept });
    assert.equal(sig(p), sig(s), `${where}: preview of ${r.concept}`);
    if (i % 4 === 0) assert.deepEqual(playDiagram(p).skills, playDiagram(s).skills, `${where}: routes of ${r.concept}`);
  });
  const s = atLine(snaps[0]);
  assert.ok(audibleModel({ ...s, playClock: 2 }).late);
  assert.equal(audiblePreview(s, "nothing"), null);
  for (const [k, c] of Object.entries(CONCEPTS)) assert.ok(audibleModel({ ...s, audibles: [k] }, () => "?").rows[0].kind, `family ${c.family} has words`);
});

const apart = (a, b) => Math.abs(a.x - b.x) >= a.hw + b.hw - 0.5 || Math.abs(a.y - b.y) >= a.hh + b.hh - 0.5;

test("no two play card markers overlap, at any size the card takes", () => {
  const sizes = [{ w: 298, h: 167 }, { w: 278, h: 156 }, { w: 238, h: 133 }, { w: 286, h: 149 }, { w: 488, h: 273 }, { w: 306, h: 171 }, { w: 364, h: 211 }, PREVIEW.wide, { w: 260, h: 152 }];
  snaps.forEach((sn, i) => {
    const s = atLine(sn);
    if (i % 7 === 0) command(s, { type: "maxProtect" });
    const d = playDiagram(s, sn.scenario);
    clean(d.title, "card title", 32);
    clean(d.formation, "card formation", 28);
    for (const [k, v] of d.facts) {
      clean(k, "fact");
      clean(v, `fact ${k}`, 24);
    }
    for (const size of [sizes[i % sizes.length], sizes[(i + 3) % sizes.length]]) {
      const L = layoutCardMarkers(d, size);
      const where = `${sn.date} ${sn.book} ${s.formation} ${s.concept} at ${size.w}x${size.h}`;
      const all = [...L.nodes, ...L.badges, L.qb];
      for (let a = 0; a < all.length; a++) {
        const A = all[a];
        assert.ok(A.x - A.hw >= 0 && A.y - A.hh >= 0 && A.x + A.hw <= size.w && A.y + A.hh <= size.h, `${where}: marker inside the card`);
        assert.ok(apart(A, L.line), `${where}: marker clear of the line`);
        for (let b = a + 1; b < all.length; b++) assert.ok(apart(A, all[b]), `${where}: markers apart`);
      }
      assert.ok(L.m.font >= 12.5 && L.m.badgeFont >= 11.5, `${where}: letters stay legible`);
      assert.equal(L.badges.length, d.skills.filter((k) => k.badge && k.route.length > 1).length, `${where}: every read has its number`);
      for (const n of L.nodes) for (const p of [...n.route, ...n.motion]) assert.ok(Number.isFinite(p.x) && Number.isFinite(p.y) && p.x >= 0 && p.x <= size.w && p.y >= -0.5 && p.y <= size.h + 0.5, `${where}: route inside the card`);
    }
  });
});

test("read numbers and colors on the card match the receiver tags", () => {
  let checked = 0;
  for (const sn of snaps) {
    const s = atLine(sn);
    const d = playDiagram(s, sn.scenario);
    const reads = s.reads.slice();
    // Routes are dealt at the snap, so the checkdown back is known only in play.
    const back = checkdownBack(snapBall(s));
    for (const k of d.skills) {
      const r = reads.find((x) => x.id === k.id);
      if (r && (k.kind === "route" || k.kind === "check")) {
        assert.equal(k.badge, String(r.n));
        assert.equal(k.color, readColor(r.n));
        checked++;
      } else if (k.badge === "C") assert.equal(back && back.id, k.id, `${sn.date}: C marks the checkdown back`);
      else assert.equal(k.badge, "");
      assert.match(k.color, /^#[0-9a-f]{6}$/i);
    }
  }
  assert.ok(checked > 600);
  assert.ok(createPlayCard({ defaultOpen: true }).isOpen({ phase: "presnap" }), "the card is up by default");
});

// ---------------------------------------------------------------- situations

class FakeNode {}
class FakeEl extends FakeNode {
  constructor(tag) {
    super();
    this.tagName = tag.toUpperCase();
    this.children = [];
    this.className = "";
    this.textContent = "";
    this.on = {};
    this.dataset = {};
  }
  setAttribute() {}
  append(...n) {
    this.children.push(...n);
  }
  addEventListener(k, fn) {
    this.on[k] = fn;
  }
}

const CALLS = { next: "nextSnap", pat: "chooseTry:pat", two: "chooseTry:two", onside: "advancePossessionStep:true", kickoff: "advancePossessionStep:false", timeout: "callOffenseTimeout", spike: "doSpike", kneel: "doKneel", fg: "doFieldGoal", punt: "doPunt", tempo: "toggleTempo" };

test("situation tools offer the same choices, keys and emphasis as QB1's", () => {
  const series = { down: 4, togo: 8, los: 72, quarter: 4, clock: 100, timeouts: 2, us: 17, them: 20, running: true, over: null };
  const base = { series, timeout: true, spike: true, kneelOffered: true, canKneelOut: false, tempo: true, fg: true, fgInfo: { dist: 45, p: 0.78 }, punt: true, spikeRunoff: { seconds: 2 }, kickRunoff: { seconds: 13 }, nextRunoff: { seconds: 18, expires: true } };
  const cases = [
    [null, "presnap"],
    [base, "presnap"],
    [base, "dead"],
    [base, "live"],
    [{ ...base, canKneelOut: true, tempo: false, spikeRunoff: null, kickRunoff: null }, "presnap"],
    [{ ...base, spikeRunoff: { seconds: 1, hitsTwoMin: true }, kickRunoff: { seconds: 5, expires: true } }, "presnap"],
    [{ ...base, kickRunoff: { seconds: 5, hitsQuarter: true }, spikeRunoff: { seconds: 1 } }, "dead"],
    [{ series, timeout: false }, "presnap"],
    [{ ...base, recap: {} }, "dead"],
    [{ ...base, pendingTry: true }, "dead"],
    [{ ...base, pendingTry: true, series: { ...series, us: 18 } }, "dead"],
    [{ ...base, pendingTry: true, series: { ...series, us: 30 } }, "dead"],
    [{ ...base, pendingTry: true, series: {} }, "dead"],
    [{ ...base, pendingTwoPt: true }, "presnap"],
    [{ ...base, series: { ...series, over: {} } }, "dead"],
    [{ ...base, series: { ...series, over: {}, clock: 30 }, canOnside: true }, "dead"],
    [{ ...base, series: { ...series, over: {}, clock: 400 }, canOnside: true }, "dead"],
  ];
  const was = [globalThis.document, globalThis.Node];
  globalThis.Node = FakeNode;
  globalThis.document = { createElement: (t) => new FakeEl(t), createTextNode: (t) => String(t) };
  try {
    for (const [info, phase] of cases) {
      let hit = "";
      const ctrl = { availableActions: () => info };
      for (const c of Object.values(CALLS)) {
        const name = c.split(":")[0];
        ctrl[name] = (a) => (hit = a === undefined ? name : `${name}:${typeof a === "object" ? a.onside : a}`);
      }
      const theirs = (situationClockTools(ctrl, { phase, tempoKey: "T" }) || []).flatMap((n) => (n.tagName === "BUTTON" ? [n] : n.children));
      const want = theirs.map((b) => {
        b.on.click();
        return `${hit} ${b.children.find((c) => c.tagName === "KBD").textContent} ${/\bprimary\b/.test(b.className)}`;
      });
      const mine = situationTools(info, { phase, tempoKey: "T" });
      assert.deepEqual(mine.map((t) => `${CALLS[t.id]} ${t.key} ${t.primary}`).sort(), want.sort());
      for (const t of mine) {
        clean(t.label, t.id, 16);
        if (t.sub || t.group === "tool") clean(t.sub, t.id, 15);
        assert.doesNotMatch(`${t.label} ${t.sub} ${t.title || ""}`, /2MW|expires|!/);
        if (t.title) clean(t.title, t.id, 90);
      }
    }
  } finally {
    [globalThis.document, globalThis.Node] = was;
  }
  assert.equal(runoffWords({ seconds: 1 }).long, "Uses 1 second");
  assert.equal(runoffWords({ expires: true }).tone, "bad");
});

// ---------------------------------------------------------------- dock

test("dock buttons keep their meaning, and Scramble steps aside for its choice", () => {
  const main = read("qb", "fp", "js", "main.js");
  const body = main.slice(main.indexOf("function refreshActions()"), main.indexOf("let wornTheme"));
  const labels = [...body.matchAll(/btn\("([^"]+)"/g)].map((m) => m[1]);
  assert.ok(labels.length > 8);
  for (const label of [...labels, "Snap", "Hut", "Reading…", "Reading… held", "Snap armed", "Final whistle", "See your day", "Next Snap"]) {
    const it = dockItem({ label, keys: ["X"], cls: "btn primary" });
    clean(it.label, label, 16);
    if (it.sub) clean(it.sub, label, 16);
    assert.deepEqual(it.keys, ["X"]);
    if (it.icon) assert.ok(ICON_NAMES.includes(it.icon));
  }
  for (const label of ["Scramble", "Throw away", "Run", "Give", "Keep", "Slide", "Set feet"]) assert.ok(ICON_NAMES.includes(dockItem({ label, live: true }).icon), label);
  assert.equal(dockItem({ label: "Scramble", live: true, choosing: true }), null);
  assert.ok(dockItem({ label: "Scramble", live: true, choosing: false }));
  assert.ok(dockItem({ label: "Throw away", live: true, choosing: true }));
  const next = dockItem({ label: "Next Snap", runoff: { expires: true } });
  assert.equal(next.label, "Next snap");
  assert.equal(next.sub, "Clock runs out");
  assert.equal(next.id, "go");
  assert.equal(dockItem({ label: "Reading…", cls: "btn primary", disabled: true }).id, dockItem({ label: "Snap", cls: "btn primary" }).id, "the snap button is updated in place");
});

// ---------------------------------------------------------------- placement

const SCREENS = [
  [1536, 864, false, 24], // 1920×1080 under the HUD's zoom
  [1440, 900, false, 24],
  [1280, 720, false, 24],
  [1366, 650, false, 24],
  [1024, 640, false, 24],
  [390, 844, true, 12],
  [844, 390, true, 12],
  [844, 390, false, 12],
];
const crosses = (a, b) => a && b && Math.min(a.right, b.right) - Math.max(a.left, b.left) > 0.5 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 0.5;

test("card, dock, panels and score bug never cover one another", () => {
  for (const [w, h, touch, edge] of SCREENS) {
    const shape = screenShape(w, h);
    const top = edge + 60;
    for (const [dw, dh] of [[500, 54], [660, 104]]) {
      const width = shape === "narrow" ? w - 24 : Math.min(dw, w - 2 * edge);
      const left = touch ? w - edge - width : (w - width) / 2;
      const dock = { left, right: left + width, top: h - edge - dh, bottom: h - edge };
      for (const card of [null, { expanded: false }, { expanded: true }, { expanded: true, facts: false }]) {
        for (const panel of [null, { kind: "drawer", h: shape === "narrow" ? 520 : shape === "short" ? 240 : 300 }, { kind: "audibles", h: shape === "short" ? 240 : 290 }]) {
          const out = arrange({ w, h, inset: { left: edge, right: edge, bottom: edge }, top, dock, card, panel, touch, align: touch ? "right" : "center" });
          const where = `${w}x${h} ${JSON.stringify([card, panel, dw])}`;
          const c = out.card && { left: out.card.left, right: out.card.left + out.card.w, bottom: h - out.card.bottom, top: h - out.card.bottom - out.card.h };
          const p = out.panel && { left: out.panel.left, right: out.panel.left + out.panel.w, bottom: h - out.panel.bottom, top: h - out.panel.bottom - Math.min(panel.h, out.panel.maxH) };
          for (const r of [c, p]) {
            if (!r) continue;
            assert.ok(r.left >= edge - 0.5 && r.right <= w - edge + 0.5 && r.top >= top && r.bottom <= h - edge + 0.5, `${where}: on screen below the score bug`);
            assert.ok(!crosses(r, dock), `${where}: clear of the dock`);
          }
          assert.ok(!crosses(c, p), `${where}: card clear of panel`);
          if (card && !panel) {
            assert.ok(c, where);
            assert.equal(out.card.expanded, card.expanded);
          }
          if (card && panel && w >= 1280) assert.ok(c, `${where}: the card stays beside the panel`);
          if (card && !c) assert.ok(out.yields);
          if (p) {
            assert.ok(out.panel.w <= PANEL[panel.kind][shape]);
            if (shape !== "short") assert.ok(p.top - top >= 96, `${where}: room for the radio above the panel`);
          }
          if (out.card) assert.equal(out.card.h - out.card.dh >= (touch ? CARD_FRAME.headTouch : CARD_FRAME.head), true);
        }
      }
    }
  }
});

test("the camera switch keeps its corner from the snap to the result", () => {
  const cam = { role: "cam" };
  const at = (phase, more = {}) => ({ state: { phase }, ...more });
  assert.equal(dockMode(at("presnap", { huddle: true }), {}, [cam]), "huddle");
  assert.equal(dockMode(at("presnap"), {}, [cam]), "line");
  assert.equal(dockMode(at("live"), { live: true }, [cam]), "live");
  for (const phase of ["air", "yac", "dead"]) assert.equal(dockMode(at(phase), {}, [cam]), "film", phase);
  assert.equal(dockMode(at("yac", { runFilm: {} }), {}, [{ id: "go" }]), "film");
  assert.equal(dockMode(at("dead"), { hold: true }, [cam]), "hold");
  assert.equal(dockMode(at("dead"), {}, [cam, { id: "go" }]), "dead");
  assert.equal(dockMode(at("dead"), {}, []), "dead");
});

// ---------------------------------------------------------------- wiring

test("the pre-snap HUD keeps its hooks and styles through the shared tokens", () => {
  const all = (dir, re) => fs.readdirSync(path.join(ROOT, ...dir)).filter((n) => re.test(n)).map((n) => read(...dir, n)).join("\n");
  const view = all(["qb", "fp", "js", "hud"], /^(presnap|card-|tools-dock)/);
  const model = all(["qb", "fp", "js", "hud"], /^(presnap.*-model|presnap-shared|tools-model|card-size)/);
  const main = read("qb", "fp", "js", "main.js");
  const css = all(["qb", "fp"], /^hud-(presnap|tools).*\.css$/);
  const tokens = read("qb", "fp", "hud.css");
  for (const hook of ["data-play-btn", "data-drawer-btn", "fp-drawer ", "fp-menu ", "data-fp-ui"]) assert.ok(view.includes(hook), hook);
  assert.match(view, /stage\.append\(el\)/, "panels are direct children of the stage");
  assert.match(view, /app\.pocket\.mode === "choose"/);
  assert.match(main, /presnapHud\.show\(out/);
  assert.match(main, /presnapHud\.syncCard\(s, playKey\)/);
  for (const [, name] of view.matchAll(/icon\("(\w+)"\)/g)) assert.ok(ICON_NAMES.includes(name), `icon ${name}`);
  for (const src of [view, model]) assert.doesNotMatch(src, /\.[r]ng\b|import\(|https?:|Madden|\bPFF\b|\bEA\b/);
  assert.doesNotMatch(css, /backdrop-filter|#[0-9a-f]{3,8}\b|rgba?\(/i, "colors come from tokens");
  for (const [, t] of css.matchAll(/var\((--hud-[\w-]+)/g)) assert.ok(tokens.includes(`${t}:`), `${t} is defined`);
  for (const [, t] of css.matchAll(/transition: ([^;]+);/g)) if (t !== "none") for (const part of t.split(",")) assert.match(part.trim(), /^(transform|opacity|translate)\b/);
  assert.match(css, /prefers-reduced-motion/);
  assert.doesNotMatch(css, /\.radio|\.toast|data-bark/, "the radio and toasts are placed elsewhere");
  for (const [, body] of css.matchAll(/@keyframes [^{]+\{((?:[^{}]*\{[^}]*\})*)\s*\}/g)) for (const [, prop] of body.matchAll(/([\w-]+):/g)) assert.match(prop, /^(transform|opacity|translate|scale)$/);
  for (const [, sel] of css.replace(/\/\*[\s\S]*?\*\//g, "").replace(/@keyframes [^{]+\{(?:[^{}]*\{[^}]*\})*\s*\}/g, "").matchAll(/([^{}]+)\{/g)) {
    if (sel.trim().startsWith("@")) continue;
    for (const one of sel.split(/,(?![^(]*\))/)) assert.match(one.trim(), /^body\.fp(\.touch|:not\(\.touch\))? \.fp-stage/, one);
  }
});
