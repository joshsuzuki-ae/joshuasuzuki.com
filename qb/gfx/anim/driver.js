// What each player is doing: the Gameday motion and recorded takes, driven
// frame by frame as the game drives them. No drawing.
import { DT } from "../../js/sim/engine.js";
import { seen, memoryFade } from "../../js/sim/vision.js";
import { buildOf } from "../../js/gameday/rig.js";
import { createCaptured, createEyeGuard } from "../../js/gameday/captured.js";
import { createMotion, createCatchEase, createMeshEase, createApart, createAfter, createBefore, tackleEase, shoveEase, whoFalls, momentOf, ballHolder, aheadX, aheadY, stepPlayClock, animDt } from "../../js/gameday/motion.js";
import { tapeEase } from "./ease.js";
import { sidelineCatch } from "./layers/catch/sideline.js";
import { rememberApart } from "../../js/gameday/tape-kept.js";
import { createClear, clearOut, noteBody } from "./clear.js";
import { trimsRoom } from "./solid-room.js";
import { createAvoid } from "./avoid.js";
import { createLanes } from "./lanes.js";
import { rememberLanes } from "./tape-kept-lanes.js";
import { createSwayed } from "../../js/gameday/fight-sway.js";
import { separatePresnapDefense, shouldCutDeadJump } from "../../js/gameday/scene.js";

const GHOST = Object.fromEntries(["jersey", "pants", "socks", "helmet", "stripe", "mask", "skin", "shoe", "glove"].map((k) => [k, "#9fb0c8"]));

// Longest forward jump on a tape that still counts as playing on.
const SEEK = 0.1;
// Less time than this between two frames is rounding in a held clock.
const DUST = 1e-6;
const undust = (dt) => (dt > DUST ? dt : 0);
const NONE = [];

