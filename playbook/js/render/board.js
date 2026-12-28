// The board is one canvas. The grass, with the dots a player can stand on or the
// zones after a play, is kept in a picture off the page (`back`). A frame copies
// that picture and draws the play and the players on it.
import { cameraFor, createViewport, extentOf, fitViewport, MOST_ZOOM, screenX, screenY, zoomViewport } from "./viewport.js";
import { ACCENT, FONT, INK, LAB_TEAMS, paintDots, paintField, PAPER } from "./field.js";
import { findRead, stepsOf } from "../sim/ball-steps.js";
import { createLayout, drawTag, motionOf, paintChalk, passReads, take } from "./chalk.js";
import { paintBallMarks } from "./ball-marks.js";
import { BAD, coverageOver, createTokens, drawActiveRead, drawBall, drawEyes, drawFlag, drawLinks, drawReadMan, GOOD, lineSize, linkReveal, paintZones, ring, tokenRadius, tokenTag, WARN } from "./tokens.js";
import { describeSpot } from "../app/grid.js";

const GLIDE_MS = 70;
const FAINT = 0.3;
const BURST_MS = 700;
const NO_DASH = [];
const PEN_DASH = [6, 6];
const NO_MARKS = { selectedId: null, vertex: null, armed: null, pitching: false, pitch: null, asLast: true };

