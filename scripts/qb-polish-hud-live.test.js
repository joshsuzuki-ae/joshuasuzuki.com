"use strict";

// Around play in First Person: toasts, banners, the radio caption, the
// yardage readout, the rush cue and where floating pieces go.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const ROOT = path.join(__dirname, "..");
const load = (file) => import(pathToFileURL(path.join(ROOT, file)).href);
const src = (file) => fs.readFileSync(path.join(ROOT, file), "utf8");

const SHOWN = new Set(["bark", "shift", "kill", "audible", "dummy", "hardCount", "mike", "slide", "reveal", "motion", "scramble", "tuck", "escape", "miss"]);
// What the broadcast face can draw.
const GLYPHS = /^[\x20-\x7e·–—‘’“”…]*$/;

let ready = null;
function mods() {
  ready ||= Promise.all([
    load("qb/fp/js/hud/live-words.js"),
    load("qb/fp/js/hud/live.js"),
    load("qb/fp/js/hud/live-frame.js"),
    load("qb/fp/js/hud/kit.js"),
    load("scripts/qb-sim/hud-snaps.mjs"),
    load("qb/js/sim/engine.js"),
    load("qb/js/app/call-flow.js"),
    load("qb/fp/js/yardage.js"),
    load("qb/fp/js/view.js"),
  ]).then(([W, L, Fr, K, F, E, C, Y, V]) => ({ W, L, Fr, K, F, E, C, Y, V }));
  return ready;
}

function clean(F, text, what) {
  assert.equal(typeof text, "string", what);
  assert.ok(!F.BROKEN.test(text), `${what}: "${text}"`);
  assert.ok(GLYPHS.test(text), `${what} has a glyph the face lacks: "${text}"`);
  assert.equal(text, text.trim(), `${what}: "${text}"`);
}

function checkToast({ W, K, F }, raw, kind) {
  const t = W.toastOf(raw, kind);
  assert.ok(t && t.text, `toast for "${raw}"`);
  for (const part of [t.label, t.text, t.note]) clean(F, part, `toast "${raw}"`);
  assert.ok(K.ICON_NAMES.includes(t.icon), `icon ${t.icon}`);
  const ms = W.readTime(W.toastLine(t), 1500);
  assert.ok(ms >= 1500 && ms <= 6000);
  return t;
}

const bigWord = (r, entry) => (r.td ? "Touchdown" : entry.grade.label === "Dime" && r.kind === "complete" ? "Dime" : entry.grade.label === "Pick" ? "Picked" : entry.grade.label === "Sack" || entry.grade.label === "Strip sack" ? entry.grade.label : entry.firstDown ? "First down" : null);

test("the test mirrors the lines and banners the game shows", () => {
  const flow = src("qb/js/app/snap-flow.js");
  const shown = /const SHOWN = new Set\((\[[^\]]*\])\)/.exec(flow);
  assert.deepEqual([...SHOWN], JSON.parse(shown[1]));
  assert.ok(flow.includes('const big = flagged ? "Flag: Pass interference" : res.td ? "Touchdown" : g.label === "Dime" && rk === "complete" ? "Dime" : g.label === "Pick" ? "Picked"'));
});

test("every call at the line and in the huddle reads cleanly over hundreds of snaps", async () => {
  const m = await mods();
  const { W, F, E, C } = m;
  const kinds = new Set();
  const snaps = F.shippedSnaps(240);
  snaps.forEach((snap, i) => {
    const s = F.atLine(snap);
    const tokens = C.callTokens(s.call);
    const scripts = [C.callScript(tokens).lines, C.relayScript(C.relayTokens(tokens, s.silent ? "silent" : s.snapCount)).lines];
    if (i % 10 === 0) scripts.push(C.callScript(C.callTokens(s.call, { wristband: 12 })).lines);
    for (const lines of scripts) {
      const groups = W.callGroups(lines);
      const words = groups.flatMap((g) => g.words);
      assert.deepEqual(words.map((w) => w.i), lines.map((_, k) => k), "every word, in spoken order");
      for (const g of groups) {
        if (g.id !== "break") {
          assert.ok(g.label, `group for ${g.words[0].kind}`);
          clean(F, g.label, "group");
        }
        for (const w of g.words) {
          assert.ok(w.text);
          clean(F, w.text, "call word");
        }
      }
      assert.equal(new Set(groups.map((g) => g.id)).size, groups.length, `one group each: ${groups.map((g) => g.id)}`);
    }
    const d = s.defense[i % s.defense.length];
    const calls = [{ type: "motion" }, { type: "mike", id: d.id }, { type: "slide", value: s.slide < 0 ? 1 : -1 }, { type: "maxProtect" }, { type: "maxProtect" }, { type: "dummy" }, { type: "hardCount" }, { type: "shift" }];
    calls.push(i % 2 ? { type: "kill" } : { type: "audible", concept: s.audibles && s.audibles[0] });
    for (const c of calls) {
      E.command(s, c);
      for (let k = 0; k < 10; k++) E.step(s);
    }
    // Motion is called out when it ends, which takes longer than those steps.
    for (let k = 0; k < 300 && s.motion && !s.motion.done; k++) E.step(s);
    let prev = null;
    for (const ev of s.events) {
      if (!SHOWN.has(ev.kind)) continue;
      kinds.add(ev.kind);
      const t = checkToast(m, ev.text, ev.kind);
      assert.ok(t.icon !== "info", `no rule for "${ev.text}"`);
      prev = W.mergeToast(prev, t, 0);
      clean(F, W.toastLine(prev), "merged toast");
    }
  });
  for (const k of ["kill", "audible", "dummy", "hardCount", "mike", "slide", "reveal", "motion"]) assert.ok(kinds.has(k), `saw ${k}`);
});

