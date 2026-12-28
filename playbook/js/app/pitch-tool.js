// The Pitch tool: press the spot where the ball leaves a man, then the man who
// gets it. Dragging from one to the other does the same, and a mark that is
// already there slides along the path it is on.
import { addStep, holdersOf, isOurs, lineOf, meetingOf, nearestOn, passOf, READS, stepsOf } from "../sim/ball-steps.js";
import { troubleWith } from "../sim/option-check.js";
import { markPlace } from "../render/ball-marks.js";
import { fieldX, fieldY, screenX, screenY } from "../render/viewport.js";
import { app } from "./state.js";
import { readFirst } from "./assign.js";
import { carriersOf } from "./ball-panel.js";

const FINGER = 8; // pixels a tap can be off

export function wirePitch({ vp, reach, preview, say }) {
  const screenOf = (pt) => ({ x: screenX(vp, app.ballX + pt.dx), y: screenY(vp, app.los + pt.dy) });
  const fieldOf = (pt) => [fieldX(vp, pt.x) - app.ballX, fieldY(vp, pt.y) - app.los];
  const nameOf = (id) => app.spec.players.find((p) => p.id === id).label;

  // The man under the pointer. Linemen stand shoulder to shoulder and hardly ever
  // get the ball, so next to anyone else a lineman has to be hit squarely.
  function manUnder(pt, among = null) {
    let best = null;
    let least = reach().player;
    for (const p of app.spec.players) {
      if (among && !among.has(p.id)) continue;
      const s = screenOf(p.align);
      const d = Math.hypot(s.x - pt.x, s.y - pt.y);
      const cost = d * (p.pos === "OL" ? 2 : 1);
      if (cost > least) continue;
      least = cost;
      best = { playerId: p.id, d };
    }
    return best;
  }

  // The place on one of these men's paths that is under the pointer.
  function onPath(pt, ids) {
    let best = null;
    const near = reach().dot * 1.2;
    for (const id of ids) {
      const line = lineOf(app.spec, id);
      if (line.length < 2) continue;
      const hit = nearestOn(line, ...fieldOf(pt));
      const d = hit.d * vp.scale;
      if (d <= near && (!best || d < best.d)) best = { id, at: hit.at, d };
    }
    return best;
  }

  const holders = () => {
    const { early, catchers } = holdersOf(app.spec);
    return new Set([...early, ...catchers]);
  };

  // A mark already on the board: where the ball leaves, or where it is caught.
  function markUnder(pt) {
    const { before, after } = stepsOf(app.spec);
    let best = null;
    for (const s of [...before, ...after]) {
      for (const [end, spot] of [["at", markPlace(vp, app.spec, s, app.ballX, app.los)], ["toAt", screenOf(meetingOf(app.spec, s))]]) {
        const d = Math.hypot(spot.x - pt.x, spot.y - pt.y);
        if (d <= reach().dot && (!best || d < best.d)) best = { stepId: s.id, end, d };
      }
    }
    return best;
  }

  // Where the ball could leave from here. A man himself stands for the start of his
  // path, or for the end of his route when he is still to catch it.
  function sourceUnder(pt) {
    const ids = holders();
    const { early } = holdersOf(app.spec);
    let man = manUnder(pt);
    let path = onPath(pt, ids);
    // Two men can stand closer than a finger is wide. The one who has the ball
    // before the throw is meant far more often than one who has yet to catch it.
    if (man && !early.has(man.playerId)) {
      const carrier = manUnder(pt, early);
      if (carrier && carrier.d < man.d + FINGER) man = carrier;
    }
    if (man && path && early.has(man.playerId) && !early.has(path.id)) path = null;
    if (man && ids.has(man.playerId) && (!path || man.d <= path.d || path.at < 0.35)) {
      return { actorId: man.playerId, at: early.has(man.playerId) ? 0 : lineOf(app.spec, man.playerId).length - 1 };
    }
    return path && { actorId: path.id, at: path.at };
  }

  function targetUnder(pt) {
    const { actorId } = app.pitch;
    const man = manUnder(pt);
    if (man && man.playerId !== actorId) return { toId: man.playerId };
    const path = onPath(pt, app.spec.players.map((p) => p.id).filter((id) => id !== actorId));
    return path && { toId: path.id, toAt: path.at };
  }

  function give(target) {
    const { actorId, at } = app.pitch;
    app.pitch = null;
    const { playType } = app.spec;
    const wasFirst = passOf(app.spec)?.reads[0];
    const wasPath = JSON.stringify(app.spec.assignments[target.toId]);
    const made = addStep(app.spec, { actorId, at, ...target });
    if (!made) {
      say("That is as many handoffs and pitches as one play can have.");
      return null;
    }
    const { step, read, same } = made;
    app.selectedId = step.toId;
    app.vertex = null;
    preview();
    if (same) return `${nameOf(actorId)} already gives it to ${nameOf(target.toId)}. Start from a spot on his path to move it, or change it in the Ball list.`;
    const { before, after } = stepsOf(app.spec);
    if (after[0] === step) {
      readFirst(app.spec, actorId);
      const trails = JSON.stringify(app.spec.assignments[target.toId]) !== wasPath;
      const notes = [];
      if (wasFirst !== actorId) notes.push(`${nameOf(actorId)} is now the first man the pass looks for.`);
      if (trails) notes.push(`${nameOf(target.toId)} now runs a path that trails ${nameOf(actorId)}.`);
      return notes.join(" ");
    }
    const trouble = troubleWith(app.spec, step);
    if (trouble?.kind === "late") return trouble.text;
    if (trouble) return `${trouble.text}${isOurs(app.spec, target.toId) ? "" : " His own path was kept."} The Ball list can draw one that works.`;
    if (read) {
      const first = before.find((s) => s.read && s.actorId === actorId);
      return `${nameOf(actorId)} now reads the ${READS[first.read].toLowerCase()} before he gives it to ${nameOf(first.toId)}. Change who he reads in the Ball list.`;
    }
    if (app.spec.playType !== playType) return playType === "pass" ? `This is now a run: ${nameOf(holdersOf(app.spec).last)} ends up with the ball.` : `This is now a pass: ${nameOf(holdersOf(app.spec).last)} throws it.`;
    return "";
  }

  // Returns the gesture a press starts, or null when it hit nothing of use.
  function down(pt) {
    if (app.pitch) {
      const target = targetUnder(pt);
      if (target) {
        const note = give(target);
        return { pitching: true, kind: "given", moved: note !== null, note };
      }
    } else {
      const mark = markUnder(pt);
      const man = manUnder(pt);
      if (mark && !(man && man.d < mark.d && holders().has(man.playerId))) return { pitching: true, kind: "mark", ...mark };
    }
    const source = sourceUnder(pt);
    if (!source) {
      say(app.pitch ? "Press the man who gets it." : `Press a spot on the path of a man who has the ball: ${carriersOf(app.spec)}.`);
      return null;
    }
    app.pitch = source;
    app.vertex = null;
    return { pitching: true, kind: "spot" };
  }

  // A mark follows the pointer along its own path.
  function drag(g) {
    if (g.kind !== "mark") return;
    const { before, after } = stepsOf(app.spec);
    const step = [...before, ...after].find((s) => s.id === g.stepId);
    const line = step && lineOf(app.spec, g.end === "at" ? step.actorId : step.toId);
    if (!line || line.length < 2) return;
    const { at } = nearestOn(line, ...fieldOf(g));
    if (step[g.end] === at) return;
    step[g.end] = at;
    g.moved = true;
    preview();
  }

  // Letting go over another man gives it to him. A mark that was only pressed
  // picks the man who has the ball there.
  function up(g) {
    if (g.kind === "mark" && !g.moved) {
      const { before, after } = stepsOf(app.spec);
      const step = [...before, ...after].find((s) => s.id === g.stepId);
      app.pitch = g.end === "at" ? { actorId: step.actorId, at: step.at } : { actorId: step.toId, at: meetingOf(app.spec, step).at };
      return;
    }
    if (g.kind !== "spot" || !g.live || !app.pitch) return;
    const target = targetUnder(g);
    if (!target) return;
    g.note = give(target);
    g.moved = g.note !== null;
  }

  return { down, drag, up, isOver: (pt) => !!(app.pitch ? targetUnder(pt) : markUnder(pt) || sourceUnder(pt)) };
}
