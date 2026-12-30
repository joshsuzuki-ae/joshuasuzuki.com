// Receiver tags, targeting and presses while the head turns on a play fake.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { command, step } from "../qb/js/sim/engine.js";
import * as v from "../qb/fp/js/view.js";
import * as M from "../qb/fp/js/hud/tags-model.js";
import { createTurn, stepTurn } from "../qb/fp/js/camera/head-turn.js";
import { createStill } from "../qb/fp/js/camera/shake-still.js";
import { createTurnTags, createPhase, stepPhase, cueSide, TURN_TAGS } from "../qb/fp/js/camera/head-turn-tags.js";
import { tagAt, bodyOf } from "../qb/fp/js/camera/head-turn-input.js";
import { createInput } from "../qb/fp/js/controls/input.js";
import { createControlSettings } from "../qb/fp/js/controls/settings.js";
import { smoother } from "../qb/fp/js/camera/track.js";
import { staged } from "./qb-audio/fp/test-kit.mjs";
import { DT, snap, camera, see } from "./qb-camera-plays.js";

const DEG = Math.PI / 180;
const BOOT = ["2027-01-02", "shanahan"];
const DEEP = ["2026-12-30", "shanahan"];

// Curves of the test's own, so it holds whatever model ships.
const outAndBack = (far = 160, way = 1) => () => ({
  begin: () => true,
  step(i, o) {
    if (i.t >= 1.4) { o.done = true; return; }
    const k = smoother((i.t - 0.05) / 0.5) * (1 - smoother((i.t - 0.65) / 0.75));
    o.yaw = way * far * DEG * k; o.on = k; o.look = 0.5; o.pitch = -6 * DEG * k;
  },
});
const spin = (way = 1) => () => ({
  begin: () => true,
  step(i, o) {
    if (i.t >= 1.4) { o.done = true; return; }
    const k = smoother((i.t - 0.05) / 1.35);
    o.home = way * 2 * Math.PI; o.yaw = o.home * k; o.on = Math.sin(Math.PI * k); o.look = 0.5;
  },
});

function project(c, w, h, x, y, z) {
  const cp = Math.cos(c.pitch), sp = Math.sin(c.pitch), cy = Math.cos(c.yaw), sy = Math.sin(c.yaw);
  const dx = x - c.x, dy = y - c.y, dz = z - c.z;
  const d = dx * cy * cp + dy * sy * cp + dz * sp;
  if (d < 0.06) return null;
  const r = dx * sy - dy * cy, u = -dx * cy * sp - dy * sy * sp + dz * cp;
  const t = Math.tan((c.fov * Math.PI) / 360);
  return { x: ((r / d / (t * (w / h))) * 0.5 + 0.5) * w, y: (0.5 - (u / d / t) * 0.5) * h, depth: d };
}

const classes = () => {
  const set = new Set();
  return { add: (c) => set.add(c), remove: (c) => set.delete(c), contains: (c) => set.has(c), toggle: (c, on = !set.has(c)) => { if (on) set.add(c); else set.delete(c); return on; } };
};
const element = (id) => ({ dataset: { targetId: id }, isConnected: true, hidden: false, style: {}, classList: classes(), getBoundingClientRect: () => ({ left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 }), closest: () => null });

