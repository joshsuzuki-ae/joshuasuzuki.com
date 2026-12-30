// The sideline view's layout.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { STANDARD_SCREEN, farScreen, screenFoot, stackTop, createSidelinePlacer } from "../qb/fp/js/scoreboard/sideline.js";
import { h } from "../qb/js/ui/dom.js";
import { FakeEl } from "./qb-scoreboard/dom.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");

// ------------------------------------------------------------ sideline

test("the sideline stack stands under the far screen and above the buttons", () => {
  assert.equal(stackTop({ foot: 300, top: 56, bottom: 800, height: 150, view: 900 }), 387);
  assert.equal(stackTop({ foot: 450, top: 56, bottom: 800, height: 150, view: 900 }), 477);
  assert.equal(stackTop({ foot: null, top: 56, bottom: 800, height: 150, view: 900 }), 387);
  assert.equal(stackTop({ foot: 700, top: 56, bottom: 800, height: 150, view: 900 }), 638, "clear of the buttons");
  assert.equal(stackTop({ foot: 700, top: 56, bottom: 150, height: 150, view: 900 }), 66, "never over the top bar");
  for (const view of [390, 650, 720, 844, 900, 1080]) {
    const y = stackTop({ foot: view * 0.4, top: 50, bottom: view - 90, height: 110, view });
    assert.ok(y > view * 0.4 && y + 110 <= view - 90, `${view}`);
  }
});

test("the far screen is found on either renderer", () => {
  const board = { at: [26, 160, 40], w: 40, h: 20 };
  assert.equal(farScreen({ isNew: true, world: { world: { board } } }), board);
  assert.equal(farScreen({ isNew: true, world: { world: null } }), null);
  assert.equal(farScreen({ isNew: false }), STANDARD_SCREEN);
  assert.equal(farScreen({}), STANDARD_SCREEN);
  assert.match(read("qb/js/gameday/stadium.js"), /addVideoboard\(173\.8, 46, 14\.2, 43\.2, true\)/, "the standard screen is where it is taken to be");
  assert.ok(Math.abs(STANDARD_SCREEN.at[2] - STANDARD_SCREEN.h / 2 - 43.2) < 1e-9);
  assert.equal(screenFoot({ screen: (x, y, z) => ({ y: 500 - z + x }) }, board), 500 - 30 + 46);
  assert.equal(screenFoot({ screen: () => null }, board), null);
});

test("the stack is placed once for each view and window size", () => {
  const stage = new FakeEl("div"), banner = new FakeEl("div"), card = new FakeEl("div");
  const big = h("div", { class: "big", text: "Your ball" });
  big.offsetHeight = 60; banner.append(big);
  card.getBoundingClientRect = () => ({ height: 100 });
  let foot = 500;
  const pic = { size: { w: 1440, h: 900 }, screen: () => ({ y: foot }) };
  const p = createSidelinePlacer({ stage, banner, card }), view = {}, clear = { top: 56, bottom: 100 };
  p.place(view, pic, clear, 1);
  assert.ok(stage.classList.contains("sb-placed"));
  assert.equal(stage.style.getPropertyValue("--sb-top"), "527px");
  assert.equal(stage.style.getPropertyValue("--sb-card"), "595.0px");
  foot = 520;
  p.place(view, pic, clear, 1);
  assert.equal(stage.style.getPropertyValue("--sb-top"), "527px", "a drifting camera leaves it still");
  p.place(view, pic, clear, 1.25);
  assert.equal(stage.style.getPropertyValue("--sb-card"), `${((547 + 68) / 1.25).toFixed(1)}px`, "in the card's own pixels");
  big.classList.add("bad");
  p.place({}, pic, clear, 1);
  assert.equal(card.getAttribute("data-tone"), "bad", "the card takes the banner's tone");
  banner.hidden = true;
  p.place(view, pic, clear, 1);
  assert.equal(card.getAttribute("data-tone"), null);
  assert.equal(stage.style.getPropertyValue("--sb-card"), "547.0px");
  p.place(null, pic, clear, 1);
  assert.ok(!stage.classList.contains("sb-placed"));
});
