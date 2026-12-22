// The moving pictures: players, the ball, and what the defense was doing.
// Each look of a player token is drawn once and copied from there each frame.
import { screenX, screenY } from "./viewport.js";
import { readColor } from "./chalk.js";

const TAU = Math.PI * 2;
const FONT = "system-ui, -apple-system, sans-serif";
const DEF_LABEL = { LE: "E", RE: "E", LDT: "T", RDT: "T", LCB: "CB", RCB: "CB", NB: "NB", FS: "FS", SS: "SS", MIKE: "M", WILL: "W", SAM: "S", DIME: "DB" };
export const defenderLabel = (role) => DEF_LABEL[role] || role;

const CELL = 76;
const MOST_LOOKS = 150;

export const tokenRadius = (vp) => Math.max(6.5, Math.min(14, vp.scale * 0.56));
export const lineSize = (vp) => Math.max(6, Math.min(24, vp.scale * 0.92));

// Linemen carry the letter a playbook gives them: T G C G T.
const lineLetter = (label) => (/^[LR][TG]$/.test(label) ? label[1] : label);

export function createTokens() {
  const looks = new Map();
  let vp = null;
  let dpr = 1;

  function reset(nextVp, nextDpr) {
    vp = nextVp;
    dpr = nextDpr;
    looks.clear();
  }

  function cell(key, paint) {
    let canvas = looks.get(key);
    if (canvas) return canvas;
    // Labels are free text, so the looks could grow without end.
    if (looks.size >= MOST_LOOKS) looks.clear();
    canvas = document.createElement("canvas");
    canvas.width = canvas.height = Math.round(CELL * dpr);
    const g = canvas.getContext("2d");
    g.setTransform(dpr, 0, 0, dpr, (CELL / 2) * dpr, (CELL / 2) * dpr);
    g.textAlign = "center";
    g.textBaseline = "middle";
    paint(g);
    looks.set(key, canvas);
    return canvas;
  }

  function pill(g, text, y, back, color, size = 9) {
    g.font = `800 ${size}px ${FONT}`;
    const w = g.measureText(text).width + 7;
    g.fillStyle = back;
    g.beginPath();
    g.roundRect(-w / 2, y - 6.5, w, 13, 4);
    g.fill();
    g.fillStyle = color;
    g.fillText(text, 0, y + 0.5);
  }

  function fit(g, text, width, size) {
    g.font = `800 ${size}px ${FONT}`;
    const w = g.measureText(text).width;
    if (w > width) g.font = `800 ${Math.max(5, (size * width) / w)}px ${FONT}`;
  }

  function body(g, square, r, half, fill, stroke, width) {
    g.fillStyle = "rgba(0,0,0,0.4)";
    g.beginPath();
    if (square) g.roundRect(-half, -half + 1.8, half * 2, half * 2, half * 0.4);
    else g.arc(0, 2, r, 0, TAU);
    g.fill();
    g.fillStyle = fill;
    g.strokeStyle = stroke;
    g.lineWidth = width;
    const inset = width / 2;
    g.beginPath();
    if (square) g.roundRect(-half + inset, -half + inset, half * 2 - width, half * 2 - width, half * 0.36);
    else g.arc(0, 0, r - inset, 0, TAU);
    g.fill();
    g.stroke();
  }

  // look: { eligible, reported, issue: "" | "error" | "warn", read, design }
  function offense(p, look) {
    const square = p.pos === "OL" && !p.reportedEligible;
    const key = `O${square ? 1 : 0}|${p.pos}|${p.label}|${look.eligible ? 1 : 0}${p.reportedEligible ? 1 : 0}${look.design ? 1 : 0}|${look.issue}|${look.read}`;
    return cell(key, (g) => {
      const r = tokenRadius(vp);
      const half = lineSize(vp) / 2;
      const edge = square ? half : r;
      if (look.issue) {
        const color = look.issue === "error" ? "#ef4444" : "#f59e0b";
        g.fillStyle = look.issue === "error" ? "rgba(239, 68, 68, 0.26)" : "rgba(245, 158, 11, 0.24)";
        g.beginPath();
        g.arc(0, 0, edge + 8, 0, TAU);
        g.fill();
        g.strokeStyle = color;
        g.lineWidth = 2.2;
        if (look.issue === "warn") g.setLineDash([4, 3]);
        g.beginPath();
        g.arc(0, 0, edge + 5.5, 0, TAU);
        g.stroke();
        g.setLineDash([]);
      } else if (look.design && look.eligible) {
        g.strokeStyle = p.reportedEligible ? "#4ade80" : "rgba(56, 189, 248, 0.6)";
        g.lineWidth = p.reportedEligible ? 2.2 : 1.4;
        g.beginPath();
        g.arc(0, 0, r + 1.8, 0, TAU);
        g.stroke();
      }
      const fill = p.pos === "OL" ? (p.reportedEligible ? "#15803d" : "#1e3a5f") : p.pos === "QB" ? "#0369a1" : "#0f172a";
      body(g, square, r, half, fill, "#f8fafc", Math.min(2, edge * 0.2));

      const text = square ? lineLetter(p.label) : p.label;
      const inside = edge >= 6 && text.length <= 2;
      if (inside) {
        g.fillStyle = "#ffffff";
        fit(g, text, edge * 1.5, Math.round(edge * (square ? 1.25 : 1.12)));
        g.fillText(text, 0, 0.5);
      }
      if (p.reportedEligible) pill(g, inside ? "ELIG" : `${p.label} ELIG`, edge + 9, "#15803d", "#ffffff");
      else if (!inside && !square) pill(g, p.label, edge + 9, "rgba(9,14,22,0.84)", "#ffffff");

      if (look.read) {
        const b = Math.min(7, r * 0.72);
        g.fillStyle = readColor(look.read);
        g.strokeStyle = "#0b141d";
        g.lineWidth = 1.4;
        g.beginPath();
        g.arc(r * 0.95, -r * 0.95, b, 0, TAU);
        g.fill();
        g.stroke();
        g.fillStyle = "#0b141d";
        g.font = `900 ${Math.round(b * 1.35)}px ${FONT}`;
        g.fillText(String(look.read), r * 0.95, -r * 0.95 + 0.5);
      }
      if (look.issue) pill(g, look.issue === "error" ? "ILLEGAL" : "COVERED", -edge - 14, look.issue === "error" ? "#ef4444" : "#f59e0b", "#0b141d", 8.5);
    });
  }

  function defense(role, ghost) {
    return cell(`D${ghost ? 1 : 0}|${role}`, (g) => {
      const r = tokenRadius(vp);
      body(g, false, r, 0, ghost ? "rgba(185, 28, 28, 0.42)" : "#991b1b", ghost ? "rgba(254, 202, 202, 0.65)" : "#fecaca", 1.6);
      const text = defenderLabel(role);
      g.fillStyle = ghost ? "rgba(255,255,255,0.8)" : "#ffffff";
      fit(g, text, r * 1.5, Math.round(r * 1.05));
      g.fillText(text, 0, 0.5);
    });
  }

  const draw = (target, canvas, x, y) => target.drawImage(canvas, x - CELL / 2, y - CELL / 2, CELL, CELL);

  return { reset, offense, defense, draw };
}