test("banners, toasts and yardage over hundreds of finished snaps", async () => {
  const m = await mods();
  const { W, L, F, Y, V } = m;
  const seen = new Set();
  const played = F.playedSnaps(300);
  for (const { state: s, entry, events } of [...played, ...F.touchdowns(played, 3)]) {
    const r = s.result;
    for (const ev of events) if (SHOWN.has(ev.kind)) assert.ok(checkToast(m, ev.text, ev.kind).icon !== "info", `no rule for "${ev.text}"`);
    if (r.kind === "delay") {
      assert.equal(checkToast(m, `${r.note} Replay the down.`).about, "delay");
      continue;
    }
    const big = bigWord(r, entry);
    const early = W.earlyBanner(s);
    if (early) assert.equal(early, big, "the early banner agrees with the graded one");
    if (r.kind === "int" || r.td) assert.ok(early, `${r.kind} is announced at once`);
    const yd = Y.yardageState(s, { view: s, entry });
    if (r.kind === "sack" && yd) {
      const on = (tape) => Y.yardageState(s, { view: V.replayViewState(s, tape), entry, replay: true, tape, frameCount: 100 });
      assert.equal(on({ step: 0, t: 0, phase: "live" }), null, "a sack's tape starts without yardage");
      assert.equal(on({ step: 99, t: s.t, phase: "dead" }).yards, yd.yards, "and ends on the loss");
    }
    const timing = V.postPlayTiming(s);
    if (big) {
      const b = W.bannerOf(big);
      seen.add(b.kind);
      assert.notEqual(b.kind, "other");
      const detail = W.bannerDetail(b, s);
      clean(F, detail, "banner detail");
      if (b.kind === "td" || b.kind === "dime") assert.match(detail, /^\S.* · \d+ yds?$/);
      if (b.kind === "int") assert.ok(detail);
      const cut = early ? W.bannerHold(early, timing.replay) : b.kind === "dime" ? W.dimeHold(timing.replay, timing.whistle) : timing.replay;
      const left = cut - timing.whistle;
      const plan = W.bannerPlan(b, left);
      if (b.kind === "dime") assert.equal(plan, "show", "a dime gets its banner");
      if (plan === "show") assert.ok(left >= W.BANNER_MIN);
      if (b.kind === "first") assert.equal(plan, "skip");
    }
    if (yd) {
      const p = L.yardProgress(yd, s);
      assert.ok(p >= 0 && p <= 1);
      if (yd.td || yd.firstDown) assert.equal(p, 1);
      const tag = W.yardTag(yd, L.yardsNeeded(yd, s));
      assert.ok(tag, "a finished play has a tag");
      clean(F, tag, "yardage tag");
      assert.equal(W.yardTag({ ...yd, final: false, yards: 9, tag: "GAIN" }, 9), "Inches");
      for (let y = -8; y < s.togo; y += 3) {
        const live = W.yardTag({ ...yd, final: false, yards: y, tag: y > 0 ? "GAIN" : "" }, L.yardsNeeded(yd, s));
        assert.match(live, /^[1-9]\d* to go$/);
      }
    }
  }
  for (const k of ["td", "dime", "int", "sack", "first"]) assert.ok(seen.has(k), `saw ${k}`);
});

