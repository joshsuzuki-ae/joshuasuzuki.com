// The board is four stacked canvases, so that moving a player or playing a
// frame redraws the players and leaves the grass and the chalk alone:
//   field  the whole field, painted once for each size
//   under  the dots a player can stand on, or the zones after a play
//   chalk  the drawn play
//   top    players, ball and pointer marks
// On a long gain the first three are slid down the screen as they are.
import { cameraFor, createViewport, fitViewport, screenX, screenY, wholeField } from "./viewport.js";
import { paintDots, paintField } from "./field.js";
import { motionOf, paintChalk, passReads } from "./chalk.js";
import { createTokenSheet, drawBall, drawEyes, drawFlag, drawLinks, lineSize, linkReveal, paintZones, ring, tokenRadius } from "./tokens.js";
import { describeSpot } from "../app/grid.js";

const GLIDE_MS = 70;
const TOKENS_PER_FRAME = 24;
const MAX_FIELD_PX = 4096;
const ACCENT = "#38bdf8";
const NO_DASH = [];
const PEN_DASH = [6, 6];

export function createBoard(canvases, { ballX, los, togo }) {
  const vp = createViewport(los);
  const ctx = {
    field: canvases.field.getContext("2d", { alpha: false }),
    under: canvases.under.getContext("2d"),
    chalk: canvases.chalk.getContext("2d"),
    top: canvases.top.getContext("2d"),
  };
  const sheet = createTokenSheet();
  const calm = window.matchMedia("(prefers-reduced-motion: reduce)");
  const stale = { field: true, chalk: true, tokens: true };
  const glide = { id: null, fromX: 0, fromY: 0, start: 0 };
  let dpr = 1;
  let underKind = "";
  let offense = [];
  let order = [];
  let defense = [];
  let defenseOf = null;
  let penaltyOf = null;
  let links = [];
  let linksOf = null;

  function resize(W, H, nextDpr) {
    if (vp.W === W && vp.H === H && dpr === nextDpr) return false;
    dpr = nextDpr;
    fitViewport(vp, W, H, los);
    for (const c of [canvases.under, canvases.chalk, canvases.top]) {
      c.width = Math.round(W * dpr);
      c.height = Math.round(H * dpr);
      c.style.width = `${W}px`;
      c.style.height = `${H}px`;
    }
    sheet.reset(vp, dpr);
    stale.field = stale.chalk = stale.tokens = true;
    underKind = "";
    defenseOf = null;
    return true;
  }

  function setCamera(cam) {
    if (cam === vp.cam) return;
    vp.cam = cam;
    const slide = cam ? `translate3d(0, ${crisp(cam * vp.scale)}px, 0)` : "";
    for (const c of [canvases.field, canvases.under, canvases.chalk]) c.style.transform = slide;
  }

  function paintGround() {
    const whole = wholeField(vp);
    const sharp = Math.min(dpr, MAX_FIELD_PX / whole.H);
    canvases.field.width = Math.round(whole.W * sharp);
    canvases.field.height = Math.round(whole.H * sharp);
    canvases.field.style.width = `${whole.W}px`;
    canvases.field.style.height = `${whole.H}px`;
    canvases.field.style.top = `${screenY(vp, whole.yMax)}px`;
    ctx.field.setTransform(sharp, 0, 0, sharp, 0, 0);
    paintField(ctx.field, whole, los, togo);
  }

  function begin(c) {
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, canvases.top.width, canvases.top.height);
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.globalAlpha = 1;
    c.setLineDash(NO_DASH);
  }

  function paintUnder(kind, view) {
    if (underKind === kind) return;
    underKind = kind;
    setCamera(0);
    begin(ctx.under);
    if (kind === "dots") paintDots(ctx.under, vp, ballX, los);
    else paintZones(ctx.under, vp, view.run, los);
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
    const errors = design ? flaggedIds(legality.errors) : flaggedIds(penaltyOf ? [penaltyOf] : []);
    const warnings = design ? flaggedIds(legality.warnings) : errors;
    offense = spec.players.map((p) =>
      sheet.offense(p, {
        design,
        eligible: design && !!legality.playerStatus[p.id]?.eligible,
        issue: errors.has(p.id) ? "error" : warnings.has(p.id) ? "warn" : "",
        read: spec.assignments[p.id]?.role === "route" ? reads.indexOf(p.id) + 1 : 0,
      })
    );
    order = spec.players.map((_, i) => i).sort((a, b) => (spec.players[a].pos === "OL" ? 0 : 1) - (spec.players[b].pos === "OL" ? 0 : 1));
  }

  function buildDefense(men, ghost) {
    defense = men.map((d) => sheet.defense(d.role, ghost));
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
    c.strokeStyle = "rgba(56, 189, 248, 0.5)";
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
    c.font = "700 12px system-ui, -apple-system, sans-serif";
    const w = c.measureText(text).width + 18;
    const bx = Math.max(6, Math.min(vp.W - w - 6, x - w / 2));
    const by = Math.max(6, y - (touch ? 84 : 56));
    c.fillStyle = "rgba(9,14,22,0.94)";
    c.strokeStyle = ACCENT;
    c.lineWidth = 1.2;
    c.beginPath();
    c.roundRect(bx, by, w, 24, 7);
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

  function drawDesign(c, view, now) {
    const { spec, ui } = view;
    const shell = view.shell?.defense || null;
    if (shell) {
      if (defenseOf !== shell) buildDefense(shell, true);
      shell.forEach((d, i) => sheet.draw(c, defense[i], crisp(screenX(vp, d.x)), crisp(screenY(vp, d.y))));
    }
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
      sheet.draw(c, offense[i], x, y);
    }
    if (top >= 0) {
      const p = spec.players[top];
      const [x, y, sliding] = drawnAt(p, now);
      more = more || sliding;
      sheet.draw(c, offense[top], x, y);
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
    if (scene.phase === "live" && Number.isFinite(scene.eyes)) {
      const qb = Math.max(0, spec.players.findIndex((p) => p.id === spec.ballGraph?.snapTo));
      drawEyes(c, vp, scene.x[qb], scene.y[qb], scene.eyes);
    }
    for (let i = n; i < scene.count; i++) sheet.draw(c, defense[i - n], screenX(vp, scene.x[i]), screenY(vp, scene.y[i]));
    for (const i of order) {
      const x = screenX(vp, scene.x[i]);
      const y = screenY(vp, scene.y[i]);
      sheet.draw(c, offense[i], x, y);
      const { id } = run.offense[i];
      if (id === scene.carrier || id === scene.activeReadId) ring(c, x, y, tokenRadius(vp) + 3.5, "#ffffff", 2.4);
    }
    drawBall(c, vp, scene);
    if (scene.penalty) drawFlag(c, vp, ballX, los, scene.penalty);
  }

  // Paints whatever has changed. Returns true while something is still sliding.
  function draw(view, now) {
    const design = view.mode === "design";
    if (stale.field || stale.chalk) setCamera(0);
    if (stale.field) {
      paintGround();
      stale.field = false;
    }
    const penalty = design ? null : view.scene.penalty;
    if (penalty !== penaltyOf) {
      penaltyOf = penalty;
      stale.tokens = true;
    }
    if (sheet.room() < TOKENS_PER_FRAME) {
      sheet.reset(vp, dpr);
      stale.tokens = true;
      defenseOf = null;
    }
    if (stale.tokens) {
      buildOffense(view);
      stale.tokens = false;
    }
    if (stale.chalk) {
      begin(ctx.chalk);
      paintChalk(ctx.chalk, vp, view.spec, ballX, los, design ? view.ui : { selectedId: null, vertex: null, armed: null });
      stale.chalk = false;
    }
    if (design && view.ui.movingId) paintUnder("dots", view);
    else if (view.reveal) paintUnder("zones", view);
    setCamera(design ? 0 : cameraFor(vp, view.scene.ballY));
    begin(ctx.top);
    if (design) return drawDesign(ctx.top, view, now);
    drawPlay(ctx.top, view);
    return false;
  }

  return {
    vp,
    resize,
    draw,
    startGlide,
    specChanged() {
      stale.chalk = stale.tokens = true;
    },
    chalkChanged() {
      stale.chalk = true;
    },
    // The zones belong to one run, so the next one has to paint its own.
    runChanged() {
      stale.chalk = stale.tokens = true;
      linksOf = null;
      if (underKind === "zones") underKind = "";
      setCamera(0);
    },
    routeStart(spec, player) {
      const motion = motionOf(spec, player.id);
      return motion ? motion.path[motion.path.length - 1] : player.align;
    },
  };
}
