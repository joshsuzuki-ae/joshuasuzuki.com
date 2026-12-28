// The moving pictures: players, the ball, and what the defense was doing.
// Each look of a player token is drawn once and copied from there each frame.
import { screenX, screenY } from "./viewport.js";
import { readColor } from "./chalk.js";
import { ACCENT, FONT, INK, LAB_TEAMS, PAPER } from "./field.js";

const TAU = Math.PI * 2;
const DEF_LABEL = { LE: "E", RE: "E", LDT: "T", RDT: "T", LCB: "CB", RCB: "CB", NB: "NB", FS: "FS", SS: "SS", MIKE: "M", WILL: "W", SAM: "S", DIME: "DB" };
export const defenderLabel = (role) => DEF_LABEL[role] || role;

const CELL = 84;
const MOST_LOOKS = 150;
export const BAD = "#ff5a4f";
export const WARN = "#ffcf3d";
export const GOOD = "#34d27b";

export const tokenRadius = (vp) => Math.max(6.5, Math.min(18, vp.scale * 0.62));
export const lineSize = (vp) => Math.max(6, Math.min(28, vp.scale * 0.94));

// Linemen carry the letter a playbook gives them: T G C G T.
const lineLetter = (label) => (/^[LR][TG]$/.test(label) ? label[1] : label);
const fitsInside = (vp, text) => text.length <= (vp.scale < 9 ? 2 : 3);

// The words that go beside a token because they don't fit in it.
export function tokenTag(vp, p) {
  const inside = fitsInside(vp, p.label);
  if (p.reportedEligible) return { text: inside ? "ELIGIBLE" : `${p.label} ELIGIBLE`, color: INK, back: GOOD };
  return !inside && p.pos !== "OL" ? { text: p.label, color: PAPER } : null;
}

