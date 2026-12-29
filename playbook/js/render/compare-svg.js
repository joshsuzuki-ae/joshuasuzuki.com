import { CENTER_X, FIELD_WIDTH, GOAL_OPP } from "../../../qb/js/sim/field.js";
import { startOf, stepsOf } from "../sim/ball-steps.js";
import { BALL_COLOR, MOTION_COLOR, passReads, readColor, RUN_COLOR } from "./chalk.js";
import { FONT, LAB_TEAMS } from "./field.js";

const SVG_NS = "http://www.w3.org/2000/svg";
const VIEW_W = 360;
const VIEW_H = 198;
const PAD_X = 12;
const PAD_Y = 7;
let clipSeq = 0;

function el(tag, attrs = {}, text = null) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v !== null && v !== undefined) node.setAttribute(k, String(v));
  }
  if (text !== null) node.textContent = String(text);
  return node;
}

function fmt(n) {
  return Math.round(n * 10) / 10;
}

function arrowHead(x1, y1, x2, y2, size, color) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len = Math.hypot(dx, dy);
  if (len < 0.5) return null;
  const ux = dx / len;
  const uy = dy / len;
  const px = -uy;
  const py = ux;
  const bx = x2 - ux * size;
  const by = y2 - uy * size;
  const p1 = `${fmt(x2)},${fmt(y2)}`;
  const p2 = `${fmt(bx + px * size * 0.55)},${fmt(by + py * size * 0.55)}`;
  const p3 = `${fmt(bx - px * size * 0.55)},${fmt(by - py * size * 0.55)}`;
  return el("polygon", { points: `${p1} ${p2} ${p3}`, fill: color });
}

