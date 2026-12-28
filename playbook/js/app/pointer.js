// The mouse, finger and arrow keys on the board: moving players from spot to
// spot, drawing paths click by click, and moving a path's dots.
import { fieldX, fieldY, screenX, screenY } from "../render/viewport.js";
import { MAX_POINTS } from "../sim/schema.js";
import { hasSteps, holdersOf, keepAsDrawn, pointOn, lineOf, redrawerOf } from "../sim/ball-steps.js";
import { canCarry, giveBall, isOut, joinReads, keepJob, runnerOf } from "./assign.js";
import { wirePitch } from "./pitch-tool.js";
import { carryRoutes, nearestSpot, placePlayer, routeStarts, stepSpot, takenSpots } from "./grid.js";
import { app, BALL_X, LOS, motionStep, pathPoints, selectedPlayer } from "./state.js";

const REACH = { mouse: { player: 16, dot: 13, drag: 3 }, touch: { player: 26, dot: 24, drag: 7 } };
const OTHER_MAN = 14;
const PAST_LINE = 0.5;
const MARK_MS = 700;
const DOUBLE_MS = 500;

const round1 = (v) => Math.round(v * 10) / 10;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

// preview  the play changed on screen, mid-gesture
// commit   the gesture is over and the play should be saved, with a note to show if any
// release  the gesture is over and nothing changed
// select   the selection or the drawing state changed
export function wirePointer({ canvas, board, scene, redraw, preview, commit, release, select, reset, say }) {
  const { vp } = board;
  let rect = null;
  let markTimer = 0;
  let endedAt = 0;
  // The dots of a finished path clicked last, along the path: { vertex, spot },
  // where `spot` is the click itself, which may be up to a yard from the dot.
  let clicked = [];

  const at = (ev) => {
    if (!rect) rect = canvas.getBoundingClientRect();
    return { x: ev.clientX - rect.left, y: ev.clientY - rect.top };
  };
  const forgetRect = () => {
    rect = null;
  };
  const reach = () => (app.touch ? REACH.touch : REACH.mouse);
  const pitching = wirePitch({ vp, reach, preview, say });

  function nearestPlayer(pt, limitFor) {
    let best = null;
    let bestD = Infinity;
    app.spec.players.forEach((p, i) => {
      const x = app.mode === "design" ? BALL_X + p.align.dx : scene.x[i];
      const y = app.mode === "design" ? LOS + p.align.dy : scene.y[i];
      const d = Math.hypot(screenX(vp, x) - pt.x, screenY(vp, y) - pt.y);
      if (d <= bestD && d < limitFor(p)) {
        bestD = d;
        best = { playerId: p.id, d };
      }
    });
    return best;
  }

  function nearestDot(pt, limit, kinds) {
    const { id } = selectedPlayer();
    let best = null;
    let bestD = limit;
    for (const kind of kinds) {
      (pathPoints(id, kind) || []).forEach((q, idx) => {
        const d = Math.hypot(screenX(vp, BALL_X + q.dx) - pt.x, screenY(vp, LOS + q.dy) - pt.y);
        if (d <= bestD) {
          bestD = d;
          best = { playerId: id, kind, idx, d };
        }
      });
    }
    return best;
  }

  // The selected man's path was drawn since the tool was picked, so its dots work.
  const isLive = () => !!app.drawing && app.drawing.playerId === app.selectedId && app.drawing.kind === app.tool;
  const isDrawing = () => isLive() && !app.drawing.done;

  // The first points of a new path drawn over a finished one, when they were
  // clicked right on its dots. Such a click also just picks the dot, so the new
  // path only starts with the next click on the field.
  const begun = () => (isLive() && !isDrawing() && app.vertex && clicked.at(-1)?.vertex === app.vertex ? clicked : []);

  function endPath() {
    if (app.drawing) app.drawing.done = true;
    app.pen = null;
  }

  // With a path tool, how near a press must be to a man to mean him and not a
  // point of the path. A finger's usual reach is several yards of a small board,
  // so it only counts where the path is not likely to go: at or behind the line,
  // before the first point or once the path has gone past the line.
  function reachWhileDrawing(p, y) {
    const close = Math.max(8, vp.scale * 0.6);
    if (p.id === app.selectedId) return close;
    const far = Math.max(close, Math.min(reach().player, OTHER_MAN));
    const inside = p.pos === "OL" || p.pos === "QB";
    if (isDrawing()) {
      const last = pathPoints(app.selectedId, app.tool).at(-1);
      if (y < PAST_LINE && last?.dy >= PAST_LINE) return far;
      return inside ? 0 : vp.scale * 0.6;
    }
    if (y >= PAST_LINE) return vp.scale * 0.6;
    // Any motion, and a back's path past the line's own men, may start right over
    // the middle. The quarterback has the ball, so a press on him means him.
    if (inside) return app.tool === "motion" || (p.pos === "OL" && selectedPlayer().align.dy <= -2) ? 0 : close;
    return app.tool === "route" ? far : close;
  }

  // What a press means. With Move, the nearest thing within reach. With a path
  // tool, a point of the path unless it is right on a man or on a dot of the path
  // just drawn. The dots of an older path, which it replaces, do not count.
  function under(pt) {
    const moving = app.tool === "select";
    const y = fieldY(vp, pt.y) - LOS;
    const player = nearestPlayer(pt, moving ? () => reach().player : (p) => reachWhileDrawing(p, y));
    const dot = moving ? nearestDot(pt, reach().dot, ["route", "run", "motion"]) : isLive() ? nearestDot(pt, Math.max(8, Math.min(reach().dot, vp.scale * 0.9)), [app.tool]) : null;
    if (dot && (!player || dot.d <= player.d)) return { dot };
    return player ? { player } : null;
  }

  function penLine(pt) {
    if (app.tool === "select" || app.mode !== "design" || app.touch) return null;
    if (app.tool === "pitch") return app.pitch ? { from: pointOn(lineOf(app.spec, app.pitch.actorId), app.pitch.at), x: pt.x, y: pt.y } : null;
    const p = selectedPlayer();
    const pts = isDrawing() ? pathPoints(p.id, app.tool) : null;
    const from = pts?.length ? pts[pts.length - 1] : begun().at(-1)?.spot || (app.tool === "motion" ? p.align : board.routeStart(app.spec, p));
    return { from, x: pt.x, y: pt.y };
  }

  function press(ev, gesture, pt) {
    app.gesture = { ...gesture, pointerId: ev.pointerId, downX: pt.x, downY: pt.y, x: pt.x, y: pt.y, live: false, moved: !!gesture.moved, fresh: false };
    app.pen = null;
    canvas.setPointerCapture(ev.pointerId);
    canvas.classList.add("is-holding");
  }

  function pressPlayer(ev, playerId, pt) {
    const p = app.spec.players.find((q) => q.id === playerId);
    press(
      ev,
      {
        kind: "player",
        playerId,
        grabX: fieldX(vp, pt.x) - BALL_X - p.align.dx,
        grabY: fieldY(vp, pt.y) - LOS - p.align.dy,
        fromDx: p.align.dx,
        fromDy: p.align.dy,
        starts: routeStarts(app.spec),
        taken: takenSpots(app.spec, playerId),
        redrawPaths: redrawerOf(app.spec),
      },
      pt
    );
  }

  // Clears the way for a new path and returns its empty list of points.
  function startPath(p, kind) {
    const { spec } = app;
    app.drawing = { playerId: p.id, kind, done: false };
    if (kind === "motion") {
      const trigger = motionStep(p.id)?.trigger || "snapAtEnd";
      const step = { kind: "motion", playerId: p.id, trigger, path: [] };
      spec.presnap = [...spec.presnap.filter((s) => s.kind !== "motion"), step];
      return step.path;
    }
    if (kind === "run") {
      for (const q of spec.players) if (q.id === p.id ? spec.assignments[q.id]?.role !== "runner" : spec.assignments[q.id]?.role === "runner") keepJob(spec, q.id);
      return giveBall(spec, p, []);
    }
    const route = { releaseDelay: spec.assignments[p.id]?.route?.releaseDelay || 0, pts: [] };
    const out = isOut(spec, p.id);
    spec.assignments[p.id] = { role: "route", route };
    joinReads(spec, p.id, out);
    return route.pts;
  }

  function fieldPoint(pt, kind) {
    const dx = round1(clamp(fieldX(vp, pt.x) - BALL_X, -25, 25));
    const dy = round1(fieldY(vp, pt.y) - LOS);
    return kind === "motion" ? { dx, dy: clamp(dy, -11, -0.8) } : { dx, dy: clamp(dy, -10, Math.min(60, vp.yMax - LOS - 0.5)) };
  }

  function newPoint(kind, spot, first) {
    if (kind === "route") return { ...spot, pace: 1, action: first ? "cut" : "run" };
    return kind === "motion" ? { ...spot, speedFrac: 0.88 } : spot;
  }

  function addPoint(ev, pt) {
    const p = selectedPlayer();
    const kind = app.tool;
    if (kind === "run" && !canCarry(p)) {
      say(`${p.label} is a lineman, so he can't carry the ball. ${app.touch ? "Tap" : "Click"} the man who should.`);
      return;
    }
    const wasRun = app.spec.playType === "run" && runnerOf(app.spec)?.id === p.id;
    const starts = kind === "motion" ? routeStarts(app.spec) : null;
    const spots = [...begun().map((d) => d.spot), fieldPoint(pt, kind)];
    const other = kind === "motion" && !isDrawing() ? app.spec.presnap.find((s) => s.kind === "motion" && s.playerId !== p.id) : null;
    const pts = (isDrawing() && pathPoints(p.id, kind)) || startPath(p, kind);
    if (pts.length >= MAX_POINTS) {
      say(`A path can have ${MAX_POINTS} points.`);
      return;
    }
    for (const spot of spots) pts.push(newPoint(kind, spot, !pts.length));
    app.vertex = { playerId: p.id, kind, idx: pts.length - 1 };
    if (starts) carryRoutes(app.spec, starts);
    press(ev, { ...app.vertex, kind: "dot", pathKind: kind, starts }, pt);
    app.gesture.moved = true;
    if (other) app.gesture.note = `One man can be in motion at a time, so ${app.spec.players.find((q) => q.id === other.playerId)?.label || "the other man"}'s motion was removed.`;
    if (kind === "run" && hasSteps(app.spec)) {
      if (!holdersOf(app.spec).early.has(p.id)) app.gesture.note = `That is ${p.label}'s path. Use Pitch to get him the ball.`;
    } else if (kind === "run" && !wasRun) app.gesture.note = `This is now a run, and ${p.label} carries the ball.`;
    preview();
  }

  function onDown(ev) {
    if (ev.button !== 0 || app.gesture || app.mode === "live") return;
    rect = null;
    app.touch = ev.pointerType === "touch";
    const pt = at(ev);

    if (app.mode === "replay") {
      const hit = nearestPlayer(pt, () => reach().player);
      if (!hit) return;
      reset();
      app.selectedId = hit.playerId;
      app.vertex = null;
      pressPlayer(ev, hit.playerId, pt);
      select();
      return;
    }

    if (app.tool === "pitch") {
      const gesture = pitching.down(pt);
      if (gesture) press(ev, gesture, pt);
      select();
      return;
    }

    const hit = under(pt);
    if (hit?.dot) {
      const { playerId, kind, idx } = hit.dot;
      press(ev, { kind: "dot", playerId, pathKind: kind, idx, starts: kind === "motion" ? routeStarts(app.spec) : null, begun: begun() }, pt);
      app.vertex = { playerId, kind, idx };
      select();
    } else if (hit?.player) {
      const { playerId } = hit.player;
      if (playerId !== app.selectedId) app.drawing = null;
      app.selectedId = playerId;
      app.vertex = null;
      pressPlayer(ev, playerId, pt);
      select();
    } else if (app.tool !== "select") {
      addPoint(ev, pt);
    }
  }

  function onMove(ev) {
    const g = app.gesture;
    if (g) {
      if (ev.pointerId !== g.pointerId) return;
      const pt = at(ev);
      g.x = pt.x;
      g.y = pt.y;
      if (!g.live) {
        if (Math.hypot(g.x - g.downX, g.y - g.downY) < reach().drag) return;
        g.live = true;
      }
      g.fresh = true;
      redraw();
      return;
    }
    if (app.mode !== "design" || ev.pointerType === "touch") return;
    app.touch = false;
    const pt = at(ev);
    const hit = app.tool === "pitch" ? pitching.isOver(pt) : under(pt);
    canvas.classList.toggle("is-over", !!hit);
    const pen = hit && app.tool !== "pitch" ? null : penLine(pt);
    if (pen || app.pen) {
      app.pen = pen;
      redraw();
    }
  }

  // Runs once a frame while something is held, with the latest pointer position.
  function step(now) {
    const g = app.gesture;
    if (!g || !g.fresh) return;
    g.fresh = false;
    if (g.pitching) {
      if (g.kind === "spot") app.pen = penLine(g);
      else pitching.drag(g);
      return;
    }
    if (g.kind === "player") {
      const p = app.spec.players.find((q) => q.id === g.playerId);
      app.movingId = p.id;
      const spot = nearestSpot(fieldX(vp, g.x) - BALL_X - g.grabX, fieldY(vp, g.y) - LOS - g.grabY, g.taken, { held: p.align });
      if (!spot || (spot.dx === p.align.dx && spot.dy === p.align.dy)) return;
      board.startGlide(p, now);
      placePlayer(app.spec, p, spot, g.starts);
      preview();
      return;
    }
    const q = pathPoints(g.playerId, g.pathKind)?.[g.idx];
    if (!q) return;
    const spot = fieldPoint(g, g.pathKind);
    if (spot.dx === q.dx && spot.dy === q.dy) return;
    q.dx = spot.dx;
    q.dy = spot.dy;
    if (g.pathKind !== "motion") keepAsDrawn(app.spec, g.playerId);
    if (g.starts) carryRoutes(app.spec, g.starts);
    g.moved = true;
    preview();
  }

  function onUp(ev) {
    const g = app.gesture;
    if (!g || ev.pointerId !== g.pointerId) return;
    step(performance.now());
    app.gesture = null;
    clearTimeout(markTimer);
    app.movingId = null;
    canvas.classList.remove("is-holding");
    if (g.pitching) {
      app.pen = null;
      pitching.up(g);
      settle(g);
      select();
      return;
    }
    if (g.kind === "player") {
      const p = app.spec.players.find((q) => q.id === g.playerId);
      g.moved = p.align.dx !== g.fromDx || p.align.dy !== g.fromDy;
      if (g.moved) g.redrawPaths();
    } else if (!g.moved && app.tool === g.pathKind && g.idx < pathPoints(g.playerId, g.pathKind).length - 1) {
      if (app.drawing.done) clicked = [...g.begun.filter((d) => d.vertex.idx < g.idx), { vertex: app.vertex, spot: fieldPoint({ x: g.downX, y: g.downY }, g.pathKind) }];
      select();
    } else if (!g.moved && app.tool === g.pathKind) {
      // A click on the last dot ends the path, and a later one picks it up again.
      // The second click of a double click does neither.
      const now = performance.now();
      if (!app.drawing.done) {
        endPath();
        endedAt = now;
      } else if (now - endedAt > DOUBLE_MS) app.drawing.done = false;
      select();
    }
    settle(g);
    redraw();
  }

  // What is said about the play is worked out again once nothing is held.
  function settle(g) {
    if (!g.moved) return release();
    preview();
    commit({ note: g.note });
  }

  function onLeave() {
    if (!app.pen) return;
    app.pen = null;
    redraw();
  }

  // One yard for each press of an arrow key: the chosen dot, or else the man.
  function nudge(stepX, stepY) {
    const v = app.vertex;
    const dot = v && pathPoints(v.playerId, v.kind)?.[v.idx];
    if (dot) {
      const starts = v.kind === "motion" ? routeStarts(app.spec) : null;
      const spot = fieldPoint({ x: screenX(vp, BALL_X + dot.dx + stepX), y: screenY(vp, LOS + dot.dy + stepY) }, v.kind);
      if (spot.dx === dot.dx && spot.dy === dot.dy) return;
      dot.dx = spot.dx;
      dot.dy = spot.dy;
      clicked = [];
      app.pen = null;
      if (v.kind !== "motion") keepAsDrawn(app.spec, v.playerId);
      if (starts) carryRoutes(app.spec, starts);
      preview();
      commit({ merge: `dot:${v.playerId}:${v.kind}:${v.idx}` });
      return;
    }
    const p = selectedPlayer();
    const spot = stepSpot(p.align, stepX, stepY, takenSpots(app.spec, p.id));
    if (!spot) return;
    clicked = [];
    const redrawPaths = redrawerOf(app.spec);
    board.startGlide(p, performance.now());
    placePlayer(app.spec, p, spot);
    redrawPaths();
    app.movingId = p.id;
    app.pen = null;
    clearTimeout(markTimer);
    markTimer = setTimeout(() => {
      if (app.gesture) return;
      app.movingId = null;
      redraw();
    }, MARK_MS);
    preview();
    commit();
  }

  // From the keyboard: a new point of the path, three yards on from its end.
  function addAhead() {
    const kind = app.tool;
    if (kind === "select" || kind === "pitch" || app.mode !== "design") return false;
    const p = selectedPlayer();
    if (kind === "run" && !canCarry(p)) return false;
    const pts = isDrawing() ? pathPoints(p.id, kind) : null;
    const from = pts?.at(-1) || (kind === "motion" ? p.align : board.routeStart(app.spec, p));
    const prev = pts?.length > 1 ? pts.at(-2) : pts?.length ? (kind === "motion" ? p.align : board.routeStart(app.spec, p)) : null;
    let dx = prev ? from.dx - prev.dx : kind === "motion" ? (p.align.dx > 0 ? -1 : 1) : 0;
    let dy = prev ? from.dy - prev.dy : kind === "motion" ? 0 : 1;
    const len = Math.hypot(dx, dy) || 1;
    dx = (dx / len) * 3;
    dy = (dy / len) * 3;
    const pt = { x: screenX(vp, BALL_X + from.dx + dx), y: screenY(vp, LOS + from.dy + dy) };
    const wasRun = app.spec.playType === "run" && runnerOf(app.spec)?.id === p.id;
    const starts = kind === "motion" ? routeStarts(app.spec) : null;
    const other = kind === "motion" && !pts ? app.spec.presnap.find((s) => s.kind === "motion" && s.playerId !== p.id) : null;
    const list = pts || startPath(p, kind);
    if (list.length >= MAX_POINTS) return false;
    list.push(newPoint(kind, fieldPoint(pt, kind), !list.length));
    app.vertex = { playerId: p.id, kind, idx: list.length - 1 };
    app.pen = null;
    if (starts) carryRoutes(app.spec, starts);
    let note = "";
    if (other) note = `One man can be in motion at a time, so ${app.spec.players.find((q) => q.id === other.playerId)?.label || "the other man"}'s motion was removed.`;
    else if (kind === "run" && !hasSteps(app.spec) && !wasRun) note = `This is now a run, and ${p.label} carries the ball.`;
    preview();
    commit({ note });
    return true;
  }

  canvas.addEventListener("pointerdown", onDown);
  canvas.addEventListener("pointermove", onMove);
  canvas.addEventListener("pointerup", onUp);
  canvas.addEventListener("pointercancel", onUp);
  canvas.addEventListener("lostpointercapture", onUp);
  canvas.addEventListener("pointerleave", onLeave);
  window.addEventListener("scroll", forgetRect, { passive: true, capture: true });
  window.addEventListener("resize", forgetRect);

  return { step, nudge, addAhead, forgetRect, isDrawing, isLive, hasBegun: () => begun().length > 0, endPath };
}