export function createTokens() {
  const looks = new Map();
  let vp = null;
  let dpr = 1;
  let teams = LAB_TEAMS;

  let scale = 0;

  function reset(nextVp, nextDpr, nextTeams = teams, fresh = false) {
    if (fresh || scale !== nextVp.scale || dpr !== nextDpr || teams !== nextTeams) looks.clear();
    scale = nextVp.scale;
    vp = nextVp;
    dpr = nextDpr;
    teams = nextTeams;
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

  function fit(g, text, width, size) {
    g.font = `800 ${size}px ${FONT}`;
    const w = g.measureText(text).width;
    if (w > width) g.font = `800 ${Math.max(5, (size * width) / w)}px ${FONT}`;
  }

  function shape(g, square, r, dx = 0, dy = 0) {
    g.beginPath();
    if (square) g.roundRect(dx - r, dy - r, r * 2, r * 2, Math.min(2.5, r * 0.3));
    else g.arc(dx, dy, r, 0, TAU);
  }

  // A token with a contact shadow away from the sun and a little light on top.
  function body(g, square, r, fill, stroke, width) {
    g.fillStyle = "rgba(0,0,0,0.38)";
    shape(g, square, r + 0.6, 1.2, 2.2);
    g.fill();
    g.fillStyle = INK;
    shape(g, square, r + 0.8);
    g.fill();
    g.fillStyle = fill;
    g.strokeStyle = stroke;
    g.lineWidth = width;
    shape(g, square, r - width / 2);
    g.fill();
    g.stroke();
    if (r >= 8) {
      g.fillStyle = "rgba(255,255,255,0.12)";
      g.beginPath();
      g.ellipse(-r * 0.18, -r * 0.42, r * 0.55, r * 0.26, -0.2, 0, TAU);
      g.fill();
    }
  }

  // look: { eligible, issue: "" | "error" | "warn", read, design }
  function offense(p, look) {
    const square = p.pos === "OL" && !p.reportedEligible;
    const key = `O${square ? 1 : 0}|${p.pos}|${p.label}|${look.eligible ? 1 : 0}${p.reportedEligible ? 1 : 0}${look.design ? 1 : 0}|${look.issue}|${look.read}`;
    return cell(key, (g) => {
      const r = tokenRadius(vp);
      const edge = square ? lineSize(vp) / 2 : r;
      if (look.issue) {
        g.strokeStyle = look.issue === "error" ? BAD : WARN;
        g.lineWidth = 2.6;
        if (look.issue === "warn") g.setLineDash([4, 3]);
        g.beginPath();
        g.arc(0, 0, edge + 5, 0, TAU);
        g.stroke();
        g.setLineDash([]);
      } else if (look.design && look.eligible) {
        g.strokeStyle = p.reportedEligible ? GOOD : "rgba(244, 245, 246, 0.45)";
        g.lineWidth = p.reportedEligible ? 2.4 : 1.2;
        g.beginPath();
        g.arc(0, 0, r + 2.4, 0, TAU);
        g.stroke();
      }
      // The quarterback wears the light jersey so he is found at once.
      const qb = p.pos === "QB";
      const fill = qb ? PAPER : p.reportedEligible ? "#17703f" : teams.offense;
      const ink = qb ? INK : p.reportedEligible ? "#ffffff" : teams.offenseInk;
      body(g, square, edge, fill, qb ? teams.offense : teams.offenseTrim, Math.min(2, edge * 0.2));

      const text = square ? lineLetter(p.label) : p.label;
      if (edge >= 6 && (square ? text.length <= 2 : fitsInside(vp, text))) {
        g.fillStyle = ink;
        fit(g, text, edge * 1.55, Math.round(edge * 1.3));
        g.fillText(text, 0, 0.5);
      }

      if (look.read) {
        const b = Math.min(7.5, r * 0.72);
        const bx = r * 0.95;
        g.fillStyle = readColor(look.read);
        g.strokeStyle = INK;
        g.lineWidth = 1.5;
        g.beginPath();
        g.arc(bx, -bx, b, 0, TAU);
        g.fill();
        g.stroke();
        g.fillStyle = INK;
        g.font = `800 ${Math.round(b * 1.7)}px ${FONT}`;
        g.fillText(String(look.read), bx, -bx + 0.5);
      }
    });
  }

  function defense(role, ghost) {
    return cell(`D${ghost ? 1 : 0}|${role}`, (g) => {
      const r = tokenRadius(vp);
      if (ghost) g.globalAlpha = 0.72;
      body(g, false, r, teams.defense, teams.defenseTrim, 1.6);
      g.globalAlpha = 1;
      const text = defenderLabel(role);
      g.fillStyle = teams.defenseInk;
      fit(g, text, r * 1.55, Math.round(r * 1.2));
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

const READ_DASH = [5, 4];
// The man the passer is looking at: a broken ring, unlike the carrier's solid one.
export function drawActiveRead(ctx, x, y, r) {
  ctx.setLineDash(READ_DASH);
  ring(ctx, x, y, r, "#ffffff", 2);
  ctx.setLineDash(NO_DASH);
}

const isDeep = (z) => z.kind === "deep";
const ZONES = [
  ["curlFlat", "Curl-flat"], ["seamFlat", "Seam-flat"], ["deepMiddle", "Deep middle"], ["quarter", "Deep quarter"],
  ["third", "Deep third"], ["half", "Deep half"], ["palms", "Deep quarter"], ["pole", "Middle hole"], ["robber", "Robber"],
  ["flat", "Flat"], ["curl", "Curl"], ["hook", "Hook"], ["seam", "Seam"], ["hole", "Hole"],
];
// The plain name of a zone, whatever the coverage calls it inside.
export function zoneName(key, deep = false) {
  return ZONES.find(([start]) => (key || "").startsWith(start))?.[1] || (deep ? "Deep zone" : "Short zone");
}

const ZONE_LOOK = {
  deep: ["rgba(70, 150, 255, 0.2)", "rgba(130, 190, 255, 0.85)", "#cfe4ff"],
  under: ["rgba(255, 190, 60, 0.18)", "rgba(255, 207, 61, 0.85)", "#ffe7a3"],
};

// The zones do not move, so they are painted once when a play ends. On a run the
// defenders leave them for the ball, so there are none to show.
export function paintZones(ctx, vp, run, los) {
  if (run.isRunPlay) return;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font = `700 ${vp.scale < 9 ? 11 : 13}px ${FONT}`;
  ctx.lineJoin = "round";
  const names = [];
  for (const item of run.coverageReveal.defenders || []) {
    const z = item.zone;
    if (item.assignType !== "zone" || !z) continue;
    const deep = isDeep(z);
    const x = screenX(vp, z.lx);
    const y = screenY(vp, los + z.ld);
    const [fill, edge, ink] = ZONE_LOOK[deep ? "deep" : "under"];
    ctx.fillStyle = fill;
    ctx.strokeStyle = edge;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.ellipse(x, y, (deep ? 6.2 : 3.9) * vp.scale, (deep ? 4.4 : 2.8) * vp.scale, 0, 0, TAU);
    ctx.fill();
    ctx.stroke();
    names.push([zoneName(item.zoneKey, deep).toUpperCase(), x, y, ink]);
  }
  ctx.strokeStyle = "rgba(11,13,17,0.75)";
  ctx.lineWidth = 3;
  for (const [text, x, y, ink] of names) {
    ctx.strokeText(text, x, y);
    ctx.fillStyle = ink;
    ctx.fillText(text, x, y);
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
    else if (item.assignType === "blitz" || (item.assignType === "rush" && !state.isRunPlay && item.pos && item.pos !== "DL" && item.pos !== "EDGE")) links.push({ kind: "blitz", from });
    else if (item.assignType === "rush" && !state.isRunPlay) links.push({ kind: "rush", from });
  }
  return links;
}

const LINK_KINDS = ["deep", "under", "man"];
const LINK_STYLE = {
  deep: ["rgba(130,190,255,0.5)", 1.5, [4, 4]],
  under: ["rgba(255,207,61,0.5)", 1.5, [4, 4]],
  man: ["rgba(255, 110, 100, 0.9)", 2, [6, 4]],
};
const NO_DASH = [];
const STRAYED = 14; // yards from his zone after which a defender has plainly left it

// Whether the coverage is over for this frame: the ball is caught or carried.
export function coverageOver(run, scene) {
  if (scene.phase === "yac") return true;
  if (scene.phase !== "dead") return !!run.carry && scene.ball?.state === "carried" && !run.way;
  const kind = run.result?.kind;
  return kind === "complete" || kind === "run" || kind === "fumble" || kind === "scramble";
}

export function drawLinks(ctx, vp, links, scene, los, over = false) {
  if (over) return;
  for (const kind of LINK_KINDS) {
    const [color, width, dash] = LINK_STYLE[kind];
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.setLineDash(dash);
    ctx.beginPath();
    for (const l of links) {
      if (l.kind !== kind) continue;
      const x = scene.x[l.from];
      const y = scene.y[l.from];
      const tx = kind === "man" ? scene.x[l.to] : l.x;
      const ty = kind === "man" ? scene.y[l.to] : los + l.d;
      if (kind !== "man" && Math.hypot(tx - x, ty - y) > STRAYED) continue;
      ctx.moveTo(screenX(vp, x), screenY(vp, y));
      ctx.lineTo(screenX(vp, tx), screenY(vp, ty));
    }
    ctx.stroke();
  }
  ctx.setLineDash(NO_DASH);
  const r = tokenRadius(vp) + 4;
  for (const l of links) {
    if (l.kind === "blitz") ring(ctx, screenX(vp, scene.x[l.from]), screenY(vp, scene.y[l.from]), r, BAD, 2.6);
    else if (l.kind === "rush") ring(ctx, screenX(vp, scene.x[l.from]), screenY(vp, scene.y[l.from]), r, "rgba(255, 140, 130, 0.55)", 1.5);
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

function slab(ctx, text, x, y, w, h, back, ink, size) {
  ctx.font = `800 ${size}px ${FONT}`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = back;
  ctx.fillRect(x - w / 2, y - h / 2, w, h);
  ctx.fillStyle = ink;
  ctx.fillText(text, x, y + 0.5);
}

export function drawReadMan(ctx, vp, x, y) {
  const r = tokenRadius(vp) + 4;
  ring(ctx, x, y, r, ACCENT, 2.6);
  slab(ctx, "READ", x, y - r - 9, 34, 15, ACCENT, INK, 12);
}

const FLIGHT_DASH = [4, 4];

export function drawBall(ctx, vp, scene) {
  const ball = scene.ball;
  let x = screenX(vp, scene.ballX);
  let y = screenY(vp, scene.ballY);
  const size = Math.max(0.62, Math.min(1.1, vp.scale / 15));
  const held = ball.state === "held" || ball.state === "carried" || (ball.state === "dead" && scene.carrier);
  const lift = held ? 0 : Math.max(0, scene.ballZ - 0.5);
  const grow = (held ? 0.85 : 1 + Math.min(0.85, lift * 0.14)) * size;
  let angle = -0.5;
  // Tucked under the arm, so the carrier's name can still be read.
  if (held) {
    const r = tokenRadius(vp);
    x += r * 0.85;
    y += r * 0.75;
  }

  if (ball.state === "loose") ring(ctx, x, y, 13 * size, BAD, 2.6);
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
    ring(ctx, bx, by, 10 * size, "rgba(255, 212, 0, 0.8)", 1.8);
  }

  ctx.fillStyle = "rgba(0,0,0,0.45)";
  ctx.beginPath();
  ctx.ellipse(x + lift * 2.4 + 1, y + lift * 2.4 + 2, 6 * size, 3.6 * size, 0, 0, TAU);
  ctx.fill();

  ctx.save();
  ctx.translate(x, y - lift * 2.2);
  ctx.rotate(angle);
  ctx.fillStyle = "#8a4a1f";
  ctx.strokeStyle = "#ffffff";
  ctx.lineWidth = 1.5 * size;
  ctx.beginPath();
  ctx.ellipse(0, 0, 7.5 * grow, 4.5 * grow, 0, 0, TAU);
  ctx.fill();
  ctx.stroke();
  ctx.lineWidth = 1.2 * size;
  // The laces turn over as the ball spins.
  const spin = lift > 0.5 ? Math.sin(scene.ballX * 2 + scene.ballY * 2) * 2 * grow : 0;
  ctx.beginPath();
  ctx.moveTo(-3 * grow, spin);
  ctx.lineTo(3 * grow, spin);
  ctx.stroke();
  ctx.restore();
}

export function drawFlag(ctx, vp, ballX, los, penalty) {
  const x = screenX(vp, ballX);
  const y = screenY(vp, los) - 34;
  slab(ctx, `FLAG −${penalty.yards} YD`, x, y, 96, 26, ACCENT, INK, 17);
}