export function ring(ctx, x, y, r, color, width) {
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, TAU);
  ctx.stroke();
}

const isDeep = (z) => z.kind === "deep";
const zoneLabel = (k) =>
  (k || "zone")
    .replace(/([A-Z])/g, " $1")
    .replace(/\b[LR]\b/g, "")
    .trim()
    .toUpperCase();

// The zones do not move, so they are painted once when a play ends. On a run the
// defenders leave them for the ball, so there are none to show.
export function paintZones(ctx, vp, run, los) {
  if (run.isRunPlay) return;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font = `700 9.5px ${FONT}`;
  ctx.lineWidth = 1.6;
  for (const item of run.coverageReveal.defenders || []) {
    const z = item.zone;
    if (item.assignType !== "zone" || !z) continue;
    const deep = isDeep(z);
    const x = screenX(vp, z.lx);
    const y = screenY(vp, los + z.ld);
    ctx.fillStyle = deep ? "rgba(59, 130, 246, 0.16)" : "rgba(245, 158, 11, 0.17)";
    ctx.strokeStyle = deep ? "rgba(96, 165, 250, 0.78)" : "rgba(251, 191, 36, 0.82)";
    ctx.beginPath();
    ctx.ellipse(x, y, (deep ? 6.2 : 3.9) * vp.scale, (deep ? 4.4 : 2.8) * vp.scale, 0, 0, TAU);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = deep ? "#bfdbfe" : "#fde68a";
    ctx.fillText(zoneLabel(item.zoneKey), x, y);
  }
}

// Lines from each defender to the zone or the man he had. `links` pairs every
// defender's place in the scene with that zone or man.
export function linkReveal(state) {
  const offense = new Map(state.offense.map((p, i) => [p.id, i]));
  const defense = new Map(state.defense.map((d, i) => [d.id, state.offense.length + i]));
  const links = [];
  for (const item of state.coverageReveal.defenders || []) {
    const from = defense.get(item.id);
    if (from === undefined) continue;
    if (item.assignType === "zone" && item.zone) {
      if (!state.isRunPlay) links.push({ kind: isDeep(item.zone) ? "deep" : "under", from, x: item.zone.lx, d: item.zone.ld });
    } else if (item.assignType === "man" && !state.isRunPlay && offense.has(item.manTargetId)) links.push({ kind: "man", from, to: offense.get(item.manTargetId) });
    else if (item.assignType === "rush" || item.assignType === "blitz") links.push({ kind: item.assignType, from });
  }
  return links;
}

const LINK_STYLE = {
  deep: ["rgba(96,165,250,0.4)", 1.6, [4, 4]],
  under: ["rgba(251,191,36,0.4)", 1.6, [4, 4]],
  man: ["rgba(248, 113, 113, 0.82)", 2, [6, 4]],
};
const NO_DASH = [];

