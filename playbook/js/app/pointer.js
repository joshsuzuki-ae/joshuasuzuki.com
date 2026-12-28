// The mouse, finger and arrow keys on the board: moving players from spot to
// spot, drawing paths click by click, and moving a path's dots.
import { fieldX, fieldY, screenX, screenY } from "../render/viewport.js";
import { clonePlay } from "../sim/schema.js";
import { MAX_POINTS } from "../sim/schema.js";
import { hasSteps, holdersOf, keepAsDrawn, nearestOn, pointOn, lineOf, redrawerOf } from "../sim/ball-steps.js";
import { canCarry, giveBall, isOut, joinReads, runnerOf } from "./assign.js";
import { wirePitch } from "./pitch-tool.js";
import { carryRoutes, nearestSpot, placePlayer, routeStarts, stepSpot, takenSpots } from "./grid.js";
import { app, motionStep, pathPoints, selectedPlayer } from "./state.js";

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
export function wirePointer({ canvas, board, scene, redraw, preview, commit, release, select, reset, say, zoomed = () => {} }) {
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
      const x = app.mode === "design" ? app.ballX + p.align.dx : scene.x[i];
      const y = app.mode === "design" ? app.los + p.align.dy : scene.y[i];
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
        const d = Math.hypot(screenX(vp, app.ballX + q.dx) - pt.x, screenY(vp, app.los + q.dy) - pt.y);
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
    // On a small board a run starts among the men on the line, so a finger there
    // means the path. The carrier is changed from the list beside the hint.
    if (app.touch && app.tool === "run" && y > -1.5 && canCarry(selectedPlayer())) return 0;
    return app.tool === "route" ? far : close;
  }

  // What a press means. With Move, the nearest thing within reach. With a path
  // tool, a point of the path unless it is right on a man or on a dot of the path
  // just drawn. The dots of an older path, which it replaces, do not count.
  function under(pt) {
    const moving = app.tool === "select";
    const y = fieldY(vp, pt.y) - app.los;
    const player = nearestPlayer(pt, moving ? () => reach().player : (p) => reachWhileDrawing(p, y));
    const dot = moving ? nearestDot(pt, reach().dot, ["route", "run", "motion"]) : isLive() ? nearestDot(pt, Math.max(8, Math.min(reach().dot, vp.scale * 0.9)), [app.tool]) : null;
    if (dot && (!player || dot.d <= player.d)) return { dot };
    if (player) return { player };
    return moving ? pathAt(pt) : null;
  }

  // The man whose path runs under a press on open grass.
  function pathAt(pt) {
    const dx = fieldX(vp, pt.x) - app.ballX;
    const dy = fieldY(vp, pt.y) - app.los;
    let best = null;
    let bestD = app.touch ? 14 : 8;
    for (const p of app.spec.players) {
      const motion = motionStep(p.id);
      for (const line of [lineOf(app.spec, p.id), motion?.path?.length ? [p.align, ...motion.path] : []]) {
        if (line.length < 2) continue;
        const d = nearestOn(line, dx, dy).d * vp.scale;
        if (d < bestD) {
          bestD = d;
          best = { path: p.id };
        }
      }
    }
    return best;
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
        grabX: fieldX(vp, pt.x) - app.ballX - p.align.dx,
        grabY: fieldY(vp, pt.y) - app.los - p.align.dy,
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
    if (kind === "run") return giveBall(spec, p, []);
    const route = { releaseDelay: spec.assignments[p.id]?.route?.releaseDelay || 0, pts: [] };
    const out = isOut(spec, p.id);
    spec.assignments[p.id] = { role: "route", route };
    joinReads(spec, p.id, out);
    return route.pts;
  }

  function fieldPoint(pt, kind) {
    const dx = round1(clamp(fieldX(vp, pt.x) - app.ballX, -25, 25));
    const dy = round1(fieldY(vp, pt.y) - app.los);
    const maxDy = Math.min(60, Math.min(109.2, vp.yMax) - app.los - 0.5);
    return kind === "motion" ? { dx, dy: clamp(dy, -11, -0.8) } : { dx, dy: clamp(dy, -10, maxDy) };
  }

  function newPoint(kind, spot, first) {
    if (kind === "route") return { ...spot, pace: 1, action: first ? "cut" : "run" };
    return kind === "motion" ? { ...spot, speedFrac: 0.88 } : spot;
  }

  function addPoint(ev, pt) {
    const p = selectedPlayer();
    const kind = app.tool;
    if (kind === "run" && !canCarry(p)) {
      say(`${p.label} is a lineman, so he can't carry the ball. ${app.touch ? "Pick" : "Click"} the man who should.`);
      return;
    }
    const wasRun = app.spec.playType === "run" && runnerOf(app.spec)?.id === p.id;
    const starts = kind === "motion" ? routeStarts(app.spec) : null;
    const spots = [...begun().map((d) => d.spot), fieldPoint(pt, kind)];
    const replaced = kind === "motion" && !isDrawing() ? app.spec.presnap.find((s) => s.kind === "motion" && s.playerId !== p.id && s.path?.length) : null;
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
    if (replaced) {
      app.gesture.note = `${p.label}'s motion replaces ${app.spec.players.find((q) => q.id === replaced.playerId)?.label || "another man"}'s. One man can be in motion at a time.`;
      app.gesture.undoable = true;
    }
    if (kind === "run" && hasSteps(app.spec)) {
      if (!holdersOf(app.spec).early.has(p.id)) app.gesture.note = `That is ${p.label}'s path. Use Pitch to get him the ball.`;
    } else if (kind === "run" && !wasRun) app.gesture.note = `This is now a run, and ${p.label} carries the ball.`;
    preview();
  }

  // Two fingers close in on the board and move around it. Whatever the first
  // finger had begun is taken back.
  const fingers = new Map();
  let pinch = null;
  let before = null;
  const spread = () => {
    const [a, b] = [...fingers.values()];
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, d: Math.max(20, Math.hypot(a.x - b.x, a.y - b.y)) };
  };
  function startPinch() {
    const g = app.gesture;
    if (g) {
      app.gesture = null;
      app.movingId = null;
      canvas.classList.remove("is-holding");
      if (before) Object.assign(app, before);
      release();
      preview();
      release();
      select();
    }
    const s = spread();
    pinch = { zoom: board.zoom(), d: s.d, x: fieldX(vp, s.x), y: fieldY(vp, s.y) };
  }
  function movePinch() {
    const s = spread();
    const zoom = Math.max(1, Math.min(3, (pinch.zoom * s.d) / pinch.d));
    const scale = (vp.scale / board.zoom()) * zoom;
    board.zoomTo(zoom, pinch.x - (s.x - vp.W / 2) / scale, pinch.y + (s.y - vp.H / 2) / scale);
    zoomed();
    redraw();
  }

  function onDown(ev) {
    if (ev.pointerType === "touch" && app.mode === "design") {
      if (ev.isPrimary) {
        fingers.clear();
        pinch = null;
      }
      rect = null;
      fingers.set(ev.pointerId, at(ev));
      if (fingers.size === 2) return startPinch();
      if (fingers.size > 2) return;
      before = { spec: clonePlay(app.spec), drawing: app.drawing && { ...app.drawing }, vertex: app.vertex, selectedId: app.selectedId, pitch: app.pitch };
    }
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
    } else if (hit?.path) {
      if (hit.path !== app.selectedId) app.drawing = null;
      app.selectedId = hit.path;
      app.vertex = null;
      select();
    } else if (app.tool !== "select") {
      addPoint(ev, pt);
    } else if (board.zoom() > 1) {
      press(ev, { kind: "pan", fromX: fieldX(vp, vp.W / 2), fromY: fieldY(vp, vp.H / 2) }, pt);
    }
  }

  function onMove(ev) {
    if (fingers.has(ev.pointerId)) {
      fingers.set(ev.pointerId, at(ev));
      if (pinch) {
        if (fingers.size >= 2) movePinch();
        return;
      }
    }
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
    if (g.kind === "pan") {
      board.zoomTo(board.zoom(), g.fromX - (g.x - g.downX) / vp.scale, g.fromY + (g.y - g.downY) / vp.scale);
      return;
    }
    if (g.pitching) {
      if (g.kind === "spot") app.pen = penLine(g);
      else pitching.drag(g);
      return;
    }
    if (g.kind === "player") {
      const p = app.spec.players.find((q) => q.id === g.playerId);
      app.movingId = p.id;
      const spot = nearestSpot(fieldX(vp, g.x) - app.ballX - g.grabX, fieldY(vp, g.y) - app.los - g.grabY, g.taken, { held: p.align });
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
    if (fingers.delete(ev.pointerId) && pinch) {
      if (!fingers.size) pinch = null;
      return;
    }
    const g = app.gesture;
    if (!g || ev.pointerId !== g.pointerId) return;
    step(performance.now());
    app.gesture = null;
    clearTimeout(markTimer);
    app.movingId = null;
    canvas.classList.remove("is-holding");
    if (g.kind === "pan") return;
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
    commit({ note: g.note, undoable: g.undoable });
  }

  function onLeave() {
    if (!app.pen) return;
    app.pen = null;
    redraw();
  }

  // One yard for each press of an arrow key: the picked dot, or else the man.
  function nudge(stepX, stepY) {
    const p = selectedPlayer();
    const v = app.vertex?.playerId === p.id ? app.vertex : null;
    const q = v && pathPoints(p.id, v.kind)?.[v.idx];
    if (q) {
      const [low, high] = v.kind === "motion" ? [-11, -0.8] : [-10, Math.min(60, Math.max(q.dy, Math.min(109.2, vp.yMax) - app.los - 0.5))];
      const spot = { dx: round1(clamp(q.dx + stepX, -25, 25)), dy: stepY ? round1(clamp(q.dy + stepY, Math.min(low, q.dy), Math.max(high, q.dy))) : q.dy };
      if (spot.dx === q.dx && spot.dy === q.dy) return;
      clicked = [];
      const starts = v.kind === "motion" ? routeStarts(app.spec) : null;
      Object.assign(q, spot);
      if (starts) carryRoutes(app.spec, starts);
      else keepAsDrawn(app.spec, p.id);
      app.pen = null;
      preview();
      commit({ merge: `dot:${p.id}:${v.kind}:${v.idx}` });
      return;
    }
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

  canvas.addEventListener("pointerdown", onDown);
  canvas.addEventListener("pointermove", onMove);
  canvas.addEventListener("pointerup", onUp);
  canvas.addEventListener("pointercancel", onUp);
  canvas.addEventListener("lostpointercapture", onUp);
  canvas.addEventListener("pointerleave", onLeave);
  window.addEventListener("scroll", forgetRect, { passive: true, capture: true });
  window.addEventListener("resize", forgetRect);

  return { step, nudge, forgetRect, isDrawing, isLive, hasBegun: () => begun().length > 0, endPath };
}
