// Purpose-built 2D Orthographic All-22 Tactical Field & Film Canvas.
// Offscreen-caches turf stripes, yard lines, hashes, numbers, LOS, and 1st-down
// line so live 60 fps playback and replay scrubbing stay crisp and lightweight.
import { FIELD_WIDTH, HASH_LEFT, HASH_RIGHT, NUMBERS_LEFT, NUMBERS_RIGHT, GOAL_OPP } from "../../../qb/js/sim/field.js";
import { LOS_BAND } from "../sim/nfl-rules.js";

export const READ_PALETTE = ["#ff5a36", "#38bdf8", "#facc15", "#c084fc", "#34d399"];
export const readColor = (n) => (n >= 1 ? READ_PALETTE[(n - 1) % READ_PALETTE.length] : "#e2e8f0");

const MOTION_COLOR = "#facc15";
const BLOCK_COLOR = "#94a3b8";
const RUN_COLOR = "#fde047";

export function createViewport(los = 30) {
  return {
    los,
    yMin: los - 12,
    yMax: los + 32,
    W: 960,
    H: 600,
    scale: 15,
    ox: 0,
    oy: 0,
  };
}

export function fitViewport(vp, W, H, los, yBack = 12, yAhead = 31) {
  vp.W = Math.max(1, W);
  vp.H = Math.max(1, H);
  vp.los = los;
  vp.yMin = Math.max(-8, los - yBack);
  vp.yMax = Math.min(108, los + yAhead);
  const spanX = FIELD_WIDTH + 3.2;
  const spanY = vp.yMax - vp.yMin;
  vp.scale = Math.min(vp.W / spanX, vp.H / spanY);
  const fieldPxW = FIELD_WIDTH * vp.scale;
  const fieldPxH = spanY * vp.scale;
  vp.ox = (vp.W - fieldPxW) * 0.5;
  vp.oy = (vp.H - fieldPxH) * 0.5;
  return vp;
}

export function fieldToScreen(vp, x, y) {
  return {
    x: vp.ox + x * vp.scale,
    y: vp.oy + (vp.yMax - y) * vp.scale,
  };
}

export function screenToField(vp, sx, sy) {
  return {
    x: (sx - vp.ox) / vp.scale,
    y: vp.yMax - (sy - vp.oy) / vp.scale,
  };
}

// Offscreen cache for static field backdrop.
const bgCache = { canvas: null, key: "" };