export function drawLinks(ctx, vp, links, scene, los) {
  for (const kind of ["deep", "under", "man"]) {
    const [color, width, dash] = LINK_STYLE[kind];
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.setLineDash(dash);
    ctx.beginPath();
    for (const l of links) {
      if (l.kind !== kind) continue;
      ctx.moveTo(screenX(vp, scene.x[l.from]), screenY(vp, scene.y[l.from]));
      if (kind === "man") ctx.lineTo(screenX(vp, scene.x[l.to]), screenY(vp, scene.y[l.to]));
      else ctx.lineTo(screenX(vp, l.x), screenY(vp, los + l.d));
    }
    ctx.stroke();
  }
  ctx.setLineDash(NO_DASH);
  const r = tokenRadius(vp) + 4.5;
  for (const l of links) {
    if (l.kind === "blitz") ring(ctx, screenX(vp, scene.x[l.from]), screenY(vp, scene.y[l.from]), r, "#fb7185", 2.4);
    else if (l.kind === "rush") ring(ctx, screenX(vp, scene.x[l.from]), screenY(vp, scene.y[l.from]), r, "rgba(248, 113, 113, 0.5)", 1.5);
  }
}

export function drawEyes(ctx, vp, x, y, angle) {
  const len = 14;
  const spread = 0.16;
  ctx.fillStyle = "rgba(255, 255, 255, 0.1)";
  ctx.beginPath();
  ctx.moveTo(screenX(vp, x), screenY(vp, y));
  ctx.lineTo(screenX(vp, x + Math.cos(angle - spread) * len), screenY(vp, y + Math.sin(angle - spread) * len));
  ctx.lineTo(screenX(vp, x + Math.cos(angle + spread) * len), screenY(vp, y + Math.sin(angle + spread) * len));
  ctx.closePath();
  ctx.fill();
}

export function drawReadMan(ctx, vp, x, y) {
  const r = tokenRadius(vp) + 4;
  ring(ctx, x, y, r, "#fbbf24", 2.6);
  ctx.font = `800 9px ${FONT}`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = "#fbbf24";
  ctx.beginPath();
  ctx.roundRect(x - 16, y - r - 14, 32, 13, 4);
  ctx.fill();
  ctx.fillStyle = "#0b141d";
  ctx.fillText("READ", x, y - r - 7);
}

const FLIGHT_DASH = [4, 4];

export function drawBall(ctx, vp, scene) {
  const ball = scene.ball;
  const x = screenX(vp, scene.ballX);
  const y = screenY(vp, scene.ballY);
  const size = Math.max(0.62, Math.min(1, vp.scale / 15));
  const lift = Math.max(0, scene.ballZ - 0.5);
  const grow = (1 + Math.min(0.85, lift * 0.14)) * size;
  let angle = -0.4;

  if (ball.state === "loose") ring(ctx, x, y, 13 * size, "#f87171", 2.6);
  if ((ball.state === "air" || ball.state === "pitch") && ball.from && ball.target) {
    const ax = screenX(vp, ball.from.x);
    const ay = screenY(vp, ball.from.y);
    const bx = screenX(vp, ball.target.x);
    const by = screenY(vp, ball.target.y);
    angle = Math.atan2(by - ay, bx - ax);
    ctx.strokeStyle = "rgba(255, 255, 255, 0.35)";
    ctx.lineWidth = 2;
    ctx.setLineDash(FLIGHT_DASH);
    ctx.beginPath();
    ctx.moveTo(ax, ay);
    ctx.lineTo(bx, by);
    ctx.stroke();
    ctx.setLineDash(NO_DASH);
    ring(ctx, bx, by, 10 * size, "rgba(250, 204, 21, 0.72)", 1.8);
  }

  ctx.fillStyle = "rgba(0,0,0,0.45)";
  ctx.beginPath();
  ctx.ellipse(x + lift * 2.4, y + lift * 2.4 + 2, 6 * size, 3.6 * size, 0, 0, TAU);
  ctx.fill();

  ctx.save();
  ctx.translate(x, y - lift * 2.2);
  ctx.rotate(angle);
  ctx.fillStyle = "#854d0e";
  ctx.strokeStyle = "#ffffff";
  ctx.lineWidth = 1.5 * size;
  ctx.beginPath();
  ctx.ellipse(0, 0, 7.5 * grow, 4.4 * grow, 0, 0, TAU);
  ctx.fill();
  ctx.stroke();
  ctx.lineWidth = 1.2 * size;
  ctx.beginPath();
  ctx.moveTo(-3 * grow, 0);
  ctx.lineTo(3 * grow, 0);
  ctx.stroke();
  ctx.restore();
}

export function drawFlag(ctx, vp, ballX, los, penalty) {
  const x = screenX(vp, ballX);
  const y = screenY(vp, los) - 30;
  ctx.fillStyle = "#facc15";
  ctx.strokeStyle = "#111827";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.roundRect(x - 42, y - 12, 84, 24, 6);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = "#111827";
  ctx.font = `900 11.5px ${FONT}`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(`FLAG -${penalty.yards} YD`, x, y + 0.5);
}