export function createBoard(canvas, spot) {
  let ballX = spot.ballX;
  let los = spot.los;
  let togo = spot.togo;
  const vp = createViewport(los);
  const top = canvas.getContext("2d", { alpha: false });
  const back = document.createElement("canvas").getContext("2d", { alpha: false });
  const tokens = createTokens();
  const calm = window.matchMedia("(prefers-reduced-motion: reduce)");
  const stale = { back: true, tokens: true };
  const glide = { id: null, fromX: 0, fromY: 0, start: 0 };
  let dpr = 1;
  let under = "";
  let offense = [];
  let order = [];
  let defense = [];
  let defenseOf = null;
  let penaltyOf = null;
  let links = [];
  let linksOf = null;
  let readIdx = [];
  let readsOf = null;
  let teams = LAB_TEAMS;
  // The depth the view is fitted to, or null for the usual one.
  let extent = null;
  const close = { zoom: 1, x: 0, y: 0 };
  let away = false; // a play is running, so the close-up waits
  let burstAt = -1;
  const fit = () => zoomViewport(fitViewport(vp, vp.W, vp.H, los, extent), away ? 1 : close.zoom, close.x, close.y);
  let trail = [];
  let trailOf = null;

  function resize(W, H, nextDpr) {
    if (vp.W === W && vp.H === H && dpr === nextDpr) return false;
    dpr = nextDpr;
    vp.W = W;
    vp.H = H;
    fit();
    for (const c of [canvas, back.canvas]) {
      c.width = Math.round(W * dpr);
      c.height = Math.round(H * dpr);
    }
    canvas.style.width = `${W}px`;
    canvas.style.height = `${H}px`;
    tokens.reset(vp, dpr);
    stale.back = stale.tokens = true;
    defenseOf = null;
    return true;
  }

  function begin(c) {
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.globalAlpha = 1;
    c.setLineDash(NO_DASH);
  }

  function refit(fresh = false) {
    fit();
    tokens.reset(vp, dpr, teams, fresh);
    stale.back = stale.tokens = true;
    defenseOf = null;
  }

  // Draws everything that is under the players.
  function drawGround(view) {
    const design = view.mode === "design";
    const cam = design ? 0 : crisp(cameraFor(vp, view.scene.ballY) * vp.scale) / vp.scale;
    const nextUnder = design ? (view.ui.movingId ? "dots" : "") : view.reveal ? "zones" : "play";
    if (stale.back || cam !== vp.cam || (under && nextUnder !== under)) {
      vp.cam = cam;
      begin(back);
      paintField(back, vp, los, togo, teams);
      stale.back = false;
      under = "";
    }
    if (nextUnder !== under) {
      begin(back);
      if (nextUnder === "dots") paintDots(back, vp, ballX, los);
      else if (nextUnder === "zones") paintZones(back, vp, view.run, los);
      // Under a running play the drawing never changes, so it is kept with the grass.
      if (!design) {
        paintChalk(back, vp, view.spec, ballX, los, NO_MARKS, FAINT);
        paintBallMarks(back, vp, view.spec, ballX, los, NO_MARKS, FAINT);
      }
      under = nextUnder;
    }
    top.setTransform(1, 0, 0, 1, 0, 0);
    top.drawImage(back.canvas, 0, 0);
    begin(top);
    if (!design) return;
    const layout = createLayout(vp);
    const r = tokenRadius(vp);
    for (const p of view.spec.players) take(layout, screenX(vp, ballX + p.align.dx), screenY(vp, los + p.align.dy), r * 2 + 2);
    paintIssues(layout, view);
    for (const p of view.spec.players) {
      const t = tokenTag(vp, p);
      if (t) drawTag(top, layout, t.text, screenX(vp, ballX + p.align.dx), screenY(vp, los + p.align.dy), { ...t, side: "below", gap: r + 4 });
    }
    paintChalk(top, vp, view.spec, ballX, los, view.ui, 1, layout, r);
    paintBallMarks(top, vp, view.spec, ballX, los, view.ui, 1, layout);
  }

  // One label for each rule broken, over the men it is about.
  function paintIssues(layout, view) {
    if (view.noFlags) return;
    const r = tokenRadius(vp);
    for (const [list, text, back] of [[view.legality.errors, "ILLEGAL", BAD], [view.legality.warnings, "COVERED", WARN]]) {
      for (const e of list || []) {
        const men = view.spec.players.filter((p) => e.playerIds?.includes(p.id));
        if (!men.length) continue;
        // Over the man in the middle of them.
        men.sort((a, b) => a.align.dx - b.align.dx);
        const { dx, dy } = men[men.length >> 1].align;
        drawTag(top, layout, text, screenX(vp, ballX + dx), screenY(vp, los + dy), { color: INK, back, side: "above", gap: r + 8 });
      }
    }
  }

  function flaggedIds(list) {
    const ids = new Set();
    for (const e of list || []) for (const id of e.playerIds || []) ids.add(id);
    return ids;
  }

  function buildOffense(view) {
    const { spec, legality } = view;
    const design = view.mode === "design";
    const reads = passReads(spec);
    const quiet = design && view.noFlags;
    const errors = quiet ? new Set() : design ? flaggedIds(legality.errors) : flaggedIds(penaltyOf ? [penaltyOf] : []);
    const warnings = quiet ? errors : design ? flaggedIds(legality.warnings) : errors;
    offense = spec.players.map((p) =>
      tokens.offense(p, {
        design,
        eligible: design && !!legality.playerStatus[p.id]?.eligible,
        issue: errors.has(p.id) ? "error" : warnings.has(p.id) ? "warn" : "",
        read: spec.assignments[p.id]?.role === "route" ? reads.indexOf(p.id) + 1 : 0,
      })
    );
    order = spec.players.map((_, i) => i).sort((a, b) => (spec.players[a].pos === "OL" ? 0 : 1) - (spec.players[b].pos === "OL" ? 0 : 1));
  }

  function buildDefense(men, ghost) {
    defense = men.map((d) => tokens.defense(d.role, ghost));
    defenseOf = men;
  }

  const crisp = (v) => Math.round(v * dpr) / dpr;

  // Where a player is drawn now: on his spot, or on the short slide to it.
  function drawnAt(p, now) {
    const x = screenX(vp, ballX + p.align.dx);
    const y = screenY(vp, los + p.align.dy);
    if (glide.id !== p.id) return [crisp(x), crisp(y), false];
    const t = (now - glide.start) / GLIDE_MS;
    if (t >= 1) {
      glide.id = null;
      return [crisp(x), crisp(y), false];
    }
    const left = (1 - t) * (1 - t) * (1 - t);
    return [x + (glide.fromX - x) * left, y + (glide.fromY - y) * left, true];
  }

  // Called just before a player's spot changes, so the slide starts from where
  // he is drawn.
  function startGlide(p, now) {
    if (calm.matches) return;
    const [x, y] = drawnAt(p, now);
    glide.id = p.id;
    glide.fromX = x;
    glide.fromY = y;
    glide.start = now;
  }

  function drawSpotMark(c, p) {
    const x = crisp(screenX(vp, ballX + p.align.dx));
    const y = crisp(screenY(vp, los + p.align.dy));
    c.strokeStyle = "rgba(255, 212, 0, 0.45)";
    c.lineWidth = 1;
    c.beginPath();
    c.moveTo(screenX(vp, ballX - 25), y);
    c.lineTo(screenX(vp, ballX + 25), y);
    c.moveTo(x, screenY(vp, los + 2.6));
    c.lineTo(x, screenY(vp, los - 11.6));
    c.stroke();
    const h = Math.max(vp.scale * 0.78, tokenRadius(vp) + 5);
    const arm = h * 0.5;
    c.strokeStyle = ACCENT;
    c.lineWidth = 2.4;
    c.beginPath();
    for (const sx of [-1, 1]) {
      for (const sy of [-1, 1]) {
        c.moveTo(x + sx * h, y + sy * (h - arm));
        c.lineTo(x + sx * h, y + sy * h);
        c.lineTo(x + sx * (h - arm), y + sy * h);
      }
    }
    c.stroke();
  }

  function drawReadout(c, p, touch) {
    const x = screenX(vp, ballX + p.align.dx);
    const y = screenY(vp, los + p.align.dy);
    const text = `${p.label}  ${describeSpot(p.align.dx, p.align.dy)}`;
    c.font = `700 15px ${FONT}`;
    const w = c.measureText(text).width + 22;
    const bx = Math.max(6, Math.min(vp.W - w - 6, x - w / 2));
    const by = Math.max(6, y - (touch ? 84 : 56));
    c.fillStyle = "rgba(11,13,17,0.94)";
    c.fillRect(bx, by, w, 26);
    c.fillStyle = ACCENT;
    c.fillRect(bx, by, 4, 26);
    c.fillStyle = PAPER;
    c.textAlign = "center";
    c.textBaseline = "middle";
    c.fillText(text, bx + w / 2 + 2, by + 13.5);
  }

  function drawPen(c, view) {
    const { pen } = view.ui;
    const from = pen.from;
    c.strokeStyle = "rgba(255, 255, 255, 0.7)";
    c.lineWidth = 2;
    c.setLineDash(PEN_DASH);
    c.beginPath();
    c.moveTo(screenX(vp, ballX + from.dx), screenY(vp, los + from.dy));
    c.lineTo(pen.x, pen.y);
    c.stroke();
    c.setLineDash(NO_DASH);
  }

  // The defenders the play reads, each once.
  const readMen = (spec, men) => (spec.playType !== "run" ? [] : [...new Set(stepsOf(spec).before.filter((s) => s.read).map((s) => findRead(men, s.read)))].filter(Boolean));

  function drawDesign(c, view, now) {
    const { spec, ui } = view;
    const shell = view.shell?.defense || null;
    if (shell && !view.showShell) {
      if (defenseOf !== shell) buildDefense(shell, true);
      for (const d of readMen(spec, shell)) tokens.draw(c, defense[shell.indexOf(d)], crisp(screenX(vp, d.x)), crisp(screenY(vp, d.y)));
    } else if (shell) {
      if (defenseOf !== shell) buildDefense(shell, true);
      shell.forEach((d, i) => tokens.draw(c, defense[i], crisp(screenX(vp, d.x)), crisp(screenY(vp, d.y))));
    }
    if (shell) for (const d of readMen(spec, shell)) drawReadMan(c, vp, screenX(vp, d.x), screenY(vp, d.y));
    const moving = ui.movingId ? spec.players.find((p) => p.id === ui.movingId) : null;
    if (moving) drawSpotMark(c, moving);
    if (ui.pen) drawPen(c, view);

    let more = false;
    let top = -1;
    for (const i of order) {
      const p = spec.players[i];
      if (p.id === ui.selectedId) {
        top = i;
        continue;
      }
      const [x, y, sliding] = drawnAt(p, now);
      more = more || sliding;
      tokens.draw(c, offense[i], x, y);
    }
    if (top >= 0) {
      const p = spec.players[top];
      const [x, y, sliding] = drawnAt(p, now);
      more = more || sliding;
      tokens.draw(c, offense[top], x, y);
      const r = p.pos === "OL" && !p.reportedEligible ? lineSize(vp) * 0.66 : tokenRadius(vp) + 2.5;
      ring(c, x, y, r + 1.5, INK, 4.5);
      ring(c, x, y, r + 1.5, ACCENT, 2.6);
    }
    if (moving) drawReadout(c, moving, ui.touch);
    return more;
  }

  // Where the ball went once it was caught or handed off.
  function trailFor(run) {
    const out = [];
    const res = run.result;
    if (!res || res.turnover || !["complete", "run", "scramble"].includes(res.kind)) return out;
    for (let i = run.tape.length - 1; i >= 0; i--) {
      const f = run.tape[i];
      if (f.ball.state !== "carried" && !(f.phase === "dead" && f.carrier)) break;
      out.push(f.ball);
    }
    return out;
  }

  function drawEnd(c, view, now) {
    const { run, scene } = view;
    if (view.mode !== "replay" || scene.phase !== "dead") return false;
    if (trailOf !== run) {
      trail = trailFor(run);
      trailOf = run;
    }
    if (trail.length > 1) {
      c.strokeStyle = "rgba(255, 212, 0, 0.7)";
      c.lineWidth = 3;
      c.lineCap = c.lineJoin = "round";
      c.beginPath();
      for (let i = 0; i < trail.length; i += 2) c.lineTo(screenX(vp, trail[i].x), screenY(vp, trail[i].y));
      c.stroke();
    }
    if (burstAt < 0) return false;
    const t = (now - burstAt) / BURST_MS;
    if (t >= 1 || t < 0) {
      burstAt = -1;
      return false;
    }
    const ease = 1 - (1 - t) ** 3;
    c.globalAlpha = 1 - t;
    const color = run.result?.td ? GOOD : BAD;
    const x = screenX(vp, scene.ballX);
    const y = screenY(vp, scene.ballY);
    ring(c, x, y, tokenRadius(vp) + 6 + ease * 46, color, 4 - ease * 2.5);
    ring(c, x, y, tokenRadius(vp) + 2 + ease * 26, PAPER, 2);
    c.globalAlpha = 1;
    return true;
  }

  function drawPlay(c, view, now) {
    const { run, scene, spec } = view;
    const n = run.offense.length;
    if (defenseOf !== run.defense) buildDefense(run.defense, false);
    if (view.reveal) {
      if (linksOf !== run) {
        links = linkReveal(run);
        linksOf = run;
      }
      drawLinks(c, vp, links, scene, los, coverageOver(run, scene));
    }
    const more = drawEnd(c, view, now);
    if (scene.phase === "live" && Number.isFinite(scene.eyes)) {
      const qb = Math.max(0, spec.players.findIndex((p) => p.id === spec.ballGraph?.snapTo));
      drawEyes(c, vp, scene.x[qb], scene.y[qb], scene.eyes);
    }
    for (let i = n; i < scene.count; i++) tokens.draw(c, defense[i - n], screenX(vp, scene.x[i]), screenY(vp, scene.y[i]));
    if (readsOf !== run) {
      readIdx = readMen(spec, run.defense).map((d) => n + run.defense.indexOf(d));
      readsOf = run;
    }
    if (scene.phase === "presnap" || (scene.phase === "live" && !scene.carrier) || (scene.phase === "live" && run.way && scene.carrier === run.qb.id)) for (const i of readIdx) drawReadMan(c, vp, screenX(vp, scene.x[i]), screenY(vp, scene.y[i]));
    for (const i of order) {
      const x = screenX(vp, scene.x[i]);
      const y = screenY(vp, scene.y[i]);
      tokens.draw(c, offense[i], x, y);
      const { id } = run.offense[i];
      if (id === scene.carrier) ring(c, x, y, tokenRadius(vp) + 3.5, ACCENT, 2.8);
      else if (id === scene.activeReadId && scene.phase === "live") drawActiveRead(c, x, y, tokenRadius(vp) + 4);
    }
    drawBall(c, vp, scene);
    if (scene.penalty) drawFlag(c, vp, ballX, los, scene.penalty);
    return more;
  }

  // Paints whatever has changed. Returns true while something is still sliding.
  function draw(view, now) {
    const design = view.mode === "design";
    const penalty = design ? null : view.scene.penalty;
    if (penalty !== penaltyOf) {
      penaltyOf = penalty;
      stale.tokens = true;
    }
    if (stale.tokens) {
      buildOffense(view);
      stale.tokens = false;
    }
    drawGround(view);
    if (design) return drawDesign(top, view, now);
    return drawPlay(top, view, now);
  }

  return {
    vp,
    resize,
    draw,
    startGlide,
    specChanged() {
      stale.tokens = true;
    },
    runChanged() {
      // A press can land before the next frame, and is read with this view.
      vp.cam = 0;
      stale.back = stale.tokens = true;
      linksOf = trailOf = null;
      burstAt = -1;
    },
    // A short burst around the ball for a touchdown or a turnover.
    burst(now) {
      if (!calm.matches) burstAt = now;
    },
    // Fits the view to a play. `grow` only ever makes room, so the board holds
    // still while a play is being edited.
    frame(spec, { wide = false, grow = false, keep = false } = {}) {
      const next = { ...extentOf(spec), wide };
      if (grow && extent && extent.wide === wide) {
        if (close.zoom > 1 && !away) {
          extent.ahead = Math.max(next.ahead, extent.ahead);
          extent.back = Math.max(next.back, extent.back);
          return false;
        }
        const roomy = los + next.ahead <= vp.yMax - 1 && los - next.back >= vp.yMin + 0.5;
        if (roomy) return false;
        next.ahead = Math.max(next.ahead, extent.ahead);
        next.back = Math.max(next.back, extent.back);
      }
      const { scale, yMin, yMax } = vp;
      extent = next;
      if (!grow && !keep) close.zoom = 1;
      fit();
      if (vp.scale === scale && vp.yMin === yMin && vp.yMax === yMax) return false;
      refit();
      return true;
    },
    zoom: () => (away ? 1 : close.zoom),
    // A running play is watched whole. The close-up comes back afterwards.
    stepBack(on) {
      if (away === on) return;
      away = on;
      if (close.zoom > 1) refit();
    },
    // Closes in around a point of the field, or goes back out at 1.
    zoomTo(zoom, x, y) {
      close.zoom = Math.max(1, Math.min(MOST_ZOOM, zoom));
      close.x = x;
      close.y = y;
      refit();
      // Kept where the view really is, so panning back starts at once.
      close.x = (vp.W / 2 - vp.ox) / vp.scale;
      close.y = (vp.yMin + vp.yMax) / 2;
    },
    fontsReady() {
      refit(true);
    },
    setSpot(next) {
      const colors = next.teams || LAB_TEAMS;
      if (next.ballX === ballX && next.los === los && next.togo === togo && colors === teams) return;
      ballX = next.ballX;
      los = next.los;
      togo = next.togo;
      teams = colors;
      vp.cam = 0;
      refit();
      linksOf = readsOf = null;
    },
    routeStart(spec, player) {
      const motion = motionOf(spec, player.id);
      return motion ? motion.path[motion.path.length - 1] : player.align;
    },
  };
}