function paintStaticField(ctx, vp, los, togo, dpr) {
  const { W, H } = vp;
  ctx.save();
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  // Outer stadium surround
  ctx.fillStyle = "#0b141d";
  ctx.fillRect(0, 0, W, H);

  const tl = fieldToScreen(vp, 0, vp.yMax);
  const br = fieldToScreen(vp, FIELD_WIDTH, vp.yMin);
  const fw = br.x - tl.x;
  const fh = br.y - tl.y;

  // Clip to field bounds
  ctx.save();
  ctx.beginPath();
  ctx.rect(tl.x, tl.y, fw, fh);
  ctx.clip();

  // Alternating 5-yard mowed grass bands
  const start5 = Math.floor(vp.yMin / 5) * 5;
  for (let y = start5; y < vp.yMax; y += 5) {
    const a = fieldToScreen(vp, 0, y + 5);
    const b = fieldToScreen(vp, FIELD_WIDTH, y);
    const even = Math.floor(y / 5) % 2 === 0;
    if (y >= GOAL_OPP || y < 0) {
      ctx.fillStyle = "#16354d";
    } else {
      ctx.fillStyle = even ? "#1f4e2a" : "#245830";
    }
    ctx.fillRect(a.x, a.y, b.x - a.x, b.y - a.y + 0.6);
  }

  // Subtle horizontal yard lines every 5 yards
  for (let y = Math.max(0, start5); y <= Math.min(100, vp.yMax); y += 5) {
    const p1 = fieldToScreen(vp, 0, y);
    const p2 = fieldToScreen(vp, FIELD_WIDTH, y);
    const isTen = y % 10 === 0;
    ctx.strokeStyle = y === 0 || y === 100 ? "rgba(255,255,255,0.88)" : isTen ? "rgba(255,255,255,0.34)" : "rgba(255,255,255,0.18)";
    ctx.lineWidth = y === 0 || y === 100 ? 3 : isTen ? 1.5 : 1;
    ctx.beginPath();
    ctx.moveTo(p1.x, p1.y);
    ctx.lineTo(p2.x, p2.y);
    ctx.stroke();
  }

  // 1-yard hash ticks along NFL hashes & sidelines
  ctx.strokeStyle = "rgba(255,255,255,0.28)";
  ctx.lineWidth = 1;
  const tickW = Math.max(3, vp.scale * 0.42);
  for (let y = Math.max(1, Math.ceil(vp.yMin)); y < Math.min(100, vp.yMax); y += 1) {
    if (y % 5 === 0) continue;
    for (const hx of [HASH_LEFT, HASH_RIGHT]) {
      const p = fieldToScreen(vp, hx, y);
      ctx.beginPath();
      ctx.moveTo(p.x - tickW * 0.5, p.y);
      ctx.lineTo(p.x + tickW * 0.5, p.y);
      ctx.stroke();
    }
  }

  // Painted yard numbers along left and right numbers landmarks
  ctx.fillStyle = "rgba(255,255,255,0.22)";
  const numPx = Math.max(11, Math.round(vp.scale * 1.15));
  ctx.font = `800 ${numPx}px system-ui, -apple-system, sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  for (let y = 10; y <= 90; y += 10) {
    if (y < vp.yMin - 2 || y > vp.yMax + 2) continue;
    const label = String(y <= 50 ? y : 100 - y);
    const pL = fieldToScreen(vp, NUMBERS_LEFT, y);
    const pR = fieldToScreen(vp, NUMBERS_RIGHT, y);
    ctx.fillText(label, pL.x, pL.y);
    ctx.fillText(label, pR.x, pR.y);
  }

  // Subtle vertical hash guide lines
  ctx.save();
  ctx.strokeStyle = "rgba(255,255,255,0.08)";
  ctx.setLineDash([4, 6]);
  for (const hx of [HASH_LEFT, HASH_RIGHT]) {
    const a = fieldToScreen(vp, hx, vp.yMax);
    const b = fieldToScreen(vp, hx, vp.yMin);
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
  }
  ctx.restore();

  // First down line (yellow)
  const fdY = Math.min(GOAL_OPP, los + togo);
  if (fdY > vp.yMin && fdY < vp.yMax) {
    const f1 = fieldToScreen(vp, 0, fdY);
    const f2 = fieldToScreen(vp, FIELD_WIDTH, fdY);
    ctx.strokeStyle = "rgba(250, 204, 21, 0.85)";
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.moveTo(f1.x, f1.y);
    ctx.lineTo(f2.x, f2.y);
    ctx.stroke();
  }

  // Line of Scrimmage (blue) + faint ON-LOS eligibility band
  const l1 = fieldToScreen(vp, 0, los);
  const l2 = fieldToScreen(vp, FIELD_WIDTH, los);
  const bandBot = fieldToScreen(vp, 0, los - LOS_BAND);
  ctx.fillStyle = "rgba(59, 158, 255, 0.08)";
  ctx.fillRect(l1.x, l1.y, l2.x - l1.x, bandBot.y - l1.y);

  ctx.strokeStyle = "#3b9eff";
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(l1.x, l1.y);
  ctx.lineTo(l2.x, l2.y);
  ctx.stroke();

  // LOS / 1ST tags along left edge
  ctx.font = "800 10px system-ui, -apple-system, sans-serif";
  ctx.textAlign = "left";
  ctx.textBaseline = "bottom";
  ctx.fillStyle = "#60b2ff";
  ctx.fillText("LOS", l1.x + 6, l1.y - 3);
  if (fdY > vp.yMin && fdY < vp.yMax) {
    const f1 = fieldToScreen(vp, 0, fdY);
    ctx.fillStyle = "#fde047";
    ctx.fillText("1ST", f1.x + 6, f1.y - 3);
  }

  ctx.restore(); // end field clip

  // Crisp white sideline borders
  ctx.strokeStyle = "rgba(255,255,255,0.72)";
  ctx.lineWidth = 2;
  ctx.strokeRect(tl.x, tl.y, fw, fh);

  ctx.restore();
}

function drawStaticField(ctx, vp, los, togo, dpr) {
  const key = `${vp.W}|${vp.H}|${dpr}|${los}|${togo}|${vp.yMin}|${vp.yMax}`;
  if (!bgCache.canvas) bgCache.canvas = document.createElement("canvas");
  if (bgCache.key !== key) {
    bgCache.canvas.width = Math.round(vp.W * dpr);
    bgCache.canvas.height = Math.round(vp.H * dpr);
    const g = bgCache.canvas.getContext("2d");
    paintStaticField(g, vp, los, togo, dpr);
    bgCache.key = key;
  }
  ctx.drawImage(bgCache.canvas, 0, 0, vp.W, vp.H);
}

function drawArrowHead(ctx, ax, ay, bx, by, color, size = 10) {
  const ang = Math.atan2(by - ay, bx - ax);
  ctx.save();
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(bx + Math.cos(ang) * 2, by + Math.sin(ang) * 2);
  ctx.lineTo(bx - Math.cos(ang - 0.45) * size, by - Math.sin(ang - 0.45) * size);
  ctx.lineTo(bx - Math.cos(ang + 0.45) * size, by - Math.sin(ang + 0.45) * size);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawBlockSymbol(ctx, vp, x, y, blockSpec) {
  const kind = blockSpec?.kind || "passPro";
  const dir = blockSpec?.dir || 0;
  const p0 = fieldToScreen(vp, x, y + 0.55);
  let dx = 0;
  let dy = 1.1;
  if (kind === "slideLeft") {
    dx = -1.25;
    dy = 0.85;
  } else if (kind === "slideRight") {
    dx = 1.25;
    dy = 0.85;
  } else if (kind === "runDrive") {
    dx = (dir || 1) * 0.9;
    dy = 1.5;
  } else if (kind === "pullLead") {
    dx = (dir || 1) * 3.2;
    dy = 1.2;
  } else if (kind === "stalk") {
    dx = 0;
    dy = 2.4;
  }
  const p1 = fieldToScreen(vp, x + dx, y + dy);
  ctx.save();
  ctx.strokeStyle = kind === "pullLead" ? "#f59e0b" : BLOCK_COLOR;
  ctx.lineWidth = kind === "pullLead" ? 2.6 : 2;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(p0.x, p0.y);
  ctx.lineTo(p1.x, p1.y);
  ctx.stroke();

  // Perpendicular T-bar at tip
  const ang = Math.atan2(p1.y - p0.y, p1.x - p0.x) + Math.PI / 2;
  const bar = 5.5;
  ctx.beginPath();
  ctx.moveTo(p1.x - Math.cos(ang) * bar, p1.y - Math.sin(ang) * bar);
  ctx.lineTo(p1.x + Math.cos(ang) * bar, p1.y + Math.sin(ang) * bar);
  ctx.stroke();
  ctx.restore();
}

function drawDesignChalk(ctx, vp, spec, ballX, los, ui) {
  const passNode = (spec.ballGraph?.nodes || []).find((n) => n.kind === "pass");
  const reads = passNode?.reads || [];

  // 1. Pre-snap motion rail
  for (const step of spec.presnap || []) {
    if (step.kind !== "motion" || !step.path?.length) continue;
    const mover = spec.players.find((p) => p.id === step.playerId);
    if (!mover) continue;
    const pts = [
      fieldToScreen(vp, ballX + mover.align.dx, los + mover.align.dy),
      ...step.path.map((pt) => fieldToScreen(vp, ballX + pt.dx, los + pt.dy)),
    ];
    ctx.save();
    ctx.strokeStyle = MOTION_COLOR;
    ctx.lineWidth = 2.6;
    ctx.setLineDash([7, 5]);
    ctx.lineJoin = "round";
    ctx.beginPath();
    pts.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
    ctx.stroke();
    ctx.setLineDash([]);
    drawArrowHead(ctx, pts[pts.length - 2].x, pts[pts.length - 2].y, pts[pts.length - 1].x, pts[pts.length - 1].y, MOTION_COLOR, 9);

    const last = pts[pts.length - 1];
    ctx.font = "800 10px system-ui, -apple-system, sans-serif";
    ctx.fillStyle = "rgba(15,23,42,0.88)";
    const tag = step.trigger === "snapOnCross" ? "JET SNAP" : "MOTION";
    const tw = ctx.measureText(tag).width + 10;
    ctx.beginPath();
    ctx.roundRect(last.x - tw / 2, last.y + 7, tw, 15, 5);
    ctx.fill();
    ctx.fillStyle = MOTION_COLOR;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(tag, last.x, last.y + 14.5);
    ctx.restore();
  }

  // 2. Per-player routes, run lanes, and blocking symbols
  for (const p of spec.players) {
    const asgn = spec.assignments[p.id];
    if (!asgn) continue;
    const motion = (spec.presnap || []).find((s) => s.kind === "motion" && s.playerId === p.id && s.path?.length);
    const startDx = motion ? motion.path[motion.path.length - 1].dx : p.align.dx;
    const startDy = motion ? motion.path[motion.path.length - 1].dy : p.align.dy;
    const sx = ballX + startDx;
    const sy = los + startDy;
    const selected = ui.selectedPlayerId === p.id;

    if (asgn.role === "block") {
      drawBlockSymbol(ctx, vp, ballX + p.align.dx, los + p.align.dy, asgn.block);
      continue;
    }

    if (asgn.role === "runner" && asgn.run?.pts?.length) {
      const pts = [fieldToScreen(vp, sx, sy), ...asgn.run.pts.map((pt) => fieldToScreen(vp, ballX + pt.dx, los + pt.dy))];
      ctx.save();
      ctx.strokeStyle = "rgba(8,14,24,0.65)";
      ctx.lineWidth = selected ? 7 : 5.5;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.beginPath();
      pts.forEach((pt, i) => (i ? ctx.lineTo(pt.x, pt.y) : ctx.moveTo(pt.x, pt.y)));
      ctx.stroke();

      ctx.strokeStyle = RUN_COLOR;
      ctx.lineWidth = selected ? 4.2 : 3.4;
      ctx.beginPath();
      pts.forEach((pt, i) => (i ? ctx.lineTo(pt.x, pt.y) : ctx.moveTo(pt.x, pt.y)));
      ctx.stroke();
      drawArrowHead(ctx, pts[pts.length - 2].x, pts[pts.length - 2].y, pts[pts.length - 1].x, pts[pts.length - 1].y, RUN_COLOR, 12);

      if (selected) {
        asgn.run.pts.forEach((rawPt, idx) => {
          const sp = pts[idx + 1];
          drawHandle(ctx, sp.x, sp.y, RUN_COLOR, ui.selectedVertex?.playerId === p.id && ui.selectedVertex?.idx === idx, "run");
        });
      }
      ctx.restore();
      continue;
    }

    if (asgn.role === "route" && asgn.route?.pts?.length) {
      const readIdx = reads.indexOf(p.id);
      const col = readIdx >= 0 ? readColor(readIdx + 1) : "#e2e8f0";
      const pts = [fieldToScreen(vp, sx, sy), ...asgn.route.pts.map((pt) => fieldToScreen(vp, ballX + pt.dx, los + pt.dy))];
      const delayed = (asgn.route.releaseDelay || 0) > 0.05;

      ctx.save();
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.globalAlpha = ui.selectedPlayerId && !selected ? 0.72 : 1;

      // Dark outline for chalk contrast
      ctx.strokeStyle = "rgba(6,12,20,0.65)";
      ctx.lineWidth = (selected ? 6.2 : 5.0);
      if (delayed) ctx.setLineDash([7, 5]);
      ctx.beginPath();
      pts.forEach((pt, i) => (i ? ctx.lineTo(pt.x, pt.y) : ctx.moveTo(pt.x, pt.y)));
      ctx.stroke();

      // Colored chalk line
      ctx.strokeStyle = col;
      ctx.lineWidth = (selected ? 3.5 : 2.6);
      ctx.beginPath();
      pts.forEach((pt, i) => (i ? ctx.lineTo(pt.x, pt.y) : ctx.moveTo(pt.x, pt.y)));
      ctx.stroke();
      ctx.setLineDash([]);

      const lastRaw = asgn.route.pts[asgn.route.pts.length - 1];
      const last = pts[pts.length - 1];
      if (lastRaw.action === "sit") {
        // Sit / settle hook ring
        ctx.fillStyle = col;
        ctx.strokeStyle = "#0b141d";
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(last.x, last.y, 6, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      } else {
        drawArrowHead(ctx, pts[pts.length - 2].x, pts[pts.length - 2].y, last.x, last.y, col, selected ? 12 : 10);
      }

      if (delayed) {
        const mid = pts[0];
        ctx.font = "700 9.5px system-ui, -apple-system, sans-serif";
        ctx.fillStyle = "rgba(15,23,42,0.9)";
        const text = `CHIP +${asgn.route.releaseDelay.toFixed(1)}s`;
        const w = ctx.measureText(text).width + 8;
        ctx.beginPath();
        ctx.roundRect(mid.x - w / 2, mid.y - 24, w, 14, 4);
        ctx.fill();
        ctx.fillStyle = "#fde68a";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(text, mid.x, mid.y - 17);
      }

      // Draw interactive handles on selected player's waypoints
      if (selected) {
        asgn.route.pts.forEach((rawPt, idx) => {
          const sp = pts[idx + 1];
          const isSelV = ui.selectedVertex?.playerId === p.id && ui.selectedVertex?.idx === idx;
          drawHandle(ctx, sp.x, sp.y, col, isSelV, rawPt.action);
          ctx.font = "700 10px ui-monospace, SFMono-Regular, Menlo, monospace";
          ctx.fillStyle = "rgba(9,14,22,0.86)";
          const depthText = `${Math.round(rawPt.dy)}y`;
          const tw = ctx.measureText(depthText).width + 8;
          ctx.beginPath();
          ctx.roundRect(sp.x + 9, sp.y - 8, tw, 15, 4);
          ctx.fill();
          ctx.fillStyle = "#f8fafc";
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.fillText(depthText, sp.x + 9 + tw / 2, sp.y - 0.5);
        });
      }
      ctx.restore();
    }
  }
}

function drawHandle(ctx, x, y, color, active, action) {
  ctx.save();
  const r = active ? 7.5 : 5.5;
  ctx.fillStyle = active ? "#ffffff" : color;
  ctx.strokeStyle = active ? color : "#0b141d";
  ctx.lineWidth = active ? 2.8 : 2;
  ctx.beginPath();
  if (action === "cut") {
    ctx.rect(x - r, y - r, r * 2, r * 2);
  } else if (action === "stemFake") {
    ctx.moveTo(x, y - r - 1);
    ctx.lineTo(x + r + 1, y);
    ctx.lineTo(x, y + r + 1);
    ctx.lineTo(x - r - 1, y);
    ctx.closePath();
  } else {
    ctx.arc(x, y, r, 0, Math.PI * 2);
  }
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}

function drawPlayerToken(ctx, vp, p, opts = {}) {
  const sp = fieldToScreen(vp, p.x, p.y);
  const r = Math.max(10.5, Math.min(15.5, vp.scale * 0.72));
  const isOff = opts.side === "O";
  const isSelected = !!opts.selected;
  const isError = !!opts.error;
  const isWarn = !isError && !!opts.warn;
  const isEligibleBadge = !!opts.reportedEligible && !isError;

  ctx.save();

  // Error / Warning legality halo on the turf
  if (isError || isWarn) {
    const col = isError ? "#ef4444" : "#f59e0b";
    ctx.fillStyle = isError ? "rgba(239, 68, 68, 0.24)" : "rgba(245, 158, 11, 0.22)";
    ctx.beginPath();
    ctx.arc(sp.x, sp.y, r + 9, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = col;
    ctx.lineWidth = 2.4;
    ctx.setLineDash(isError ? [] : [4, 3]);
    ctx.beginPath();
    ctx.arc(sp.x, sp.y, r + 6.5, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  // Selection ring
  if (isSelected) {
    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.arc(sp.x, sp.y, r + 4, 0, Math.PI * 2);
    ctx.stroke();
  }

  // Subtle eligible-receiver outer ring in Design mode
  if (opts.designMode && isOff && opts.eligible && !isError && !isWarn) {
    ctx.strokeStyle = isEligibleBadge ? "#4ade80" : "rgba(56, 189, 248, 0.55)";
    ctx.lineWidth = isEligibleBadge ? 2.4 : 1.5;
    ctx.beginPath();
    ctx.arc(sp.x, sp.y, r + 2.5, 0, Math.PI * 2);
    ctx.stroke();
  }

  // Drop shadow
  ctx.fillStyle = "rgba(0,0,0,0.42)";
  ctx.beginPath();
  ctx.ellipse(sp.x, sp.y + 2.5, r * 0.96, r * 0.88, 0, 0, Math.PI * 2);
  ctx.fill();

  // Main jersey disc
  if (isOff) {
    ctx.fillStyle = p.pos === "OL" ? (opts.reportedEligible ? "#15803d" : "#1e3a5f") : p.pos === "QB" ? "#0369a1" : "#0f172a";
  } else {
    ctx.fillStyle = opts.ghost ? "rgba(185, 28, 28, 0.42)" : "#991b1b";
  }
  ctx.strokeStyle = isOff ? "#f8fafc" : opts.ghost ? "rgba(254, 202, 202, 0.65)" : "#fecaca";
  ctx.lineWidth = isOff ? 2 : 1.7;
  ctx.beginPath();
  ctx.arc(sp.x, sp.y, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  // Jersey number
  ctx.fillStyle = opts.ghost ? "rgba(255,255,255,0.78)" : "#ffffff";
  ctx.font = `800 ${Math.round(r * 0.82)}px system-ui, -apple-system, sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(isOff ? String(p.num ?? "") : String(opts.shortRole || p.role || ""), sp.x, sp.y + 0.5);

  // Label pill beneath offensive player
  if (isOff && p.label) {
    const pillY = sp.y + r + 8;
    ctx.font = "800 9.5px system-ui, -apple-system, sans-serif";
    const text = isEligibleBadge ? `${p.label} ELIG` : p.label;
    const tw = ctx.measureText(text).width + 8;
    ctx.fillStyle = isError ? "#b91c1c" : isWarn ? "#b45309" : isEligibleBadge ? "#15803d" : "rgba(9,14,22,0.84)";
    ctx.beginPath();
    ctx.roundRect(sp.x - tw / 2, pillY - 6.5, tw, 13, 4);
    ctx.fill();
    ctx.fillStyle = "#ffffff";
    ctx.fillText(text, sp.x, pillY + 0.5);
  }

  // Read progression badge (1, 2, 3...) pinned top-right
  if (opts.readNum) {
    const bx = sp.x + r * 0.78;
    const by = sp.y - r * 0.78;
    ctx.fillStyle = readColor(opts.readNum);
    ctx.strokeStyle = "#0b141d";
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.arc(bx, by, 7.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = "#0b141d";
    ctx.font = "900 9.5px system-ui, -apple-system, sans-serif";
    ctx.fillText(String(opts.readNum), bx, by + 0.5);
  }

  // Illegal / Covered tag above player
  if (isError || isWarn) {
    const tag = isError ? "ILLEGAL" : "COVERED";
    ctx.font = "800 9px system-ui, -apple-system, sans-serif";
    const tw = ctx.measureText(tag).width + 8;
    const ty = sp.y - r - 12;
    ctx.fillStyle = isError ? "#ef4444" : "#f59e0b";
    ctx.beginPath();
    ctx.roundRect(sp.x - tw / 2, ty - 6, tw, 12.5, 4);
    ctx.fill();
    ctx.fillStyle = "#0b141d";
    ctx.fillText(tag, sp.x, ty + 0.5);
  }

  ctx.restore();
}

function drawCoverageReveal(ctx, vp, reveal, frame, los) {
  if (!reveal) return;
  const offById = new Map((frame.offense || []).map((p) => [p.id, p]));
  const defById = new Map((frame.defense || []).map((d) => [d.id, d]));

  ctx.save();
  for (const item of reveal.defenders || []) {
    const d = defById.get(item.id);
    if (!d) continue;
    if (item.assignType === "zone" && item.zone) {
      const z = item.zone;
      const deep = z.kind === "deep";
      const center = fieldToScreen(vp, z.lx, los + z.ld);
      const rx = (deep ? 6.2 : 3.9) * vp.scale;
      const ry = (deep ? 4.4 : 2.8) * vp.scale;
      ctx.fillStyle = deep ? "rgba(59, 130, 246, 0.16)" : "rgba(245, 158, 11, 0.17)";
      ctx.strokeStyle = deep ? "rgba(96, 165, 250, 0.78)" : "rgba(251, 191, 36, 0.82)";
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.ellipse(center.x, center.y, rx, ry, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Connector from defender to zone landmark
      const dp = fieldToScreen(vp, d.x, d.y);
      ctx.strokeStyle = deep ? "rgba(96,165,250,0.4)" : "rgba(251,191,36,0.4)";
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(dp.x, dp.y);
      ctx.lineTo(center.x, center.y);
      ctx.stroke();
      ctx.setLineDash([]);

      // Zone name label
      ctx.font = "700 9.5px system-ui, -apple-system, sans-serif";
      ctx.fillStyle = deep ? "#bfdbfe" : "#fde68a";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(shortZoneLabel(item.zoneKey), center.x, center.y);
    } else if (item.assignType === "man" && item.manTargetId) {
      const target = offById.get(item.manTargetId);
      if (target) {
        const dp = fieldToScreen(vp, d.x, d.y);
        const tp = fieldToScreen(vp, target.x, target.y);
        ctx.strokeStyle = "rgba(248, 113, 113, 0.82)";
        ctx.lineWidth = 2;
        ctx.setLineDash([6, 4]);
        ctx.beginPath();
        ctx.moveTo(dp.x, dp.y);
        ctx.lineTo(tp.x, tp.y);
        ctx.stroke();
        ctx.setLineDash([]);
      }
    } else if (item.assignType === "rush" || item.assignType === "blitz") {
      const dp = fieldToScreen(vp, d.x, d.y);
      ctx.strokeStyle = item.assignType === "blitz" ? "#fb7185" : "rgba(248, 113, 113, 0.5)";
      ctx.lineWidth = item.assignType === "blitz" ? 2.4 : 1.5;
      ctx.beginPath();
      ctx.arc(dp.x, dp.y, Math.max(15, vp.scale * 1.05), 0, Math.PI * 2);
      ctx.stroke();
    }
  }
  ctx.restore();
}

function shortZoneLabel(k) {
  if (!k) return "ZONE";
  return k
    .replace(/([A-Z])/g, " $1")
    .replace(/\b[LR]\b/g, "")
    .trim()
    .toUpperCase();
}

function shortDefRole(r) {
  return { LE: "DE", RE: "DE", LDT: "DT", RDT: "DT", LCB: "CB", RCB: "CB", NB: "NB", FS: "FS", SS: "SS", MIKE: "M", WILL: "W", SAM: "S", DIME: "DB" }[r] || r;
}

function drawBall(ctx, vp, ball) {
  if (!ball) return;
  const g = fieldToScreen(vp, ball.x, ball.y);
  const lift = Math.max(0, (ball.z || 0) - 0.5);
  const scale = 1 + Math.min(0.85, lift * 0.14);

  ctx.save();
  // Flight arc line while in air
  if (ball.state === "air" && ball.from && ball.target) {
    const a = fieldToScreen(vp, ball.from.x, ball.from.y);
    const b = fieldToScreen(vp, ball.target.x, ball.target.y);
    ctx.strokeStyle = "rgba(255, 255, 255, 0.35)";
    ctx.lineWidth = 2;
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
    ctx.setLineDash([]);

    // Target catch ring
    ctx.strokeStyle = "rgba(250, 204, 21, 0.72)";
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.arc(b.x, b.y, 10, 0, Math.PI * 2);
    ctx.stroke();
  }

  // Ground shadow
  ctx.fillStyle = "rgba(0,0,0,0.45)";
  ctx.beginPath();
  ctx.ellipse(g.x + lift * 2.4, g.y + lift * 2.4 + 2, 6, 3.6, 0, 0, Math.PI * 2);
  ctx.fill();

  // Football oval
  const ang =
    ball.state === "air" && ball.from && ball.target
      ? Math.atan2(fieldToScreen(vp, ball.target.x, ball.target.y).y - fieldToScreen(vp, ball.from.x, ball.from.y).y, fieldToScreen(vp, ball.target.x, ball.target.y).x - fieldToScreen(vp, ball.from.x, ball.from.y).x)
      : -0.4;
  ctx.translate(g.x, g.y - lift * 2.2);
  ctx.rotate(ang);
  ctx.fillStyle = "#854d0e";
  ctx.strokeStyle = "#ffffff";
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.ellipse(0, 0, 7.5 * scale, 4.4 * scale, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  // Laces
  ctx.strokeStyle = "#ffffff";
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.moveTo(-3 * scale, 0);
  ctx.lineTo(3 * scale, 0);
  ctx.stroke();
  ctx.restore();
}

function drawPenaltyFlagOnTurf(ctx, vp, ballX, los, penalty) {
  if (!penalty) return;
  const p = fieldToScreen(vp, ballX, los);
  ctx.save();
  ctx.fillStyle = "#facc15";
  ctx.strokeStyle = "#111827";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.roundRect(p.x - 42, p.y - 28, 84, 24, 6);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = "#111827";
  ctx.font = "900 11.5px system-ui, -apple-system, sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText("FLAG -5 YD", p.x, p.y - 16);
  ctx.restore();
}

// Main entry point: renders either Design Mode chalkboard or Live / Replay film frame.
export function renderChalkboard(ctx, vp, opts) {
  const {
    spec,
    legality,
    ballX,
    los,
    togo = 10,
    dpr = 1,
    mode = "design", // "design" | "live" | "replay"
    frame = null,
    previewDef = null,
    coverageReveal = null,
    showCoverageReveal = false,
    ui = {},
  } = opts;

  ctx.save();
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  drawStaticField(ctx, vp, los, togo, dpr);

  const passNode = (spec.ballGraph?.nodes || []).find((n) => n.kind === "pass");
  const reads = passNode?.reads || [];

  if (mode === "design") {
    // Optional faint defensive preview shell while designing
    if (ui.showDefensePreview && previewDef) {
      for (const d of previewDef.defense || []) {
        drawPlayerToken(ctx, vp, d, { side: "D", shortRole: shortDefRole(d.role), ghost: true });
      }
    }

    drawDesignChalk(ctx, vp, spec, ballX, los, ui);

    // Draw all 11 offensive tokens with live legality rings
    const errorIds = new Set();
    const warnIds = new Set();
    if (legality) {
      for (const e of legality.errors || []) for (const id of e.playerIds || []) errorIds.add(id);
      for (const w of legality.warnings || []) for (const id of w.playerIds || []) warnIds.add(id);
    }

    for (const p of spec.players) {
      const worldP = { ...p, x: ballX + p.align.dx, y: los + p.align.dy };
      const st = legality?.playerStatus?.[p.id];
      const readIdx = reads.indexOf(p.id);
      drawPlayerToken(ctx, vp, worldP, {
        side: "O",
        designMode: true,
        selected: ui.selectedPlayerId === p.id,
        eligible: !!st?.eligible,
        reportedEligible: !!p.reportedEligible,
        error: errorIds.has(p.id),
        warn: warnIds.has(p.id),
        readNum: readIdx >= 0 ? readIdx + 1 : 0,
      });
    }

    // Live drag coordinate readout tooltip
    if (ui.dragInfo) {
      const sp = fieldToScreen(vp, ui.dragInfo.x, ui.dragInfo.y);
      ctx.save();
      ctx.font = "700 10.5px ui-monospace, SFMono-Regular, Menlo, monospace";
      const txt = `${ui.dragInfo.label}  x:${ui.dragInfo.dx >= 0 ? "+" : ""}${ui.dragInfo.dx.toFixed(1)}y  y:${ui.dragInfo.dy >= 0 ? "+" : ""}${ui.dragInfo.dy.toFixed(1)}y  ${ui.dragInfo.onLos ? "ON LOS" : "OFF"}`;
      const tw = ctx.measureText(txt).width + 14;
      const bx = Math.max(8, Math.min(vp.W - tw - 8, sp.x - tw / 2));
      const by = Math.max(8, sp.y - 42);
      ctx.fillStyle = "rgba(9,14,22,0.92)";
      ctx.strokeStyle = "#38bdf8";
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.roundRect(bx, by, tw, 20, 6);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = "#f8fafc";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(txt, bx + tw / 2, by + 10);
      ctx.restore();
    }
  } else if (frame) {
    // Faint chalk reference of offensive routes underneath live/replay action
    ctx.save();
    ctx.globalAlpha = 0.25;
    drawDesignChalk(ctx, vp, spec, ballX, los, { selectedPlayerId: null });
    ctx.restore();

    // Optional Coverage Reveal (zone bubbles + man-to-man ties + blitz rings)
    if (showCoverageReveal && coverageReveal) {
      drawCoverageReveal(ctx, vp, coverageReveal, frame, los);
    }

    // Subtle QB eye cone during live pass play
    const qbFrame = frame.offense.find((p) => p.id === (spec.ballGraph?.snapTo || "p5")) || frame.offense[0];
    if (frame.qbEyes && qbFrame && frame.phase === "live") {
      const qsp = fieldToScreen(vp, qbFrame.x, qbFrame.y);
      const a = frame.qbEyes.angle;
      const len = 14;
      const spread = 0.16;
      const p1 = fieldToScreen(vp, qbFrame.x + Math.cos(a - spread) * len, qbFrame.y + Math.sin(a - spread) * len);
      const p2 = fieldToScreen(vp, qbFrame.x + Math.cos(a + spread) * len, qbFrame.y + Math.sin(a + spread) * len);
      ctx.fillStyle = "rgba(255, 255, 255, 0.1)";
      ctx.beginPath();
      ctx.moveTo(qsp.x, qsp.y);
      ctx.lineTo(p1.x, p1.y);
      ctx.lineTo(p2.x, p2.y);
      ctx.closePath();
      ctx.fill();
    }

    const penIds = new Set(frame.penalty?.playerIds || []);

    // Defense tokens
    for (const d of frame.defense) {
      drawPlayerToken(ctx, vp, d, { side: "D", shortRole: shortDefRole(d.role) });
    }

    // Offense tokens
    for (const o of frame.offense) {
      const readIdx = reads.indexOf(o.id);
      drawPlayerToken(ctx, vp, o, {
        side: "O",
        selected: frame.carrier === o.id || frame.activeReadId === o.id,
        error: penIds.has(o.id),
        readNum: readIdx >= 0 ? readIdx + 1 : 0,
      });
    }

    drawBall(ctx, vp, frame.ball);
    if (frame.penalty) {
      drawPenaltyFlagOnTurf(ctx, vp, ballX, los, frame.penalty);
    }
  }

  ctx.restore();
}