test("fixed lines from the game and from Situations", async () => {
  const m = await mods();
  const { W, F } = m;
  const lines = [
    "Silent count. Ready, break!", "On two, on two. Ready, break!", "On one. Ready, break!", "Radio's off at 15.",
    "Wrong word: the huddle heard it wrong.", "Busted call: X didn't get it.", "That's 14. You need 21.", "Teach tape: half speed",
    "Pulled it! QB keep.", "X didn't get it: the kill came too late.",
    "Delay of game (-5 yds, 10-second runoff).", "Delay of game (-5 yds). Timeout used to avoid the 10-second runoff (1 left).",
    "Delay of game: 10-second runoff ends it.", "2nd consecutive delay — unsportsmanlike conduct: 10-second runoff ends it.",
    "2nd consecutive delay — unsportsmanlike conduct (-15 yds, 10s runoff, clock starts on snap).",
    "Two-minute warning — clock stopped.", "End of Q3.", "End of Q3 — clock stopped (down preserved).",
    "Timeout called — clock stopped (2 left).", "Timeout called — play clock reset to 25 (clock was already stopped, 1 left).",
    "Defense calls timeout (2 left).", "Touchdown! Kick the PAT (1) or go for 2 (2).", "Tempo: hurry-up (no huddle).", "Tempo: normal huddle.",
    "Spiked it — clock stopped at 1:12.", "Knelt it — defense calls timeout (1 left).", "Victory formation — knelt at 0:40.",
    "Going for two from the 2-yard line!", "Clock expired before the field goal unit could get set!",
    "No timeouts left.", "Already called timeout on this dead ball.", "Cannot spike — clock is already stopped.",
    "Trailing — kneel is only available when tied or ahead.", "Out of field goal range (max 60 yd).", "Punt is only available on 4th down.",
    "Inside opponent 25 — punt unavailable.", "Kneel unavailable right now.",
    "Already killed to the second play.", "The radio is off: no kill call now.", "One audible a snap.", "Already sliding Lion ◀.",
    "No back or tight end to keep in.", "Too late to hand off.", "You kept the ball.", "No handoff on this play.", "No receiver 5 on this play.",
    "No checkdown on this play.", "Y isn't running a route.",
  ];
  for (const l of lines) assert.notEqual(checkToast(m, l).icon, "info", l);
  assert.equal(checkToast(m, "Press 1–6 to throw, or turn to a receiver with the arrow keys.").kind, "hint");
  assert.equal(W.toastOf("  "), null);
  assert.equal(checkToast(m, "Some other news.").text, "Some other news");

  const call = W.toastOf("Zulu! Zulu!", "dummy");
  const merged = W.mergeToast(call, W.toastOf("They reset."), 0);
  assert.deepEqual([merged.text, merged.note], ["Zulu! Zulu!", "They reset"]);
  assert.equal(W.mergeToast(call, W.toastOf("They reset."), 2000).text, "They reset");
  assert.equal(W.toastLine(W.mergeToast(W.toastOf("H in motion."), W.toastOf("They reset."), 130)), "H in motion They reset");
  const tuck = W.toastOf("Tucks it and runs.");
  assert.equal(W.mergeToast(tuck, W.toastOf("Scramble drill!"), 200), tuck);
  assert.equal(W.mergeToast(call, W.toastOf("X didn't get it: he heard the dummy as a real check."), 0).kind, "bad");

  const banners = ["Touchdown", "Dime", "Picked", "Sack", "Strip sack", "First down", "Delay of game"];
  for (const file of ["qb/js/app/situations-flow.js", "qb/fp/js/main.js"]) {
    for (const hit of src(file).matchAll(/(?:ui\.banner\(|banner: )([^\n]*)/g)) for (const q of hit[1].matchAll(/"([^"]+)"/g)) if (!/^(good|bad|safety|Delay of game)$/.test(q[1])) banners.push(q[1]);
  }
  banners.push("Onside failed", "Second half", "Opponent scored", "47-yd FG GOOD!", "52-yd FG Missed");
  for (const raw of banners) {
    const b = W.bannerOf(raw);
    assert.notEqual(b.kind, "other", raw);
    clean(F, b.title, "banner");
    clean(F, b.detail, "banner");
  }
  assert.equal(W.bannerOf("47-yd FG GOOD!").detail, "47 yds");
  assert.equal(W.bannerPlan(W.bannerOf("Dime"), W.dimeHold(1.15, 0.75) - 0.75), "show");
  assert.equal(W.bannerPlan(W.bannerOf("Picked"), 0.3), "skip");
  assert.equal(W.radioSource("Replay · clock held", false).note, "Replay · clock held");
});

test("floating pieces find room and wrapped calls balance", async () => {
  const { W } = await mods();
  const bounds = { left: 20, top: 60, right: 1420, bottom: 880 };
  const card = { left: 20, top: 680, right: 320, bottom: 880 };
  const spot = W.findSpot({ w: 600, h: 100, cx: 500, y: 780, dir: -1, bounds, obstacles: [card], gap: 10 });
  assert.ok(spot.fits);
  assert.ok(!W.overlaps({ left: spot.left, top: spot.top, right: spot.left + 600, bottom: spot.top + 100 }, card));
  assert.equal(W.findSpot({ w: 100, h: 100, cx: 700, y: 300, bounds, obstacles: [bounds] }).fits, false);
  assert.deepEqual(W.freeSpan([card], 700, 800, 20, 1420, 10), { left: 330, right: 1420 });
  const widths = [200, 80, 60, 180, 60, 50];
  const w = W.balancedWidth(widths, 18, 700);
  assert.ok(w < 600 && w > 300, `balanced to ${w}`);
  assert.equal(W.balancedWidth([100, 100], 10, 500), 210);
});

test("the rush cue points the right way and eases", async () => {
  const { Fr, L, V } = await mods();
  assert.equal(Fr.rushAmount(3), 0);
  assert.equal(Fr.rushAmount(0.1), 1);
  assert.ok(Fr.rushAmount(1) > 0.4);
  for (const off of [0.8, 1.5, -0.8, -1.5]) {
    const view = { yaw: Math.PI / 2 };
    const c = Fr.rushCue(V.angleDiff(view.yaw, view.yaw + off), 1);
    assert.equal(c.left > c.right ? -1 : 1, V.sideOf(view, view.yaw + off));
  }
  const front = Fr.rushCue(0, 1);
  assert.ok(front.left > 0.7 && front.left === front.right);
  assert.equal(Fr.rushCue(3, 1).back, 1);
  assert.ok(Fr.rushCue(1.8, 1).at > Fr.rushCue(0.5, 1).at);
  const rush = Fr.createRush();
  rush.step(Fr.rushCue(1, 1), 0.05);
  assert.ok(rush.now.left > 0 && rush.now.left < 1);
  for (let i = 0; i < 60; i++) rush.step(Fr.rushCue(0, 0), 0.05);
  assert.equal(rush.now.left, 0);
  assert.equal(L.rushSide({ pressure: { ttc: 1, angle: Math.PI - 0.3 } }), -1);
  assert.equal(L.rushSide({ pressure: { ttc: 1, angle: 0.3 } }), 1);
  assert.equal(L.rushSide({ pressure: { ttc: 5, angle: 0.3 } }), 0);
  for (const a of [0.46, 1.6, 2.16]) {
    const s = Fr.frameShape(a);
    assert.ok(!/NaN|undefined/.test(s.shell + s.bar));
  }
});

test("the HUD's styles read the shared design tokens and load nothing from elsewhere", () => {
  const dir = path.join(ROOT, "qb", "fp");
  const tokens = src("qb/fp/menus-tokens.css");
  const shared = src("qb/fp/hud.css");
  for (const [, name] of shared.matchAll(/var\((--ds-[\w-]+)/g)) assert.ok(tokens.includes(`${name}:`), `${name} exists`);
  const sheets = /data-css="([^"]+)"/.exec(src("qb/fp/index.html"))[1].split(" ").map((f) => f.split("?")[0]);
  assert.ok(sheets.indexOf("./menus-tokens.css") >= 0 && sheets.indexOf("./menus-tokens.css") < sheets.indexOf("./hud.css"));
  for (const f of fs.readdirSync(dir).filter((n) => /^hud.*\.css$/.test(n))) {
    const css = fs.readFileSync(path.join(dir, f), "utf8");
    assert.ok(sheets.includes(`./${f}`), `${f} is loaded`);
    assert.ok(!/https?:\/\/|data:|blob:/.test(css), `${f} loads nothing from elsewhere`);
    assert.ok(!/backdrop-filter\s*:/.test(css), `${f} blurs nothing behind it`);
  }
  for (const [, name] of fs.readdirSync(dir).filter((n) => /^hud-live.*\.css$/.test(n)).map((n) => src(`qb/fp/${n}`)).join("\n").matchAll(/var\((--(?:hud|ds)-[\w-]+)\)/g)) assert.ok((shared + tokens).includes(`${name}:`), `${name} exists`);
});
