// The board is one canvas. The grass, with the dots a player can stand on or the
// zones after a play, is kept in a picture off the page (`back`). A frame copies
// that picture and draws the play and the players on it.
import { cameraFor, createViewport, fitViewport, screenX, screenY } from "./viewport.js";
import { paintDots, paintField } from "./field.js";
import { findRead, stepsOf } from "../sim/ball-steps.js";
import { FACE, motionOf, paintChalk, passReads, routesRun } from "./chalk.js";
import { paintBallMarks } from "./ball-marks.js";
import { createTokens, drawBall, drawEyes, drawFlag, drawLinks, drawReadMan, drawSpots, drawTrails, lineSize, linkReveal, paintZones, ring, spotsOf, tokenRadius } from "./tokens.js";
import { describeSpot } from "../app/grid.js";

const GLIDE_MS = 70;
const FAINT = 0.3;
const ACCENT = "#ffd400";
const NO_DASH = [];
const PEN_DASH = [6, 6];
const NO_MARKS = { selectedId: null, vertex: null, armed: null, pitching: false, pitch: null, asLast: true };

export function createBoard(canvas, { ballX, los, togo }) {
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
  let chalkOf = null;
  let spots = [];
  let spotsOfRun = null;
  let linemen = [];

  function resize(W, H, nextDpr) {
    if (vp.W === W && vp.H === H && dpr === nextDpr) return false;
    dpr = nextDpr;
    fitViewport(vp, W, H, los);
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

  // Draws everything that is under the players.
  function drawGround(view) {
    const design = view.mode === "design";
    const cam = design ? 0 : crisp(cameraFor(vp, view.scene.ballY) * vp.scale) / vp.scale;
    const nextUnder = design ? (view.ui.movingId ? "dots" : "") : view.reveal ? "zones" : "play";
    if (stale.back || cam !== vp.cam || (under && nextUnder !== under) || (!design && chalkOf !== view.spec)) {
      vp.cam = cam;
      begin(back);
      paintField(back, vp, los, togo);
      stale.back = false;
      under = "";
    }
    if (nextUnder !== under) {
      begin(back);
      if (nextUnder === "dots") paintDots(back, vp, ballX, los);
      else {
        // Under a running play the drawn one stays faint and still, so it is kept too.
        if (nextUnder === "zones") paintZones(back, vp, view.run, los);
        begin(back);
        paintChalk(back, vp, view.spec, ballX, los, NO_MARKS, FAINT);
        paintBallMarks(back, vp, view.spec, ballX, los, NO_MARKS, FAINT);
        chalkOf = view.spec;
      }
      under = nextUnder;
    }
    top.setTransform(1, 0, 0, 1, 0, 0);
    top.drawImage(back.canvas, 0, 0);
    begin(top);
    if (!design) return;
    paintChalk(top, vp, view.spec, ballX, los, view.ui, 1);
    paintBallMarks(top, vp, view.spec, ballX, los, view.ui, 1);
  }

  function flaggedIds(list) {
    const ids = new Set();
    for (const e of list || []) for (const id of e.playerIds || []) ids.add(id);
    return ids;
  }

  function buildOffense(view) {
    const { spec, legality } = view;
    const design = view.mode === "design";
    const only = routesRun(spec);
    const reads = only || !design ? [] : passReads(spec);
    linemen = spec.players.map((p) => p.pos === "OL" && !p.reportedEligible);
    const errors = design ? flaggedIds(legality.errors) : flaggedIds(penaltyOf ? [penaltyOf] : []);
    const warnings = design ? flaggedIds(legality.warnings) : errors;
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
    c.strokeStyle = "rgba(255, 212, 0, 0.4)";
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
    c.font = `700 14px ${FACE}`;
    const w = c.measureText(text).width + 18;
    const bx = Math.max(6, Math.min(vp.W - w - 6, x - w / 2));
    const by = Math.max(6, y - (touch ? 84 : 56));
    c.fillStyle = "rgba(7,9,12,0.95)";
    c.strokeStyle = ACCENT;
    c.lineWidth = 1.2;
    c.beginPath();
    c.rect(bx, by, w, 24);
    c.fill();
    c.stroke();
    c.fillStyle = "#f8fafc";
    c.textAlign = "center";
    c.textBaseline = "middle";
    c.fillText(text, bx + w / 2, by + 12.5);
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
  const readMen = (spec, men) => [...new Set(stepsOf(spec).before.filter((s) => s.read).map((s) => findRead(men, s.read)))].filter(Boolean);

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
      ring(c, x, y, r + 1, "#ffffff", 2.4);
    }
    if (moving) drawReadout(c, moving, ui.touch);
    return more;
  }

  function drawPlay(c, view) {
    const { run, scene, spec } = view;
    const n = run.offense.length;
    if (defenseOf !== run.defense) buildDefense(run.defense, false);
    if (view.reveal) {
      if (linksOf !== run) {
        links = linkReveal(run);
        linksOf = run;
      }
      drawLinks(c, vp, links, scene, los);
    }
    const upTo = Math.min(run.tape.length - 1, Math.max(0, Math.floor(view.at ?? run.tape.length - 1)));
    if (upTo > 0) drawTrails(c, vp, run.tape, upTo, scene, n, linemen);
    if (view.mode === "replay") {
      if (spotsOfRun !== run) {
        spots = spotsOf(run);
        spotsOfRun = run;
      }
      drawSpots(c, vp, spots, upTo);
    }
    if (scene.phase === "live" && Number.isFinite(scene.eyes)) {
      const qb = Math.max(0, spec.players.findIndex((p) => p.id === spec.ballGraph?.snapTo));
      drawEyes(c, vp, scene.x[qb], scene.y[qb], scene.eyes);
    }
    for (let i = n; i < scene.count; i++) tokens.draw(c, defense[i - n], screenX(vp, scene.x[i]), screenY(vp, scene.y[i]));
    if (readsOf !== run) {
      readIdx = readMen(spec, run.defense).map((d) => n + run.defense.indexOf(d));
      readsOf = run;
    }
    for (const i of readIdx) drawReadMan(c, vp, screenX(vp, scene.x[i]), screenY(vp, scene.y[i]));
    for (const i of order) {
      const x = screenX(vp, scene.x[i]);
      const y = screenY(vp, scene.y[i]);
      tokens.draw(c, offense[i], x, y);
      const { id } = run.offense[i];
      if (id === scene.carrier || id === scene.activeReadId) ring(c, x, y, tokenRadius(vp) + 3.5, "#ffffff", 2.4);
    }
    drawBall(c, vp, scene);
    if (scene.penalty) drawFlag(c, vp, ballX, los, scene.penalty);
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
    drawPlay(top, view);
    return false;
  }

  return {
    vp,
    resize,
    draw,
    startGlide,
    specChanged() {
      stale.tokens = true;
      chalkOf = null;
    },
    // The type has loaded: everything with words on it is drawn again.
    fontsChanged() {
      tokens.reset(vp, dpr);
      stale.back = stale.tokens = true;
      defenseOf = null;
    },
    runChanged() {
      // A press can land before the next frame, and is read with this view.
      if (vp.cam !== 0 || under) stale.back = true;
      vp.cam = 0;
      stale.tokens = true;
      linksOf = null;
    },
    routeStart(spec, player) {
      const motion = motionOf(spec, player.id);
      return motion ? motion.path[motion.path.length - 1] : player.align;
    },
  };
}