// One page: camera, tags and controls, wired as main.js wires them.
function rig(s, { make = null, w = 1280, h = 720, touch = false, shake = "off", source = touch ? "touch" : "mouse" } = {}) {
  const c = camera("helmet", { shake, turn: make ? "full" : "off", aspect: w / h });
  if (make) {
    const set = WeakMap.prototype.set;
    let feel = null;
    WeakMap.prototype.set = function (k, val) { if (k === c.view && val && "turn" in val) feel = val; return set.call(this, k, val); };
    try { v.updateView(c.view, s, see(c.ctx, s), 0); } finally { WeakMap.prototype.set = set; }
    feel.turn = createTurn(make);
    stepTurn(feel.turn, c.view, s, c.ctx, 0, false);
  } else v.updateView(c.view, s, see(c.ctx, s), 0);
  const aimed = {}, spare = {};
  const other = { screen: (x, y, z) => project(spare, w, h, x, y, z) };
  const picture = { size: { w, h }, calls: 0, screen: (x, y, z) => project(aimed, w, h, x, y, z), instead(a) { picture.calls++; Object.assign(spare, a); return other; } };
  const tags = { board: M.createBoard() };
  const frame = { screen: picture.screen };
  const app = { look: c.ctx.look, lookSource: source, mouseLook: v.createMouseLook(), held: {}, visibleTargets: [], aimId: null, ease: null, touch, state: s, pocket: {} };
  const R = { c, s, app, tags, frame, picture, now: 1000, hold: null, pill: null, drawn: [], thumbs: new Map(), chips: { trail: [] }, players: new Map() };
  const input = (R.input = createInput({ app, view: c.view, values: createControlSettings().values, now: () => R.now, manual: () => true }));
  const root = { classList: classes(), children: [], contains: () => false, getBoundingClientRect: () => ({ left: 0, top: 0 }) };
  const canvas = (R.canvas = { closest: () => null });
  const els = new Map();
  R.still = createStill();
  R.turn = createTurnTags({ view: c.view, tags, frame, still: R.still, app, input, els, root, canvas: () => canvas, thumbs: R.thumbs, chips: R.chips, holding: () => R.hold, make });
  const recs = new Map();
  R.tick = () => {
    R.now += DT * 1000;
    input.edge(DT);
    if (app.ease) { app.look.yaw += (app.ease.to - app.look.yaw) * 0.2; }
    const aimedAt = v.aimedReceiver(s, Math.PI / 2 + app.look.yaw, s.qb.x, s.qb.y, 0.16, c.view.pitch, c.view.z);
    app.aimId = input.choose(s, { held: R.hold && R.hold.id, aimed: aimedAt ? aimedAt.id : null });
    R.eyes = aimedAt ? aimedAt.id : null;
    c.ctx.holding = !!R.hold;
    v.updateView(c.view, s, see(c.ctx, s), DT);
    v.cameraOf(c.view, 0, c.cam, w / h);
    Object.assign(aimed, c.cam);
    R.still.forget();
    R.still.hold(c.view, c.cam, w / h);
    R.still.release();
    for (const p of s.offense) R.players.set(p.id, { head: [p.x, p.y, 2.02] });
    R.turn.hold(c.cam, picture, true);
    app.visibleTargets = [];
    Object.assign(frame, { s, of: s, players: R.players, cam: c.cam, w, h, now: R.now, sky: false, touch, scale: 1, clear: { left: 12, right: 12, top: 44, bottom: 56 }, avoid: [], aim: app.aimId, hold: R.hold, pill: R.pill, canPass: s.phase === "live" && s.ball.state === "held", huddle: false, tele: null });
    const B = tags.board;
    M.beginFrame(B, frame);
    if (M.chipsUp(B)) for (const r of M.roster(s, B.list)) {
      const at = R.players.get(r.id), pt = M.crownOf(B, r.id);
      M.addChip(B, r, at, pt, v.inVisionCone(c.cam.yaw, c.cam.x, c.cam.y, at.head[0], at.head[1], pt, w, h), false);
    }
    M.addThrown(B);
    const trail = [];
    const each = (t, el) => {
      app.visibleTargets.push({ id: t.id, label: t.label, x: t.cx, y: t.cy, el, body: t.side ? null : bodyOf(t.at, frame.screen) });
      trail.push({ id: t.id, x: t.cx, y: t.cy });
    };
    const items = M.endFrame(B);
    R.drawn = frame.turn ? frame.turn.draw(B, items, each) : items;
    for (const it of R.drawn) {
      if (it.kind !== "chip") continue;
      if (!recs.has(it.id)) { const e = element(it.id); els.set(it.id, e); recs.set(it.id, { e, line: null }); }
      if (frame.turn) frame.turn.drew(it, recs.get(it.id));
      else if (!it.cue && !it.tucked) each(it, els.get(it.id));
    }
    R.chips.trail.push({ at: R.now, marks: trail });
    if (R.chips.trail.length > 30) R.chips.trail.shift();
    input.placed(s, root);
    R.turn.release();
    assert.deepEqual(c.cam, aimed, "the drawn camera is put back");
    return R;
  };
  // A press through stand-ins for main.js's two handlers.
  R.press = (x, y, pointerType = touch ? "touch" : "mouse") => {
    const got = { how: "", id: null };
    const ev = { target: canvas, button: 0, clientX: x, clientY: y, pointerId: 1, pointerType, timeStamp: R.now, preventDefault() {}, stopPropagation() {} };
    const begin = (id) => { got.id = id; R.hold = { id, pointerId: 1, lob: false, began: R.now }; };
    const tag = (e) => {
      if (R.turn.on && R.turn.press(e, tag, field, true)) return;
      got.how = "tag";
      begin(e.target.closest(".fp-target[data-target-id]").dataset.targetId);
    };
    const field = (e) => {
      if (R.turn.on && R.turn.press(e, tag, field, false)) return;
      got.how = "field";
      const pick = touch ? app.visibleTargets.find((t) => t.id === v.tappedMan(R.chips.trail, R.now, x, y)) : input.under(x, y) || input.away(x, y);
      if (pick) begin(pick.id);
    };
    R.thumbs.set(1, { field: true });
    field(ev);
    return got;
  };
  return R;
}

const marksOf = (R) => R.app.visibleTargets.map((t) => [t.id, t.x, t.y, t.body]);
const boardOf = (B) => ({ items: B.items.map((m) => [m.id, m.side, m.cx, m.cy, m.cls, m.row]), rows: B.rows.map((r) => [...r]) });
function run(s, rigs, secs, each = () => {}) {
  for (let i = 0; i < secs * 60 && s.phase !== "dead"; i++) {
    step(s);
    for (const R of rigs) R.tick();
    if (each(i) === false) break;
  }
}