function parseHex(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex || "");
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function relLuminance(rgb) {
  const [r, g, b] = rgb.map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastRatio(rgbA, rgbB) {
  const la = relLuminance(rgbA);
  const lb = relLuminance(rgbB);
  const hi = Math.max(la, lb);
  const lo = Math.min(la, lb);
  return (hi + 0.05) / (lo + 0.05);
}

function colorDistance(hexA, hexB) {
  const a = parseHex(hexA);
  const b = parseHex(hexB);
  if (!a || !b) return 255;
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

function readableOn(hex) {
  const rgb = parseHex(hex);
  if (!rgb) return "#ffffff";
  const white = [255, 255, 255];
  const dark = [11, 18, 32];
  return contrastRatio(rgb, white) >= contrastRatio(rgb, dark) ? "#ffffff" : "#0b1220";
}

// The two sides' colors on the board, kept apart from each other and readable.
export function boardTeams(offenseTeam, defenseTeam) {
  if (!offenseTeam || !defenseTeam) return LAB_TEAMS;
  const offense = offenseTeam.primary;
  const clash = colorDistance(offense, defenseTeam.primary) < 120;
  const defense = clash ? "#f4f5f6" : defenseTeam.primary;
  const trim = (fill, other) => (colorDistance(fill, other) > 140 ? other : readableOn(fill));
  return {
    offense,
    offenseTrim: trim(offense, offenseTeam.secondary),
    offenseInk: readableOn(offense),
    defense,
    endZone: defenseTeam.primary,
    endTrim: defenseTeam.secondary,
    defenseTrim: clash ? defenseTeam.primary : trim(defense, defenseTeam.secondary),
    defenseInk: clash ? (contrastRatio(parseHex(defense), parseHex(defenseTeam.primary)) >= 4.5 ? defenseTeam.primary : "#0b1220") : readableOn(defense),
  };
}

export function renderTeamChipSvg(code, team) {
  const fill = team?.primary || "#1e3a5f";
  const stroke = team?.secondary || "#94a3b8";
  const ink = readableOn(fill);
  const label = String(code || team?.abbr || "").toUpperCase().slice(0, 4);
  const svg = el("svg", {
    class: "sit-team-chip",
    viewBox: "0 0 42 20",
    "aria-hidden": "true",
    focusable: "false",
  });
  svg.appendChild(el("rect", {
    x: 0,
    y: 0,
    width: 42,
    height: 20,
    fill,
  }));
  svg.appendChild(el("rect", { x: 0, y: 17.5, width: 42, height: 2.5, fill: stroke }));
  svg.appendChild(el("text", {
    x: 21,
    y: 13.6,
    fill: ink,
    "font-size": label.length > 3 ? "11" : "13",
    "font-weight": "800",
    "font-family": FONT,
    "text-anchor": "middle",
    "letter-spacing": "0.4",
  }, label));
  return svg;
}

export function renderRateBarSvg(pct, tone = "player") {
  const clamped = Math.max(0, Math.min(100, Number(pct) || 0));
  const fill = tone === "coach-win" || tone === "win" ? "#34d27b" : tone === "coach" ? "#a9b0bb" : "#f4f5f6";
  const svg = el("svg", {
    class: "cmp-bar-svg",
    viewBox: "0 0 100 10",
    preserveAspectRatio: "none",
    "aria-hidden": "true",
    focusable: "false",
  });
  svg.appendChild(el("rect", { x: 0, y: 0, width: 100, height: 10, fill: "#2a313c" }));
  if (clamped > 0) {
    svg.appendChild(el("rect", { x: 0, y: 0, width: fmt(clamped), height: 10, fill }));
  }
  return svg;
}

export function renderPlayFieldSvg({
  spec,
  shellDefense = [],
  los = 30,
  togo = 10,
  ballX = CENTER_X,
  offenseTeam = null,
  defenseTeam = null,
  title = "Play diagram",
}) {
  const redZone = los > 80;
  const yMin = Math.max(-10, los - 9.5);
  const yMax = Math.min(110.5, redZone ? Math.max(110.5, los + 12) : los + 21.5);
  const spanY = Math.max(18, yMax - yMin);
  const innerW = VIEW_W - PAD_X * 2;
  const innerH = VIEW_H - PAD_Y * 2;

  const sx = (fx) => PAD_X + (fx / FIELD_WIDTH) * innerW;
  const sy = (fy) => PAD_Y + ((yMax - fy) / spanY) * innerH;
  const toGain = Math.min(GOAL_OPP, los + togo);

  const svg = el("svg", {
    class: "cmp-field-svg",
    viewBox: `0 0 ${VIEW_W} ${VIEW_H}`,
    role: "img",
    "aria-label": title,
  });

  // Base turf + clip path so routes past the back of the end zone stay inside the field
  const clipId = `cmp-field-clip-${++clipSeq}`;
  const defs = el("defs");
  const clip = el("clipPath", { id: clipId });
  clip.appendChild(el("rect", { x: PAD_X, y: PAD_Y, width: innerW, height: innerH }));
  defs.appendChild(clip);
  svg.appendChild(defs);

  svg.appendChild(el("rect", { x: 0, y: 0, width: VIEW_W, height: VIEW_H, fill: "#1b3320" }));
  svg.appendChild(el("rect", { x: PAD_X, y: PAD_Y, width: innerW, height: innerH, fill: "#2c5a31" }));

  // Alternating 5-yard bands
  const bandStart = Math.floor(yMin / 5) * 5;
  for (let y = bandStart; y < Math.min(GOAL_OPP, yMax); y += 5) {
    if (Math.floor(y / 5) % 2 !== 0) continue;
    const top = Math.min(GOAL_OPP, y + 5, yMax);
    const bot = Math.max(y, yMin);
    if (top <= bot) continue;
    svg.appendChild(el("rect", {
      x: PAD_X,
      y: fmt(sy(top)),
      width: innerW,
      height: fmt(sy(bot) - sy(top)),
      fill: "#316236",
    }));
  }

  // Opposing end zone when visible
  if (yMax > GOAL_OPP) {
    const ezTop = sy(Math.min(110, yMax));
    const ezBot = sy(GOAL_OPP);
    svg.appendChild(el("rect", {
      x: PAD_X,
      y: fmt(ezTop),
      width: innerW,
      height: fmt(Math.max(0, ezBot - ezTop)),
      fill: defenseTeam?.primary || "#1e293b",
      opacity: "0.42",
    }));
    svg.appendChild(el("text", {
      x: VIEW_W / 2,
      y: fmt((ezTop + ezBot) / 2 + 4),
      fill: "#e2e8f0",
      opacity: "0.24",
      "font-size": "11",
      "font-weight": "800",
      "letter-spacing": "4",
      "text-anchor": "middle",
      "font-family": FONT,
    }, "END ZONE"));
  }

  // Yard lines
  for (let y = Math.ceil(yMin / 5) * 5; y <= Math.min(110, yMax); y += 5) {
    if (y < 0) continue;
    const isGoal = y === GOAL_OPP || y === 110;
    svg.appendChild(el("line", {
      x1: PAD_X,
      y1: fmt(sy(y)),
      x2: VIEW_W - PAD_X,
      y2: fmt(sy(y)),
      stroke: isGoal ? "#f8fafc" : "#ffffff",
      "stroke-opacity": isGoal ? "0.6" : "0.14",
      "stroke-width": isGoal ? "1.6" : "0.9",
    }));
  }

  // Sidelines
  svg.appendChild(el("rect", {
    x: PAD_X,
    y: PAD_Y,
    width: innerW,
    height: innerH,
    fill: "none",
    stroke: "#94a3b8",
    "stroke-opacity": "0.3",
    "stroke-width": "1",
  }));

  // LOS line
  svg.appendChild(el("line", {
    x1: PAD_X,
    y1: fmt(sy(los)),
    x2: VIEW_W - PAD_X,
    y2: fmt(sy(los)),
    stroke: "#4a9aff",
    "stroke-width": "1.6",
    "stroke-opacity": "0.9",
  }));

  // Target line (GOAL / 1ST)
  if (toGain > yMin && toGain <= yMax) {
    const ty = sy(toGain);
    svg.appendChild(el("line", {
      x1: PAD_X,
      y1: fmt(ty),
      x2: VIEW_W - PAD_X,
      y2: fmt(ty),
      stroke: "#ffd400",
      "stroke-width": "1.8",
      "stroke-opacity": "0.92",
    }));
    svg.appendChild(el("text", {
      x: PAD_X + 4,
      y: fmt(Math.max(PAD_Y + 9, ty - 3)),
      fill: "#ffd400",
      "font-size": "11",
      "font-weight": "800",
      "font-family": FONT,
    }, toGain >= GOAL_OPP ? "GOAL" : "1ST"));
  }

  // Clipped route/motion layer sits above field stripes & end zone and below player tokens.
  const layer = el("g", { "clip-path": `url(#${clipId})`, "data-routes-layer": "true" });
  svg.appendChild(layer);

  // Pre-snap defensive alignment (switch to away white when both teams share a color)
  const offFill = offenseTeam?.primary || "#1d4ed8";
  const offStroke = offenseTeam?.secondary || "#ffffff";
  const offInk = readableOn(offFill);
  const defPrimary = defenseTeam?.primary || "#7f1d1d";
  const clash = colorDistance(offFill, defPrimary) < 120;
  const defFill = clash ? "#f8fafc" : defPrimary;
  const defStroke = clash ? defPrimary : defenseTeam?.secondary || "#fca5a5";
  for (const d of shellDefense) {
    if (d.y < yMin - 1 || d.y > yMax + 1) continue;
    const cx = sx(d.x);
    const cy = sy(d.y);
    svg.appendChild(el("circle", {
      cx: fmt(cx),
      cy: fmt(cy),
      r: 4.2,
      fill: defFill,
      stroke: defStroke,
      "stroke-width": clash ? "1.6" : "1.1",
      opacity: clash ? "0.95" : "0.86",
    }));
  }

  if (spec) {
    const byId = new Map(spec.players.map((p) => [p.id, p]));
    const reads = passReads(spec);

    // Pre-snap motion paths
    for (const step of spec.presnap || []) {
      if (step.kind !== "motion" || !step.path?.length) continue;
      const p = byId.get(step.playerId);
      if (!p) continue;
      const pts = [{ x: sx(ballX + p.align.dx), y: sy(los + p.align.dy) }];
      for (const q of step.path) pts.push({ x: sx(ballX + q.dx), y: sy(los + q.dy) });
      layer.appendChild(el("polyline", {
        points: pts.map((pt) => `${fmt(pt.x)},${fmt(pt.y)}`).join(" "),
        fill: "none",
        stroke: MOTION_COLOR,
        "stroke-width": "1.6",
        "stroke-dasharray": "2 3", "stroke-linecap": "round",
      }));
      const prev = pts[pts.length - 2];
      const end = pts[pts.length - 1];
      const head = arrowHead(prev.x, prev.y, end.x, end.y, 5, MOTION_COLOR);
      if (head) layer.appendChild(head);
    }

    // Ball-step links (direct snap, pitch/reverse, trick handoff)
    const { before, after } = stepsOf(spec);
    for (const step of [...before, ...after]) {
      const fromP = byId.get(step.actorId || step.fromId);
      const toP = byId.get(step.toId);
      if (!fromP || !toP) continue;
      const a = startOf(spec, fromP);
      const b = startOf(spec, toP);
      const x1 = sx(ballX + a.dx);
      const y1 = sy(los + a.dy);
      const x2 = sx(ballX + b.dx);
      const y2 = sy(los + b.dy);
      layer.appendChild(el("line", {
        x1: fmt(x1),
        y1: fmt(y1),
        x2: fmt(x2),
        y2: fmt(y2),
        stroke: BALL_COLOR,
        "stroke-width": "1.4",
        "stroke-dasharray": "3 2.5",
        opacity: "0.85",
      }));
      const mx = (x1 + x2) / 2;
      const my = (y1 + y2) / 2;
      layer.appendChild(el("polygon", {
        points: `${fmt(mx)},${fmt(my - 3.5)} ${fmt(mx + 3.5)},${fmt(my)} ${fmt(mx)},${fmt(my + 3.5)} ${fmt(mx - 3.5)},${fmt(my)}`,
        fill: BALL_COLOR,
      }));
    }

    // Routes & run paths
    for (const p of spec.players) {
      const a = spec.assignments?.[p.id];
      if (!a) continue;
      const origin = startOf(spec, p);
      if (a.role === "route" && a.route?.pts?.length) {
        const color = readColor(reads.indexOf(p.id) + 1);
        const pts = [{ x: sx(ballX + origin.dx), y: sy(los + origin.dy) }];
        for (const q of a.route.pts) pts.push({ x: sx(ballX + q.dx), y: sy(los + q.dy) });
        layer.appendChild(el("polyline", {
          points: pts.map((pt) => `${fmt(pt.x)},${fmt(pt.y)}`).join(" "),
          fill: "none",
          stroke: color,
          "stroke-width": "2.1",
          "stroke-linecap": "round",
          "stroke-linejoin": "round",
        }));
        const prev = pts[pts.length - 2];
        const end = pts[pts.length - 1];
        const head = arrowHead(prev.x, prev.y, end.x, end.y, 6, color);
        if (head) layer.appendChild(head);
      } else if (a.role === "runner" && a.run?.pts?.length) {
        const pts = [{ x: sx(ballX + origin.dx), y: sy(los + origin.dy) }];
        for (const q of a.run.pts) pts.push({ x: sx(ballX + q.dx), y: sy(los + q.dy) });
        layer.appendChild(el("polyline", {
          points: pts.map((pt) => `${fmt(pt.x)},${fmt(pt.y)}`).join(" "),
          fill: "none",
          stroke: RUN_COLOR,
          "stroke-width": "3.2",
          "stroke-linecap": "round",
          "stroke-linejoin": "round",
        }));
        const prev = pts[pts.length - 2];
        const end = pts[pts.length - 1];
        const head = arrowHead(prev.x, prev.y, end.x, end.y, 7, RUN_COLOR);
        if (head) layer.appendChild(head);
      }
    }

    // Offensive tokens
    for (const p of spec.players) {
      const cx = sx(ballX + p.align.dx);
      const cy = sy(los + p.align.dy);
      if (p.pos === "OL") {
        svg.appendChild(el("rect", {
          x: fmt(cx - 5),
          y: fmt(cy - 5),
          width: 10,
          height: 10,
          rx: 1,
          fill: offFill,
          stroke: offStroke,
          "stroke-width": "1.1",
        }));
      } else {
        svg.appendChild(el("circle", {
          cx: fmt(cx),
          cy: fmt(cy),
          r: 8.5,
          fill: offFill,
          stroke: offStroke,
          "stroke-width": "1.3",
        }));
        svg.appendChild(el("text", {
          x: fmt(cx),
          y: fmt(cy + 3.8),
          fill: offInk,
          "font-size": String(p.label || p.pos || "").length > 2 ? "8.5" : "11",
          "font-weight": "800",
          "text-anchor": "middle",
          "font-family": FONT,
        }, String(p.label || p.pos || "").slice(0, 3)));
      }
    }
  }

  return svg;
}

// A small drawing of a route for its button, with the sideline on the right.
export function stampIcon(pts) {
  const svg = el("svg", { class: "stamp-icon", viewBox: "0 0 24 24", "aria-hidden": "true", focusable: "false" });
  const xs = [0, ...pts.map((p) => p.dx)];
  const lo = Math.min(...xs);
  const hi = Math.max(...xs);
  const deep = Math.max(12, ...pts.map((p) => p.dy));
  const k = Math.min(1.5, 18 / Math.max(1, hi - lo), 19 / deep);
  const x0 = 12 - ((lo + hi) / 2) * k;
  const at = (p) => [x0 + p.dx * k, 22 - p.dy * k];
  const all = [[x0, 22], ...pts.map(at)];
  svg.appendChild(el("polyline", { points: all.map(([x, y]) => `${fmt(x)},${fmt(y)}`).join(" "), fill: "none", stroke: "currentColor", "stroke-width": 2, "stroke-linejoin": "round", "stroke-linecap": "round" }));
  const [x, y] = all.at(-1);
  const [px, py] = all.at(-2);
  const end = pts.at(-1).action === "sit" ? el("circle", { cx: fmt(x), cy: fmt(y), r: 2.6, fill: "currentColor" }) : arrowHead(px, py, x, y, 5, "currentColor");
  if (end) svg.appendChild(end);
  return svg;
}
