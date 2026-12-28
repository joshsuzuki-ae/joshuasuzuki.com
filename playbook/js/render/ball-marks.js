// The ball's way through the play, drawn over the paths: a numbered mark where
// each man gives it up and a line to where the next one gets it.
import { describeBall, holdersOf, isStep, lineOf, meetingOf, pointOn, rpoOf, spotOf, stepsOf } from "../sim/ball-steps.js";
import { troubleWith } from "../sim/option-check.js";
import { screenX, screenY } from "./viewport.js";
import { BALL_COLOR, createLayout, drawTag, take } from "./chalk.js";
import { FONT, INK } from "./field.js";

const GOLD = BALL_COLOR;
const BAD = "#ff5a4f";
const LINK_DASH = [3, 5];
const TAU = Math.PI * 2;

const markSize = (vp) => (vp.scale < 9 ? 7.5 : 9);

// Reads are made on runs only. One left on a pass play stays saved for when it
// is a run again, and is kept out of what the page says meanwhile.
function asPlayed(spec) {
  const nodes = spec.ballGraph?.nodes || [];
  if (spec.playType === "run" || !nodes.some((n) => isStep(n) && n.read)) return spec;
  return { ...spec, ballGraph: { ...spec.ballGraph, nodes: nodes.map((n) => (isStep(n) && n.read ? { ...n, read: undefined } : n)) } };
}

export const ballWords = (spec) => describeBall(asPlayed(spec));

export function troubleOn(spec, step, options) {
  const played = asPlayed(spec);
  if (played === spec) return troubleWith(spec, step, options);
  const trouble = troubleWith(played, played.ballGraph.nodes.find((n) => n.id === step.id) || step, options);
  return trouble?.kind === "never" ? { ...trouble, text: trouble.text.replace(/ Pick who he reads.*$/, " Remove it, or make this a run to read a defender.") } : trouble;
}

// Where a step's number is drawn. One that would land on a man is set just below
// him, so both can be seen and pressed.
export function markPlace(vp, spec, step, ballX, los) {
  const spot = spotOf(spec, step);
  const x = screenX(vp, ballX + spot.dx);
  let y = screenY(vp, los + spot.dy);
  const room = (vp.scale < 9 ? 8 : 10) + markSize(vp);
  for (const p of spec.players) {
    const py = screenY(vp, los + p.align.dy);
    if (Math.hypot(screenX(vp, ballX + p.align.dx) - x, py - y) < room - 2) y = py + room;
  }
  return { x, y };
}

export function paintBallMarks(ctx, vp, spec, ballX, los, ui, fade = 1, layout = createLayout(vp)) {
  ctx.globalAlpha = fade;
  const { before, after } = stepsOf(spec);
  const at = (pt) => ({ x: screenX(vp, ballX + pt.dx), y: screenY(vp, los + pt.dy) });
  const small = vp.scale < 9;
  const r = markSize(vp);

  if (ui.pitching) {
    // The paths the ball can leave from.
    const { early, catchers } = holdersOf(spec);
    ctx.strokeStyle = "rgba(255, 212, 0, 0.35)";
    ctx.lineWidth = small ? 9 : 12;
    for (const id of new Set([...early, ...catchers])) {
      const line = lineOf(spec, id).map(at);
      ctx.beginPath();
      line.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
      if (line.length === 1) ctx.arc(line[0].x, line[0].y, r + 7, 0, TAU);
      ctx.stroke();
    }
  }

  const rpo = rpoOf(spec);
  if (rpo && fade === 1) {
    const line = lineOf(spec, rpo.toId);
    const p = at(line[line.length - 1]);
    drawTag(ctx, layout, "OR THROW", p.x, p.y, { color: INK, back: GOLD, side: "above" });
  }

  [...before, ...after].forEach((step, i) => {
    const meet = meetingOf(spec, step);
    const a = markPlace(vp, spec, step, ballX, los);
    const b = at(meet);
    const color = troubleOn(spec, step, ui) ? BAD : GOLD;
    take(layout, a.x, a.y, r * 2);
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    if (len > r + 6) {
      const ux = (b.x - a.x) / len;
      const uy = (b.y - a.y) / len;
      ctx.lineWidth = 2.6;
      ctx.strokeStyle = color;
      ctx.setLineDash(LINK_DASH);
      ctx.beginPath();
      ctx.moveTo(a.x + ux * r, a.y + uy * r);
      ctx.lineTo(b.x - ux * 6, b.y - uy * 6);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.moveTo(b.x, b.y);
      ctx.lineTo(b.x - ux * 9 - uy * 5, b.y - uy * 9 + ux * 5);
      ctx.lineTo(b.x - ux * 9 + uy * 5, b.y - uy * 9 - ux * 5);
      ctx.closePath();
      ctx.fill();
    }
    ctx.fillStyle = color;
    ctx.strokeStyle = INK;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(a.x, a.y, r, 0, TAU);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = INK;
    ctx.font = `800 ${small ? 12 : 14}px ${FONT}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(String(i + 1), a.x, a.y + 0.5);
  });

  if (ui.pitch) {
    const p = at(pointOn(lineOf(spec, ui.pitch.actorId), ui.pitch.at));
    ctx.fillStyle = "#ffd400";
    ctx.strokeStyle = INK;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(p.x, p.y, r + 2, 0, TAU);
    ctx.fill();
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
}