export function createDriver(clips, theme, clear = true, avoid = true) {
  const around = clear && avoid ? createAvoid() : null;
  const aside = createClear(), lanes = rememberLanes(createLanes());
  // After the whistle a man going round the camera starts from there.
  const spaced = { get(id) { const a = apart.get(id), o = lanes.get(id); return o ? [(a ? a[0] : 0) + o[0], (a ? a[1] : 0) + o[1]] : a; }, gliding: (id) => apart.gliding(id) };
  const sway = createSwayed(), left = sway.with(spaced);
  const captured = createCaptured(clips);
  const motion = createMotion(), catchEase = tapeEase(createCatchEase()), meshEase = createMeshEase(), apart = rememberApart(createApart(true)), after = createAfter(), before = createBefore(), eyeGuard = createEyeGuard();
  const offsets = new Map(), falls = new WeakMap(), builds = new WeakMap(), lying = [], owners = [];
  const clock = { at: null, t: null, offense: null, tape: false, phase: null, rewound: false };
  let fallers = null, pace = null, lens = null, drawnAt = null, wasLoose = false, seenAt = 0;
  const lastSeen = { play: null, t: null, phase: null, replay: false };

  // frame: as scene.js and the renderer take it.
  function update(frame) {
    const s = frame.state, now = frame.now || 0, scale = frame.scale || 1, tape = frame.tape || null;
    // `shown` tells one play from the next: a sideline catch is drawn
    // through a wrapper of it, and each moment of a tape is its own.
    const shown = tape ? momentOf(s, tape) : s, play = sidelineCatch(shown);
    const lead = Math.min(Math.max(tape ? tape.fraction * DT : frame.lead || 0, 0), 0.05);
    const vis = frame.vision, hide = frame.hide, presnap = s.phase === "presnap";
    let fl = falls.get(s);
    if (!fl) falls.set(s, (fl = { deadAt: null, set: null }));
    const tail = !!(play.incompleteTail && play.incompleteTail.active);
    if (s.phase === "dead" && !frame.replay && !tail) { if (fl.deadAt === null) { fl.deadAt = now; fl.set = whoFalls(s); if (fallers) fl.set = fallers(s, fl.set); } }
    else { fl.deadAt = null; fl.set = null; }
    const ctx = { state: play, lead, huddle: !!frame.huddle, fallers: frame.replay ? null : fl.set, deadFor: fl.deadAt === null ? 0 : now - fl.deadAt, replay: !!frame.replay, snap: !!frame.cut, eyes: frame.eyes, eyesUp: frame.eyesUp || 0, alone: eyeGuard.alone(), driven: true };
    if (tape && frame.steadyEye) ctx.keepsTape = true;
    if (vis) ctx.unseen = (p) => seen(vis.v, p.x, p.y) < 0.2;
    if (frame.fallers !== undefined) { ctx.fallers = fallers ? fallers(s, frame.fallers) : frame.fallers; ctx.deadFor = frame.deadFor || 0; }
    const first = drawnAt === null;
    const dt = first ? 0 : undust(Math.min(0.1, Math.max(0, now - drawnAt)));
    drawnAt = now;
    const loose = play.phase === "dead" && !ctx.replay && !tail;
    // Skipping ahead to the end of a play is a cut. Playing on past the
    // whistle is not, though the clock below starts over when leaving it.
    if (!first && loose && !wasLoose && shouldCutDeadJump({ loose, wasLoose, wasReplay: lastSeen.replay, samePlay: shown === lastSeen.play, lastPhase: lastSeen.phase, lastT: lastSeen.t, t: play.t, dt, resultKind: play.result ? play.result.kind : null })) { ctx.snap = true; apart.reset(); lanes.reset(); }
    if (!ctx.replay) { lastSeen.play = shown; lastSeen.t = play.t; lastSeen.phase = play.phase; }
    lastSeen.replay = ctx.replay;
    const pLead = loose ? 0 : lead;
    const baseCut = ctx.snap || first || wasLoose;
    const leap = !loose && clock.at !== null && (tape || frame.replay || frame.seek) && play.t + pLead - clock.at > Math.min(0.25, Math.max(SEEK, dt * 4 + 0.02));
    let playDt = dt, rewound = false;
    if (loose) { clock.at = clock.t = clock.offense = clock.phase = null; clock.tape = clock.rewound = false; }
    else {
      // The clock starts over as the offense reaches the line from its
      // huddle. That is the same down, so the players carry on.
      const arrives = clock.huddled && !ctx.huddle && !ctx.replay && !tape && play.phase === "presnap" && !!play.atLine && clock.offense === s.offense;
      playDt = stepPlayClock(clock, { t: play.t, lead: pLead, phase: play.phase, offense: s.offense, tape: !!tape, cut: baseCut || leap || arrives, first, dt });
      rewound = !!clock.rewound || (leap && !baseCut);
      if (play.phase === "dead" && !(play.incompleteTail && (ctx.replay || tail))) playDt = dt;
    }
    clock.huddled = ctx.huddle && play.phase === "presnap";
    if (rewound || (wasLoose && ctx.replay)) ctx.snap = true;
    // Seconds the play moved, also when a held tape is dragged forward
    // into its last moment, where animDt() is zero.
    const moment = play.t + pLead, shift = Math.abs(moment - seenAt) <= DUST ? 0 : moment - seenAt;
    seenAt = moment;
    ctx.playDt = playDt = undust(playDt);
    const cut = baseCut || rewound;
    const eased = catchEase.update(play, { now, lead: pLead, replay: ctx.replay && !tape, deadFor: tape ? 0 : ctx.deadFor, cut: rewound && ctx.replay }, !!ctx.snap || rewound);
    const meshed = meshEase.update(play, now, rewound, ctx.replay, tape);
    const out = shoveEase(play, ctx.replay ? 0 : ctx.deadFor) || NONE;
    sway.frame(play, moment);
    if (!tail) after.update(play, { deadFor: ctx.deadFor, dt, replay: ctx.replay, fallers: ctx.fallers, down: captured.down, bodies: lying, apart: left, scale, shoved: out, huddle: ctx.huddle, eyes: frame.eyes, home: theme.road ? "D" : "O" });
    before.update(play, { now, cut: ctx.snap, scale, defense: theme.defense });
    const tackled = tackleEase(play, ctx.fallers, ctx.deadFor);
    const item = (p, uni) => {
      let run = null;
      for (let i = 0; i < out.length; i++) if (out[i].id === p.id) { run = out[i] || null; break; }
      const on = ctx.replay || tail ? run : after.get(p.id) || run;
      const led = before.get(p.id);
      let build = builds.get(p);
      if (build === undefined) builds.set(p, (build = buildOf(p, uni)));
      const it = { p, uni, cold: false, build, pose: motion.pose(p, ctx, now, on, led), x: aheadX(p, pLead), y: aheadY(p, pLead), v: on ? [on.vx, on.vy] : null };
      if (on && on !== run) { it.x += on.dx; it.y += on.dy; } else sway.add(it);
      if (led) { it.x += led.dx; it.y += led.dy; }
      if (eased && p.id === eased.id) { it.x += eased.dx; it.y += eased.dy; }
      if (meshed && p.id === meshed.id) { it.x += meshed.dx; it.y += meshed.dy; }
      if (tackled && p.id === tackled.id) { it.x += tackled.dx; it.y += tackled.dy; }
      for (let i = 0; i < out.length; i++) { const e = out[i]; if (e && p.id === e.id && e === on) { it.x += e.dx; it.y += e.dy; } }
      if (p.id === frame.eyes) { it.headless = it.fixed = true; it.hideBody = it.pose.kind === "down" || (play.phase === "dead" && !ctx.replay); }
      return it;
    };
    const list = [], ghostList = [];
    for (const p of s.offense) if (!hide || !hide.has(p.id) || lanes.keeps(p, frame, lens)) list.push(item(p, theme.offense));
    for (const p of s.defense) {
      if (hide && hide.has(p.id)) continue;
      if (vis && seen(vis.v, p.x, p.y) < 0.2) {
        const m = vis.mem.get(p.id), f = m ? memoryFade(vis.v, m, vis.now) : 0;
        if (f > 0.02) { const g = { ...p, x: m.x, y: m.y, facing: m.facing, vx: 0, vy: 0 }; ghostList.push({ p: g, uni: GHOST, alpha: f * 0.42, pose: motion.pose(g, ctx, now) }); }
        continue;
      }
      list.push(item(p, theme.defense));
    }
    if (!loose) {
      if (offsets.size || (presnap && !ctx.huddle)) separatePresnapDefense(list, scale, s.los, { offsets, dt, cut: cut || ctx.huddle, active: presnap && !ctx.huddle });
      lanes.frame(play, pLead, frame.eyes, scale, dt);
      if (frame.eyes !== undefined && frame.eyes !== null && !ctx.huddle && !frame.coach) lanes.update(list, play, { eyes: frame.eyes, lens, scale, dt: playDt || (tape && !cut ? Math.max(0, shift) : 0), lead: pLead, cut: !!ctx.snap || first || rewound, frame });
      else lanes.reset();
      apart.frame(play, pLead, frame.eyes, scale, dt);
      apart.update(list, scale, dt, cut, !presnap, play.tapeHeld && play.phase === "dead" ? 0 : playDt);
    } else offsets.clear();
    if (around) around(list, ctx, scale, dt, !!ctx.snap || first || rewound);
    const give = clear && loose && !ctx.huddle;
    if (!give || ctx.snap || first) { aside.men.clear(); aside.bodies.length = 0; }
    if (give) clearOut(aside, list, { fallers: ctx.fallers, down: captured.down, scale, dt, deadFor: ctx.deadFor, holder: ballHolder(play), solid: trimsRoom(play) });
    aside.bodies.length = 0;
    wasLoose = loose;
    lying.length = 0;
    owners.length = 0;
    if (pace) pace.begin(frame, ctx, list, lens, animDt(ctx, dt), dt, !!ctx.snap || first || rewound, now, scale, ballHolder(play));
    for (const it of list) {
      const J = (it.J = pace ? pace.joints(it) : captured.joints(it, ctx, now, scale));
      if (J.release) {
        after.place(it.p.id, J.release[0], J.release[1]);
        // Take the move under him now, so his root never trails a frame.
        if (loose && after.get(it.p.id)) { it.x += J.release[0]; it.y += J.release[1]; }
      }
      if (it.pose.kind === "down" || captured.down(it.p.id)) {
        owners.push(it.p.id);
        if (give) noteBody(aside, J, it.p.id);
        lying.push(J.head[0], J.head[1], J.pelvis[0], J.pelvis[1], (J.legs[0].ankle[0] + J.legs[1].ankle[0]) / 2, (J.legs[0].ankle[1] + J.legs[1].ankle[1]) / 2);
      }
    }
    captured.placeHands(list, ctx, now);
    return { list, ghostList, ctx, play, eased, holder: ballHolder(play), lead, pLead, loose, tail,
      // Seconds the play's own animation moved; zero on a held frame.
      dt: animDt(ctx, dt), wall: dt,
      // A break in time: nothing carries over.
      // `ctx.snap` covers the caller's cut; `baseCut` above is only for
      // the game's own spacing and is true on every frame after the whistle.
      cut: !!ctx.snap || first || rewound, rewound, tape, shift };
  }
  // Replaces where the game has these men lying with where they are drawn.
  function lie(drawn) {
    const was = lying.splice(0);
    owners.forEach((id, i) => { if (!drawn.has(id)) lying.push(...was.slice(i * 6, i * 6 + 6)); });
    aside.bodies = aside.bodies.filter((b) => !drawn.has(b.id));
    for (const b of drawn.values()) if (b) {
      lying.push(...b.line);
      if (clear) aside.bodies.push(b);
    }
  }
  return { update, captured, eyeGuard, lie, look(l) { lens = l; }, setPace(p) { pace = p; }, setFallers(fn) { fallers = fn; } };
}
