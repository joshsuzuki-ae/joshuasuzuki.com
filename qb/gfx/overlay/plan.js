// What the overlay pass draws for one frame. No drawing here.
//
// drawArt() is the "Art on the turf" block of js/gameday/scene.js, without
// its contact blobs, and hands the same shapes to anything with the calls
// of createTurfArt() in js/gameday/turf-art.js. Change the two together:
// scripts/qb-gfx-overlay.test.js fails when they drift apart.
// Before each cue it names that cue through `art.cue(name, about)`, when
// `art` has one; ./style.js dresses each cue for this renderer.
import { FIELD_WIDTH } from "../../js/sim/field.js";
import { DT, predictRoute } from "../../js/sim/engine.js";
import { seen } from "../../js/sim/vision.js";
import { aheadX, aheadY } from "../../js/gameday/motion.js";
import { clipDepth } from "../../js/gameday/turf-art.js";
import { createAngleTrack } from "../../js/gameday/interpolate.js";
import { eyeWedgeShown, pocketClockShown, readColor } from "../../js/gameday/scene.js";

const NONE = {};

// The turn of the eye wedge, eased between simulation steps.
export const createWedgeTurn = () => createAngleTrack({ step: DT, sweep: 40 });

// The frame's fields as js/gameday/world.js and scene.js read them. On a
// tape `state` stays the frame's own state: QB1 leaves it dead there, First
// Person gives the moment shown.
export function readFrame(frame, look = null) {
  const art = frame.art || NONE, tape = frame.tape || null;
  return {
    // `bare` (First Person's broadcast replay) leaves all art off the turf.
    s: frame.bare ? null : frame.state,
    aids: art.aids || NONE,
    tape,
    replay: !!frame.replay,
    // Either place may ask for the coach's view.
    view: { routes: art.routes, knownRoutes: art.knownRoutes, focusId: art.focusId, hoverId: art.hoverId, keyDefender: art.keyDefender, reveal: art.reveal, tele: art.tele, gainMark: art.gainMark,
      huddle: !!frame.huddle, coach: !!(frame.coach || art.coach) },
    vis: frame.vision || null,
    eyes: frame.eyes,
    scale: frame.scale || 1,
    lead: Math.min(Math.max((tape ? tape.fraction * DT : frame.lead) || 0, 0), 0.05),
    cut: !!frame.cut,
    snow: !!(look && look.overlay && look.overlay.snow),
  };
}

// The scrimmage and first-down lines to draw, lowest first.
export const LINES = { width: 0.22, los: { color: "#2d76ee", alpha: 0.85 }, gain: { color: "#ffd400", alpha: 0.9 } };
export function linesFor(frame) {
  const s = frame.state, out = [];
  if (frame.lines === false || !s || !Number.isFinite(s.los)) return out;
  out.push({ y: s.los, ...LINES.los, gain: false });
  if (s.los + s.togo < 100) out.push({ y: s.los + s.togo, ...LINES.gain, gain: true });
  return out;
}

// Where each drawn player stands: (id) => [x, y] or null. `core` is the
// animation core's frame. Its root holds steady through a stride, and a hit
// or a block that carries the body off it carries the spot along.
export function drawnSpots(core) {
  const spots = new Map();
  if (!core) return () => null;
  for (const it of core.list || []) spots.set(it.p.id, [it.x, it.y]);
  for (const m of core.men || []) {
    const f = m.frame;
    if (!f) continue;
    let x = f.x, y = f.y;
    if ((m.owned > 0 || m.leaving > 0) && !m.eyes && m.pose && m.base) {
      const lx = m.pose.p[0] - m.base.p[0], lz = m.pose.p[2] - m.base.p[2];
      const c = Math.cos(f.face) * f.k, s = Math.sin(f.face) * f.k;
      x += lz * c - lx * s;
      y += lz * s + lx * c;
    }
    if (Number.isFinite(x) && Number.isFinite(y)) spots.set(m.id, [x, y]);
  }
  return (id) => spots.get(id) || null;
}

