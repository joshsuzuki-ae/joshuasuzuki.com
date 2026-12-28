// The moving pictures: players, the ball, and what the defense was doing.
// Each look of a player token is drawn once and copied from there each frame.
import { screenX, screenY } from "./viewport.js";
import { FACE as FONT, readColor } from "./chalk.js";

const TAU = Math.PI * 2;
export const TEAM = "#1f5fbf";
export const TEAM_DARK = "#123a78";
export const RIVAL = "#c2410c";
const DEF_LABEL = { LE: "LE", RE: "RE", LDT: "DT", RDT: "DT", LCB: "CB", RCB: "CB", NB: "NB", FS: "FS", SS: "SS", MIKE: "M", WILL: "W", SAM: "S", DIME: "DB" };
export const defenderLabel = (role) => DEF_LABEL[role] || role;
const DEF_SHAPE = { LE: "line", RE: "line", LDT: "line", RDT: "line", MIKE: "backer", WILL: "backer", SAM: "backer" };

const CELL = 76;
const MOST_LOOKS = 150;

export const tokenRadius = (vp) => Math.max(6.5, Math.min(15, vp.scale * 0.62));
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

  // A tag under or over a man, never wider than the picture it is drawn in.
  function pill(g, text, y, back, color, size = 10.5) {
    fit(g, text, CELL - 10, size);
    const w = Math.min(CELL - 2, g.measureText(text).width + 7);
    g.fillStyle = back;
    g.fillRect(-w / 2, y - 6.5, w, 13);
    g.fillStyle = color;
    g.fillText(text, 0, y + 0.5);
  }

  function fit(g, text, width, size) {
    g.font = `700 ${size}px ${FONT}`;
    const w = g.measureText(text).width;
    if (w > width) g.font = `700 ${Math.max(4.5, (size * width) / w)}px ${FONT}`;
  }

  function shape(g, kind, r, inset, dy = 0) {
    const k = r - inset;
    g.beginPath();
    if (kind === "square") g.rect(-k, -k + dy, k * 2, k * 2);
    else if (kind === "backer") {
      g.moveTo(0, -k * 1.12 + dy);
      g.lineTo(k * 1.12, dy);
      g.lineTo(0, k * 1.12 + dy);
      g.lineTo(-k * 1.12, dy);
      g.closePath();
    } else g.arc(0, dy, k, 0, TAU);
  }

  function body(g, kind, r, fill, stroke, width, facing) {
    g.fillStyle = "rgba(0,0,0,0.42)";
    shape(g, kind, r, 0, 1.8);
    g.fill();
    // The way he faces: a notch on the side he goes.
    if (facing && r >= 6) {
      const n = Math.max(2.4, r * 0.34);
      const edge = kind === "backer" ? r * 1.12 : r;
      g.fillStyle = stroke;
      g.beginPath();
      g.moveTo(0, facing * (edge + n));
      g.lineTo(n, facing * (edge - 1));
      g.lineTo(-n, facing * (edge - 1));
      g.closePath();
      g.fill();
    }
    g.fillStyle = fill;
    g.strokeStyle = stroke;
    g.lineWidth = width;
    shape(g, kind, r, width / 2);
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
        g.strokeStyle = p.reportedEligible ? "#f4f5f6" : "rgba(160, 200, 255, 0.7)";
        g.lineWidth = p.reportedEligible ? 2.2 : 1.3;
        g.beginPath();
        g.arc(0, 0, r + 1.8, 0, TAU);
        g.stroke();
      }
      const fill = square ? TEAM_DARK : p.pos === "QB" ? "#f4f5f6" : TEAM;
      const ink = p.pos === "QB" && !square ? TEAM_DARK : "#ffffff";
      body(g, square ? "square" : "round", edge, fill, p.pos === "QB" ? TEAM : "#f4f5f6", Math.min(1.8, edge * 0.18), square ? 0 : -1);

      const text = square ? lineLetter(p.label) : p.label;
      const inside = square ? edge >= 3.5 && text.length <= 2 : edge >= 6 && text.length <= 2;
      if (inside) {
        g.fillStyle = ink;
        fit(g, text, edge * 1.55, Math.max(5, Math.round(edge * (square ? 1.45 : 1.3))));
        g.fillText(text, 0, 0.5);
      }
      if (p.reportedEligible) pill(g, inside ? "ELIG" : `${p.label} ELIG`, edge + 9, "#f4f5f6", TEAM_DARK);
      else if (!inside && !square) pill(g, p.label, edge + 9, "rgba(7,9,12,0.9)", "#ffffff");

      if (look.read) {
        const b = Math.max(5, Math.min(7, r * 0.62));
        const at = r * 0.72 + b * 0.8;
        g.fillStyle = readColor(look.read);
        g.strokeStyle = "#07090c";
        g.lineWidth = 1.4;
        g.beginPath();
        g.arc(at, -at, b, 0, TAU);
        g.fill();
        g.stroke();
        g.fillStyle = "#07090c";
        g.font = `700 ${Math.round(b * 1.6)}px ${FONT}`;
        g.fillText(String(look.read), at, -at + 0.5);
      }
      if (look.issue) pill(g, look.issue === "error" ? "ILLEGAL" : "COVERED", -edge - 14, look.issue === "error" ? "#ef4444" : "#f59e0b", "#0b141d", 10);
    });
  }

  function defense(role, ghost) {
    return cell(`D${ghost ? 1 : 0}|${role}`, (g) => {
      const r = tokenRadius(vp);
      const kind = DEF_SHAPE[role] === "line" ? "square" : DEF_SHAPE[role] || "round";
      const size = kind === "square" ? r * 0.9 : r;
      body(g, kind, size, ghost ? "rgba(194, 65, 12, 0.45)" : RIVAL, ghost ? "rgba(255, 220, 200, 0.7)" : "#ffe4d4", 1.5, kind === "square" ? 0 : 1);
      const text = defenderLabel(role);
      g.fillStyle = ghost ? "rgba(255,255,255,0.85)" : "#ffffff";
      fit(g, text, r * (kind === "backer" ? 1.3 : 1.55), Math.max(6, Math.round(r * 1.25)));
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

const ZONES = [
  [/^deepMiddle/, "Deep middle"],
  [/^robber/, "Robber"],
  [/^curlFlat/, "Curl-flat"],
  [/^seamFlat/, "Seam-flat"],
  [/^flat/, "Flat"],
  [/^half/, "Deep half"],
  [/^hook/, "Hook"],
  [/^curl/, "Curl"],
  [/^pole/, "Middle pole"],
  [/^thirdM/, "Deep middle"],
  [/^third/, "Deep third"],
  [/^quarter[WS]I|^quarter[LR]I/, "Inside quarter"],
  [/^quarter/, "Deep quarter"],
  [/^palms/, "Palms"],
];

// A zone's name as a coach says it.
export function zoneName(key, kind) {
  const found = ZONES.find(([re]) => re.test(key || ""));
  return found ? found[1] : kind === "deep" ? "Deep zone" : "Short zone";
}

// The zones do not move, so they are painted once when a play ends. On a run the
// defenders leave them for the ball, so there are none to show. Each name sits at
// the top of its zone, clear of the man in it and of the other names.
export function paintZones(ctx, vp, run, los) {
  if (run.isRunPlay) return;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font = `700 ${vp.scale < 9 ? 10 : 12}px ${FONT}`;
  ctx.lineWidth = 1.4;
  const placed = [];
  const labels = [];
  for (const item of run.coverageReveal.defenders || []) {
    const z = item.zone;
    if (item.assignType !== "zone" || !z) continue;
    const deep = isDeep(z);
    const x = screenX(vp, z.lx);
    const y = screenY(vp, los + z.ld);
    const rx = (deep ? 6.2 : 3.9) * vp.scale;
    const ry = (deep ? 4.4 : 2.8) * vp.scale;
    ctx.fillStyle = deep ? "rgba(76, 195, 255, 0.14)" : "rgba(255, 212, 0, 0.13)";
    ctx.strokeStyle = deep ? "rgba(140, 215, 255, 0.75)" : "rgba(255, 224, 102, 0.8)";
    ctx.beginPath();
    ctx.ellipse(x, y, rx, ry, 0, 0, TAU);
    ctx.fill();
    ctx.stroke();
    labels.push({ text: zoneName(item.zoneKey, z.kind).toUpperCase(), x, y: y - ry, deep });
  }
  for (const l of labels) {
    const w = ctx.measureText(l.text).width + 8;
    const h = 14;
    let y = l.y;
    for (let i = 0; i < 4 && placed.some((o) => Math.abs(o.x - l.x) < (o.w + w) / 2 && Math.abs(o.y - y) < h); i++) y -= h + 1;
    placed.push({ x: l.x, y, w });
    ctx.fillStyle = "rgba(7, 9, 12, 0.82)";
    ctx.fillRect(l.x - w / 2, y - h / 2, w, h);
    ctx.fillStyle = l.deep ? "#bfe6ff" : "#ffe680";
    ctx.fillText(l.text, l.x, y + 0.5);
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
  deep: ["rgba(140,215,255,0.4)", 1.4, [4, 4]],
  under: ["rgba(255,224,102,0.4)", 1.4, [4, 4]],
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
  ring(ctx, x, y, r, "#ffd400", 2.6);
  ctx.font = `700 11px ${FONT}`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = "#ffd400";
  ctx.fillRect(x - 15, y - r - 14, 30, 13);
  ctx.fillStyle = "#07090c";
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
  ctx.rect(x - 42, y - 12, 84, 24);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = "#111827";
  ctx.font = `700 14px ${FONT}`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(`FLAG -${penalty.yards} YD`, x, y + 0.5);
}

// Where the men ran in the last moments, and where the ball was caught.
export function drawTrails(ctx, vp, tape, upTo, scene, offense, skip) {
  const from = Math.max(0, upTo - TRAIL_FRAMES);
  if (upTo - from < 1) return;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.lineWidth = Math.max(1.5, Math.min(3, vp.scale * 0.16));
  for (const side of ["defense", "offense"]) {
    const base = side === "offense" ? 0 : offense;
    ctx.strokeStyle = side === "offense" ? "rgba(160, 205, 255, 0.55)" : "rgba(255, 170, 120, 0.38)";
    ctx.beginPath();
    const men = tape[upTo][side];
    for (let k = 0; k < men.length; k++) {
      if (side === "offense" && skip[k]) continue;
      const first = tape[from][side][k];
      ctx.moveTo(screenX(vp, first.x), screenY(vp, first.y));
      for (let i = from + TRAIL_STEP; i < upTo; i += TRAIL_STEP) {
        const m = tape[i][side][k];
        ctx.lineTo(screenX(vp, m.x), screenY(vp, m.y));
      }
      ctx.lineTo(screenX(vp, scene.x[base + k]), screenY(vp, scene.y[base + k]));
    }
    ctx.stroke();
  }
}

const TRAIL_FRAMES = 36;
const TRAIL_STEP = 3;

// The spot the ball was caught at, and where the play ended.
export function drawSpots(ctx, vp, spots, upTo) {
  const r = Math.max(4, tokenRadius(vp) * 0.5);
  for (const s of spots) {
    if (s.at > upTo) continue;
    const x = screenX(vp, s.x);
    const y = screenY(vp, s.y);
    ctx.strokeStyle = s.end ? "#ffffff" : "#ffd400";
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    if (s.end) {
      const o = tokenRadius(vp) + 7;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        ctx.moveTo(x + dx * o, y + dy * o);
        ctx.lineTo(x + dx * (o + r), y + dy * (o + r));
      }
    } else ctx.arc(x, y, r * 1.3, 0, TAU);
    ctx.stroke();
  }
}

export function spotsOf(run) {
  const { tape } = run;
  const out = [];
  for (let i = 1; i < tape.length; i++) {
    if (tape[i - 1].ball.state === "air" && tape[i].ball.state === "carried") out.push({ at: i, x: tape[i].ball.x, y: tape[i].ball.y, end: false });
  }
  const last = tape[tape.length - 1];
  if (last) out.push({ at: tape.length - 1, x: last.ball.x, y: last.ball.y, end: true });
  return out;
}
