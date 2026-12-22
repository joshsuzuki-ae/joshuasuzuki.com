// The ball's way through the play, drawn over the paths: a numbered mark where
// each man gives it up and a line to where the next one gets it.
import { holdersOf, lineOf, meetingOf, pointOn, rpoOf, spotOf, stepsOf } from "../sim/ball-steps.js";
import { troubleWith } from "../sim/option-check.js";
import { screenX, screenY } from "./viewport.js";

const GOLD = "#fbbf24";
const BAD = "#f87171";
const INK = "#0b141d";
const FONT = "system-ui, -apple-system, sans-serif";
const TAU = Math.PI * 2;

const markSize = (vp) => (vp.scale < 9 ? 7 : 8.5);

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

export function paintBallMarks(ctx, vp, spec, ballX, los, ui, fade = 1) {
  ctx.globalAlpha = fade;
  const { before, after } = stepsOf(spec);
  const at = (pt) => ({ x: screenX(vp, ballX + pt.dx), y: screenY(vp, los + pt.dy) });
  const small = vp.scale < 9;
  const r = markSize(vp);

  if (ui.pitching) {
    // The paths the ball can leave from.
    const { early, catchers } = holdersOf(spec);
    ctx.strokeStyle = "rgba(251, 191, 36, 0.4)";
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
  if (rpo) {
    const line = lineOf(spec, rpo.toId);
    const p = at(line[line.length - 1]);
    ctx.font = `800 9.5px ${FONT}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const w = ctx.measureText("OR THROW").width + 9;
    ctx.fillStyle = "rgba(9,14,22,0.88)";
    ctx.beginPath();
    ctx.roundRect(p.x - w / 2, p.y - 23, w, 14, 4);
    ctx.fill();
    ctx.fillStyle = GOLD;
    ctx.fillText("OR THROW", p.x, p.y - 15.5);
  }

  [...before, ...after].forEach((step, i) => {
    const meet = meetingOf(spec, step);
    const a = markPlace(vp, spec, step, ballX, los);
    const b = at(meet);
    const color = troubleWith(spec, step, ui) ? BAD : GOLD;
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    if (len > r + 6) {
      const ux = (b.x - a.x) / len;
      const uy = (b.y - a.y) / len;
      ctx.lineWidth = 2.6;
      ctx.strokeStyle = color;
      ctx.setLineDash([3, 5]);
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
    ctx.font = `900 ${small ? 9 : 11}px ${FONT}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(String(i + 1), a.x, a.y + 0.5);
  });

  if (ui.pitch) {
    const p = at(pointOn(lineOf(spec, ui.pitch.actorId), ui.pitch.at));
    ctx.fillStyle = GOLD;
    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(p.x, p.y, r + 2, 0, TAU);
    ctx.fill();
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
}