// Lays one frame's art down through `art`.
//   spot(id)   where that player is drawn, when known
//   turn       from createWedgeTurn(); without it the wedge is not eased
export function drawArt(art, F, { spot = () => null, turn = null, cut = F.cut } = {}) {
  const { s, view, aids, vis, lead, scale: figScale } = F;
  if (!s || !s.qb) return;
  const atm = { snow: F.snow ? 1 : 0 }, frame = { eyes: F.eyes };
  const byId = s.byId || NONE, qbId = s.qb.id;
  const presnap = s.phase === "presnap";
  const flowing = !F.tape && !F.replay && !view.huddle && (s.phase === "live" || s.phase === "air" || s.phase === "yac");
  const under = (p) => spot(p.id) || [aheadX(p, lead), aheadY(p, lead)];
  const cue = art.cue || (() => {});

  // ---- As in scene.js.
  if (presnap && view.routes && !view.huddle) {
    // Every route of the called play: the reads in their badge colors, the
    // rest in white and a little thinner; the one in focus stands out.
    for (const rt of view.routes) {
      if (rt.block) continue;
      const pts = clipDepth([{ x: rt.x, y: rt.y + 0.4 }, ...rt.pts], s.los + 21);
      const read = !!rt.readNum;
      const focus = view.focusId === rt.id;
      const w = (read ? 0.36 : 0.25) * (focus ? 1.3 : 1);
      const a = view.focusId && !focus ? 0.6 : 1;
      const dash = rt.check ? [0.7, 0.5] : null;
      const head = read ? 1.25 : 1.0;
      cue("route", { read, focus, dim: a < 1 });
      if (atm.snow > 0) art.line(pts, "#101418", w + 0.24, 0.7 * a, dash, head + 0.1);
      else art.line(pts, "#101418", w + 0.16, 0.36 * a, dash, head);
      art.line(pts, read ? readColor(rt.readNum) : "#f4f6fa", w, (read ? 0.95 : 0.82) * a, dash, read ? 1.1 : 0.85);
    }
  }
  if (((s.phase === "live" && !(s.tackle && s.t >= s.tackle.t0)) || s.phase === "air") && view.knownRoutes) {
    for (const rt of view.knownRoutes) {
      if (rt.block || !rt.readNum) continue;
      const r = byId[rt.id];
      if (!r || r.status === "blocking" || (vis && seen(vis.v, r.x, r.y) >= 1)) continue;
      cue("known");
      art.line([{ x: rt.x, y: rt.y }, ...rt.pts], readColor(rt.readNum), 0.2, 0.42, [0.5, 0.5]);
    }
  }
  if ((s.phase === "live" && !(s.tackle && s.t >= s.tackle.t0)) && aids.ghost > 0) {
    for (const r of s.receivers || []) {
      if (r.status === "blocking" || !r.readNum || (vis && seen(vis.v, r.x, r.y) < 1)) continue;
      const pts = [];
      for (let k = 0; k <= 6; k++) pts.push(predictRoute(r, (k / 6) * aids.ghost, s));
      cue("ghost");
      art.line(pts, readColor(r.readNum), 0.22, 0.6, [0.4, 0.35]);
    }
  }
  const coach = !!view.coach;
  if (eyeWedgeShown(s, { huddle: view.huddle, fog: !!vis, eyes: frame.eyes, coach })) {
    const [x, y] = spot(qbId) || (flowing ? under(s.qb) : [s.qb.x, s.qb.y]);
    const angle = flowing && turn ? turn.sample(s.offense, s.t, s.qbEyes.angle, lead, cut) : s.qbEyes.angle;
    cue("eyes");
    art.wedge(x, y, angle, 0.16, 16, "#ffffff", 0.1 + Math.min(s.qbEyes.stare || 0, 1.2) * 0.1);
  }
  if (pocketClockShown(s, { huddle: view.huddle, coach })) {
    const frac = presnap ? 1 : Math.max(0, Math.min(1, s.pressure.ttc / 2.6));
    const col = frac > 0.55 ? "#3ddc84" : frac > 0.3 ? "#ffd23f" : "#ff4d4d";
    const [x, y] = under(s.qb);
    cue("clock", { frac, live: !presnap });
    art.ring(x, y, 1.35, 0.1, "#ffffff", 0.2);
    art.ring(x, y, 1.35, 0.17, col, 0.95, 40, 1.35, frac);
  }
  if (view.keyDefender && byId[view.keyDefender]) {
    const [x, y] = under(byId[view.keyDefender]);
    cue("key");
    art.ring(x, y, 1.4, 0.12, "#ffd600", 0.9);
  }
  if (view.hoverId && byId[view.hoverId]) {
    const [x, y] = under(byId[view.hoverId]);
    cue("hover");
    art.ring(x, y, 0.95 * figScale, 0.1, "#ffffff", 0.9);
  }
  if (s.phase === "air" && !s.ball.throwaway && s.ball.target) cue("landing");
  if (s.phase === "air" && !s.ball.throwaway && s.ball.target) art.ring(s.ball.target.x, s.ball.target.y, 0.85, 0.14, "#ffffff", 0.75);
  if (view.reveal && s.phase === "dead") {
    // Coverage stays where the play ended, though the men walk off.
    for (const d of s.defense || []) {
      const a = d.ai && d.ai.assign;
      if (!a) continue;
      if (a.t === "zone") {
        const z = s.zones && s.zones[a.zone];
        if (!z) continue;
        const deep = z.kind === "deep";
        const col = deep ? "#5aa0ff" : "#ffbe3c";
        cue("zone", { deep });
        art.disc(z.lx, s.los + z.ld, deep ? 6 : 3.6, col, 0.13, 28, deep ? 4 : 2.6);
        art.ring(z.lx, s.los + z.ld, deep ? 6 : 3.6, 0.12, col, 0.75, 40, deep ? 4 : 2.6);
      } else if (a.t === "man" && a.targetId) {
        const r = byId[a.targetId];
        if (r) cue("man");
        if (r) art.line([{ x: d.x, y: d.y }, { x: r.x, y: r.y }], "#ff5a5a", 0.14, 0.85, [0.6, 0.45]);
      } else if (d.rush) { cue("rush"); art.disc(d.x, d.y, 0.9, "#ff3c3c", 0.35); }
    }
  }
  if (view.gainMark) {
    const g = view.gainMark;
    const fromY = Math.max(0, Math.min(100, g.fromY));
    const toY = Math.max(0, Math.min(100, g.toY));
    const span = Math.abs(toY - fromY);
    const cx = Math.max(2, Math.min(FIELD_WIDTH - 2, Number.isFinite(g.x) ? g.x : s.ballX));
    const bandCol = g.band || g.color || "#58c8ff";
    const lineCol = g.line || g.color || "#7cd6ff";
    const arrowCol = g.arrow || "#ffffff";
    cue("gain", { fromY, toY, span, cx, bandCol, lineCol, arrowCol });
    if (span >= 0.12) {
      art.rect(0.4, fromY, FIELD_WIDTH - 0.4, toY, bandCol, 0.16, 0.34);
      art.line([{ x: 0.55, y: fromY }, { x: 0.55, y: toY }], lineCol, 0.34, 0.94);
      art.line([{ x: FIELD_WIDTH - 0.55, y: fromY }, { x: FIELD_WIDTH - 0.55, y: toY }], lineCol, 0.34, 0.94);
    }
    art.line([{ x: 0.3, y: toY }, { x: FIELD_WIDTH - 0.3, y: toY }], "#0c1016", 0.44, 0.42);
    art.line([{ x: 0.3, y: toY }, { x: FIELD_WIDTH - 0.3, y: toY }], lineCol, 0.24, 0.94);
    if (span >= 0.35) {
      const head = span >= 1.4 ? Math.min(1.45, Math.max(0.85, span * 0.28)) : 0;
      art.line([{ x: cx, y: fromY }, { x: cx, y: toY }], "#0c1016", 0.54, 0.42, null, head ? head + 0.18 : 0);
      art.line([{ x: cx, y: fromY }, { x: cx, y: toY }], arrowCol, 0.32, 0.94, null, head);
      art.disc(cx, fromY, 0.38, "#0c1016", 0.45, 14);
      art.disc(cx, fromY, 0.24, lineCol, 0.95, 14);
    }
    art.disc(cx, toY, 0.52, "#0c1016", 0.4, 16);
    art.ring(cx, toY, 0.62, 0.16, arrowCol, 0.95, 24);
  }
  if (view.tele) for (const m of view.tele) {
    cue("tele", { fill: !!m.fill });
    if (m.fill) art.disc(m.x, m.y, m.r || 1.6, m.color || "#ffd84a", 0.18);
    art.ring(m.x, m.y, m.r || 1.6, 0.16, m.color || "#ffd84a", 0.95);
  }
  // ---- End.
}
