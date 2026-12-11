import * as THREE from "../vendor/three.module.min.js";
import { FIELD_WIDTH } from "../../js/sim/field.js";
import { seen, memoryFade } from "../../js/sim/vision.js";
import { TEX, PALETTES, paintField } from "../shared/field-paint.js";
import { createFigures, gaitPhase } from "../shared/figures3d.js";
import { poseFor, solve, buildOf, ballInHands } from "../shared/rig.js";
import { framePoints, safeArea } from "../shared/cam.js";
import { readColor, clipDepth } from "../shared/stage3d.js";

// Direction C, "Film Room": the look of coaches' tape. A long lens from high
// in the end zone flattens the field (drawn here as a true orthographic
// view, so a deep safety is as big as a guard), the light is flat and even,
// and there is nothing in the picture but the field and the 22.
//
// It runs on Canvas 2D. The players are sprites: the same 3D bodies the
// other two looks use, rendered once per pose and facing into a sprite
// sheet, then composited. In this prototype the sheet is filled on demand
// by a small offscreen WebGL pass; a shipped version would load it
// pre-rendered and need no WebGL at all.

const CELL = 160;
const SPAN = 3.5;
const BAKE = CELL / SPAN;
const ZC = 1.05;
const FACINGS = 24;
const PAGE = 2048;
const PER_ROW = Math.floor(PAGE / CELL);
const PAGES = 3;
const GHOST_UNI = { jersey: "#aeb6c2", pants: "#aeb6c2", socks: "#aeb6c2", helmet: "#aeb6c2", stripe: "#aeb6c2", mask: "#aeb6c2", skin: "#aeb6c2", shoe: "#aeb6c2", glove: "#aeb6c2" };
const SHORT = { LE: "DE", RE: "DE", LDT: "DT", RDT: "DT", LCB: "CB", RCB: "CB", NB: "NB", FS: "FS", SS: "SS", MIKE: "M", WILL: "W", SAM: "S", DIME: "DB" };

const q = (v, step) => Math.round(v / step) * step;

// Snap a pose to a coarse grid so the same sprite serves many frames.
function quantize(o) {
  const r = { ...o };
  r.pelvisF = q(o.pelvisF, 0.06);
  r.pelvisZ = q(o.pelvisZ, 0.05);
  r.pitch = q(o.pitch, 0.12);
  r.twist = q(o.twist, 0.25);
  r.headPitch = q(o.headPitch, 0.2);
  r.headYaw = q(o.headYaw, 0.4);
  r.fall = q(o.fall, 0.36);
  r.feet = o.feet.map((f) => [q(f[0], 0.09), q(f[1], 0.09), q(f[2], 0.07)]);
  r.hands = o.hands.map((h) => (h ? [q(h[0], 0.11), q(h[1], 0.11), q(h[2], 0.13)] : null));
  return r;
}

const poseKey = (o) => `${o.pelvisF.toFixed(2)},${o.pelvisZ.toFixed(2)},${o.pitch.toFixed(2)},${o.twist.toFixed(2)},${o.headPitch.toFixed(1)},${o.headYaw.toFixed(1)},${o.fall.toFixed(2)}|${o.feet.map((f) => f.map((v) => v.toFixed(2)).join(",")).join(";")}|${o.hands.map((h) => (h ? h.map((v) => v.toFixed(2)).join(",") : "-")).join(";")}`;

function createBakery(elev) {
  const canvas = document.createElement("canvas");
  canvas.width = CELL;
  canvas.height = CELL;
  const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, premultipliedAlpha: true });
  renderer.setClearColor(0x000000, 0);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.NoToneMapping;
  const scene = new THREE.Scene();
  const cam = new THREE.OrthographicCamera(-SPAN / 2, SPAN / 2, SPAN / 2, -SPAN / 2, 1, 80);
  cam.up.set(0, 0, 1);
  cam.position.set(0, -Math.cos(elev) * 30, ZC + Math.sin(elev) * 30);
  cam.lookAt(0, 0, ZC);
  // Flat, even, overcast light: soft from above, a touch more from the
  // camera's left.
  scene.add(new THREE.HemisphereLight(0xffffff, 0x8f9a86, 2.1));
  const key = new THREE.DirectionalLight(0xffffff, 1.5);
  key.position.set(-6, -7, 12);
  scene.add(key);
  const part = (o) => new THREE.MeshStandardMaterial(o);
  const figs = createFigures({
    capacity: 1,
    numbers: false,
    shadows: false,
    materials: { body: part({ vertexColors: true, roughness: 0.85 }), helmet: part({ roughness: 0.3, side: THREE.DoubleSide }), stripe: part({ roughness: 0.4 }), mask: part({ roughness: 0.5, metalness: 0.2 }), skin: part({ roughness: 0.65 }), shoe: part({ roughness: 0.5 }) },
  });
  scene.add(figs.group);
  const pages = [];
  const cache = new Map();
  let baked = 0;
  let bakeMs = 0;
  function slot() {
    let pg = pages[pages.length - 1];
    if (!pg || pg.used >= PER_ROW * PER_ROW) {
      if (pages.length >= PAGES) {
        // Recycle the oldest page.
        pg = pages.shift();
        for (const [k, v] of cache) if (v.page === pg) cache.delete(k);
        pg.ctx.clearRect(0, 0, PAGE, PAGE);
        pg.used = 0;
      } else {
        const c = document.createElement("canvas");
        c.width = PAGE;
        c.height = PAGE;
        pg = { canvas: c, ctx: c.getContext("2d"), used: 0 };
      }
      pages.push(pg);
    }
    const i = pg.used++;
    return { page: pg, x: (i % PER_ROW) * CELL, y: Math.floor(i / PER_ROW) * CELL };
  }
  return {
    get(p, uni, uniKey, build, o) {
      const fi = ((Math.round((p.facing / (Math.PI * 2)) * FACINGS) % FACINGS) + FACINGS) % FACINGS;
      const qo = quantize(o);
      const key = `${uniKey}|${p.id}|${fi}|${poseKey(qo)}`;
      let s = cache.get(key);
      if (s) return s;
      const t0 = performance.now();
      const fake = { id: p.id, pos: p.pos, side: p.side, num: p.num, x: 0, y: 0, vx: 0, vy: 0, facing: (fi / FACINGS) * Math.PI * 2, down: 0 };
      figs.update([{ p: fake, uni, build, pose: qo }], { scale: 1 });
      renderer.render(scene, cam);
      s = slot();
      s.page.ctx.drawImage(canvas, s.x, s.y);
      cache.set(key, s);
      baked++;
      bakeMs += performance.now() - t0;
      return s;
    },
    // `bakeMs` is time spent filling the sheet: a shipped build loads it
    // pre-rendered and never pays this.
    stats: () => ({ sprites: cache.size, pages: pages.length, baked, bakeMs: Math.round(bakeMs) }),
    dispose() {
      renderer.dispose();
      renderer.forceContextLoss();
    },
  };
}

function tag(g, x, y, o) {
  const h = 18;
  g.font = '600 12px "IBM Plex Mono", ui-monospace, Menlo, monospace';
  const text = `${o.text}${o.hot ? "*" : ""}`;
  const tw = g.measureText(text).width;
  const w = h + tw + 12;
  let top = y - h - 7;
  for (let tries = 0; tries < 4; tries++) {
    const hit = o.placed.find((b) => x - w / 2 < b.x2 && x + w / 2 > b.x1 && top < b.y2 && top + h > b.y1);
    if (!hit) break;
    top = hit.y1 - h - 2;
  }
  o.placed.push({ x1: x - w / 2, x2: x + w / 2, y1: top, y2: top + h });
  g.globalAlpha = o.dim ? 0.55 : 1;
  g.fillStyle = "#f4efe2";
  g.fillRect(x - w / 2, top, w, h);
  g.fillStyle = o.color;
  g.fillRect(x - w / 2, top, h, h);
  g.fillStyle = "#fff";
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.fillText(String(o.num), x - w / 2 + h / 2, top + h / 2 + 0.5);
  g.fillStyle = "#1c1d1f";
  g.textAlign = "left";
  g.fillText(text, x - w / 2 + h + 6, top + h / 2 + 0.5);
  g.strokeStyle = "rgba(244,239,226,0.8)";
  g.lineWidth = 1;
  g.beginPath();
  g.moveTo(x, top + h);
  g.lineTo(x, y);
  g.stroke();
  g.globalAlpha = 1;
}

export async function create(host) {
  const canvas = document.createElement("canvas");
  host.append(canvas);
  const g = canvas.getContext("2d", { alpha: false });
  let W = 1;
  let H = 1;
  let dpr = 1;
  let bakery = null;
  let bakeryElev = 0;
  // The field, painted once, with smaller copies for small screens.
  const mips = [];
  let fieldKey = "";
  const cam = {};
  let lastT = 0;
  const gait = new WeakMap();
  const phaseOf = (p) => {
    let a = gait.get(p);
    if (!a) {
      a = { ph: gaitPhase(p), x: p.x, y: p.y };
      gait.set(p, a);
    }
    const d = Math.hypot(p.x - a.x, p.y - a.y);
    const sp = Math.hypot(p.vx, p.vy);
    if (d < 1.2) a.ph += (d * Math.PI * 2) / (1.5 + sp * 0.13);
    a.x = p.x;
    a.y = p.y;
    return a.ph;
  };
  const sceneState = new WeakMap();
  const still = { canvas: null, key: "", last: "" };

  function paint(theme) {
    const base = document.createElement("canvas");
    base.height = 4096;
    base.width = Math.round((4096 * (TEX.x1 - TEX.x0)) / (TEX.y1 - TEX.y0) / 64) * 64;
    paintField(base, { palette: PALETTES.film, home: { primary: theme.home.primary, secondary: theme.home.secondary, label: theme.home.label }, wear: 0.05 });
    mips.length = 0;
    mips.push(base);
    let prev = base;
    for (let i = 0; i < 3; i++) {
      const c = document.createElement("canvas");
      c.width = prev.width >> 1;
      c.height = prev.height >> 1;
      const cg = c.getContext("2d");
      cg.imageSmoothingQuality = "high";
      cg.drawImage(prev, 0, 0, c.width, c.height);
      mips.push(c);
      prev = c;
    }
  }

  function render(view) {
    const s = view.state;
    const theme = view.theme;
    const now = view.now;
    const dt = Math.min(0.1, Math.max(0, now - lastT));
    lastT = now;
    const phone = W < 600;
    const E = phone ? 0.92 : 0.62;
    const sinE = Math.sin(E);
    const cosE = Math.cos(E);
    const figScale = phone ? 1.9 : 1.16;
    if (!bakery || bakeryElev !== E) {
      if (bakery) bakery.dispose();
      bakery = createBakery(E);
      bakeryElev = E;
    }
    const fk = theme.home.abbr;
    if (fk !== fieldKey) {
      fieldKey = fk;
      paint(theme);
    }

    // Camera: orthographic, so fitting is plain arithmetic.
    const safe = safeArea(view, { top: 16, bottom: 16, left: 26, right: 26 });
    const pts = framePoints(view);
    let x0 = Infinity;
    let x1 = -Infinity;
    let y0 = Infinity;
    let y1 = -Infinity;
    for (const [x, y] of pts) {
      x0 = Math.min(x0, x);
      x1 = Math.max(x1, x);
      y0 = Math.min(y0, y);
      y1 = Math.max(y1, y);
    }
    const headZ = 2.25 * figScale;
    const sw = (safe.right - safe.left) * W;
    const sh = (safe.bottom - safe.top) * H;
    const goal = {
      s: Math.max(phone ? 6.5 : 14, Math.min(phone ? 26 : 40, sw / (x1 - x0 + 1.6 * figScale), sh / ((y1 - y0) * sinE + headZ * cosE))),
      x: Math.max(8, Math.min(FIELD_WIDTH - 8, (x0 + x1) / 2)),
      y: (y0 + y1) / 2 + (headZ * cosE) / sinE / 2,
    };
    const k = view.snap || cam.s === undefined ? 1 : 1 - Math.exp(-dt * 3.4);
    for (const key of ["s", "x", "y"]) {
      cam[key] = cam[key] === undefined ? goal[key] : cam[key] + (goal[key] - cam[key]) * k;
      // Settle exactly, so a still shot can be cached.
      if (Math.abs(goal[key] - cam[key]) < 0.004) cam[key] = goal[key];
    }
    const sc = cam.s;
    const ox = ((safe.left + safe.right) / 2) * W;
    const oy = ((safe.top + safe.bottom) / 2) * H;
    const P = (x, y, z = 0) => ({ x: ox + (x - cam.x) * sc, y: oy - ((y - cam.y) * sinE + z * cosE) * sc });

    // The field and the two lines: one affine blit of the painted field.
    // While the shot holds still (the huddle, the line, the pocket) the
    // result is kept and copied back each frame.
    const paintGround = (c) => {
      c.setTransform(dpr, 0, 0, dpr, 0, 0);
      c.fillStyle = "#23262a";
      c.fillRect(0, 0, W, H);
      const ppyFull = mips[0].height / (TEX.y1 - TEX.y0);
      let level = 0;
      while (level < mips.length - 1 && (sc * dpr) / (ppyFull / (1 << level)) < 0.6) level++;
      const tex = mips[level];
      const ppx = tex.width / (TEX.x1 - TEX.x0);
      const ppy = tex.height / (TEX.y1 - TEX.y0);
      const o = P(TEX.x0, TEX.y1);
      c.save();
      c.imageSmoothingQuality = "high";
      c.transform(sc / ppx, 0, 0, (sc * sinE) / ppy, o.x, o.y);
      c.drawImage(tex, 0, 0);
      c.restore();
      const gp = P(0, 0);
      c.save();
      c.transform(sc, 0, 0, -sc * sinE, gp.x, gp.y);
      c.globalAlpha = 0.8;
      c.fillStyle = "#2f6fe0";
      c.fillRect(0, s.los - 0.1, FIELD_WIDTH, 0.2);
      if (s.los + s.togo < 100) {
        c.fillStyle = "#ffd400";
        c.fillRect(0, s.los + s.togo - 0.1, FIELD_WIDTH, 0.2);
      }
      c.restore();
    };
    const shotKey = `${fieldKey}|${canvas.width}|${canvas.height}|${sc}|${cam.x}|${cam.y}|${E}|${s.los}|${s.togo}`;
    if (shotKey !== still.last) {
      // Moving: paint straight to the screen.
      still.last = shotKey;
      still.key = "";
      paintGround(g);
    } else {
      if (still.key !== shotKey) {
        if (!still.canvas) still.canvas = document.createElement("canvas");
        if (still.canvas.width !== canvas.width || still.canvas.height !== canvas.height) {
          still.canvas.width = canvas.width;
          still.canvas.height = canvas.height;
        }
        paintGround(still.canvas.getContext("2d", { alpha: false }));
        still.key = shotKey;
      }
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.drawImage(still.canvas, 0, 0);
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
    }

    // Ground space for everything that lies on the turf.
    const ground = () => {
      const gp = P(0, 0);
      g.transform(sc, 0, 0, -sc * sinE, gp.x, gp.y);
    };

    // Vision: outside the QB's eyes the tape goes dark and grey.
    const vis = view.vision;
    if (vis) {
      const v = vis.v;
      const wedge = (half) => {
        g.moveTo(v.x, v.y);
        for (let i = 0; i <= 18; i++) {
          const a = v.angle - half + (2 * half * i) / 18;
          g.lineTo(v.x + Math.cos(a) * 120, v.y + Math.sin(a) * 120);
        }
        g.closePath();
      };
      g.save();
      ground();
      g.beginPath();
      g.rect(-80, -80, 220, 320);
      wedge(v.periph);
      g.globalCompositeOperation = "saturation";
      g.fillStyle = "rgba(128,128,128,0.85)";
      g.fill("evenodd");
      g.globalCompositeOperation = "source-over";
      g.fillStyle = "rgba(14,16,20,0.5)";
      g.fill("evenodd");
      g.beginPath();
      wedge(v.periph);
      wedge(v.sharp);
      g.fillStyle = "rgba(14,16,20,0.2)";
      g.fill("evenodd");
      g.restore();
    }

    // Art on the turf.
    g.save();
    ground();
    g.lineJoin = "round";
    g.lineCap = "round";
    const path = (pp) => {
      g.beginPath();
      pp.forEach((p, i) => (i ? g.lineTo(p.x, p.y) : g.moveTo(p.x, p.y)));
    };
    const arrow = (a, b, size) => {
      const ang = Math.atan2(b.y - a.y, b.x - a.x);
      g.beginPath();
      g.moveTo(b.x + Math.cos(ang) * size * 0.5, b.y + Math.sin(ang) * size * 0.5);
      g.lineTo(b.x - Math.cos(ang - 0.5) * size, b.y - Math.sin(ang - 0.5) * size);
      g.lineTo(b.x - Math.cos(ang + 0.5) * size, b.y - Math.sin(ang + 0.5) * size);
      g.closePath();
      g.fill();
    };
    if (view.routes) {
      for (const rt of view.routes) {
        if (rt.block) continue;
        const strong = !!rt.readNum;
        const pp = clipDepth([{ x: rt.x, y: rt.y + 0.4 }, ...rt.pts], s.los + 21);
        // Grease pencil on the film: a dark edge under a bright stroke.
        g.setLineDash(rt.check ? [0.7, 0.6] : []);
        path(pp);
        g.strokeStyle = "rgba(20,22,24,0.45)";
        g.lineWidth = strong ? 0.52 : 0.38;
        g.stroke();
        g.strokeStyle = strong ? readColor(rt.readNum) : "rgba(250,247,238,0.92)";
        g.fillStyle = g.strokeStyle;
        g.lineWidth = strong ? 0.34 : 0.22;
        g.stroke();
        g.setLineDash([]);
        if (pp.length > 1) arrow(pp[pp.length - 2], pp[pp.length - 1], strong ? 0.9 : 0.6);
      }
    }
    if ((s.phase === "live" || s.phase === "air") && vis && view.knownRoutes) {
      for (const rt of view.knownRoutes) {
        if (rt.block || !rt.readNum) continue;
        const r = s.byId[rt.id];
        if (!r || r.status === "blocking" || seen(vis.v, r.x, r.y) >= 1) continue;
        g.setLineDash([0.5, 0.5]);
        path([{ x: rt.x, y: rt.y }, ...rt.pts]);
        g.strokeStyle = readColor(rt.readNum);
        g.globalAlpha = 0.45;
        g.lineWidth = 0.18;
        g.stroke();
        g.globalAlpha = 1;
        g.setLineDash([]);
      }
    }
    if (s.phase === "air" && !s.ball.throwaway && s.ball.target) {
      g.beginPath();
      g.arc(s.ball.target.x, s.ball.target.y, 0.85, 0, Math.PI * 2);
      g.strokeStyle = "rgba(255,255,255,0.8)";
      g.lineWidth = 0.14;
      g.stroke();
    }
    if (view.reveal) {
      for (const d of s.defense) {
        const a = d.ai && d.ai.assign;
        if (!a) continue;
        if (a.t === "zone") {
          const z = s.zones && s.zones[a.zone];
          if (!z) continue;
          const deep = z.kind === "deep";
          g.beginPath();
          g.ellipse(z.lx, s.los + z.ld, deep ? 6 : 3.6, deep ? 4 : 2.6, 0, 0, Math.PI * 2);
          g.fillStyle = deep ? "rgba(90,160,255,0.14)" : "rgba(255,190,60,0.16)";
          g.fill();
          g.strokeStyle = deep ? "rgba(90,160,255,0.8)" : "rgba(255,190,60,0.85)";
          g.lineWidth = 0.12;
          g.stroke();
        } else if (a.t === "man" && a.targetId) {
          const r = s.byId[a.targetId];
          if (!r) continue;
          g.setLineDash([0.6, 0.45]);
          path([d, r]);
          g.strokeStyle = "rgba(255,90,90,0.9)";
          g.lineWidth = 0.14;
          g.stroke();
          g.setLineDash([]);
        } else if (d.rush) {
          g.beginPath();
          g.arc(d.x, d.y, 0.9, 0, Math.PI * 2);
          g.fillStyle = "rgba(255,60,60,0.35)";
          g.fill();
        }
      }
    }
    if (view.tele) {
      for (const m of view.tele) {
        g.beginPath();
        g.arc(m.x, m.y, m.r || 1.6, 0, Math.PI * 2);
        g.strokeStyle = m.color || "#ffd84a";
        g.lineWidth = 0.16;
        g.stroke();
      }
    }

    // Who went to the ground at the whistle.
    let st = sceneState.get(s);
    if (!st) {
      st = { deadAt: null };
      sceneState.set(s, st);
    }
    if (s.phase === "dead" && !view.replay) {
      if (st.deadAt === null) st.deadAt = now;
    } else st.deadAt = null;
    const ctx = { state: s, huddle: view.huddle, phaseOf, fallers: fallersOf(s), deadFor: st.deadAt === null ? 0 : now - st.deadAt, replay: view.replay };

    // Who is drawn, and how.
    const draw = [];
    for (const p of s.offense) {
      let alpha = 1;
      if (vis && p.pos !== "OL" && p.pos !== "QB") {
        const sv = seen(vis.v, p.x, p.y);
        alpha = sv >= 1 ? 1 : Math.max(0.6, sv);
      }
      draw.push({ p, uni: theme.offense, key: "o" + theme.key, alpha });
    }
    for (const p of s.defense) {
      if (vis) {
        const sv = seen(vis.v, p.x, p.y);
        if (sv < 0.2) {
          const m = vis.mem.get(p.id);
          const f = m ? memoryFade(vis.v, m, vis.now) : 0;
          if (f > 0.02) draw.push({ p: { ...p, x: m.x, y: m.y, facing: m.facing, vx: 0, vy: 0 }, uni: GHOST_UNI, key: "g", alpha: f * 0.5, ghost: true });
          continue;
        }
        draw.push({ p, uni: theme.defense, key: "d" + theme.key, alpha: sv >= 1 ? 1 : 0.35 + sv });
        continue;
      }
      draw.push({ p, uni: theme.defense, key: "d" + theme.key, alpha: 1 });
    }
    // Soft contact shadows: flat light, so no hard cast shadows.
    g.fillStyle = "rgba(10,20,8,0.3)";
    for (const d of draw) {
      if (d.ghost) continue;
      g.beginPath();
      g.ellipse(d.p.x + 0.12 * figScale, d.p.y + 0.1 * figScale, 0.5 * figScale, 0.4 * figScale, 0, 0, Math.PI * 2);
      g.fill();
    }
    g.restore();

    draw.sort((a, b) => b.p.y - a.p.y);
    const heads = new Map();
    const kk = (sc * figScale) / BAKE;
    for (const d of draw) {
      const p = d.p;
      const f = P(p.x, p.y, 0);
      if (f.x < -80 || f.x > W + 80 || f.y < -40 || f.y > H + 140) continue;
      const build = (d.build = buildOf(p));
      const spec = poseFor(p, d.ghost ? { ...ctx, phaseOf: () => 0 } : ctx);
      const sp = bakery.get(p, d.uni, d.key, build, spec);
      if (d.alpha < 1) g.globalAlpha = d.alpha;
      g.drawImage(sp.page.canvas, sp.x, sp.y, CELL, CELL, f.x - (CELL / 2) * kk, f.y - (CELL / 2 + ZC * cosE * BAKE) * kk, CELL * kk, CELL * kk);
      if (d.alpha < 1) g.globalAlpha = 1;
      heads.set(p.id, P(p.x, p.y, 2.2 * figScale * build.h));
    }

    // The ball.
    const b = s.ball;
    let bx;
    let by;
    let bz;
    let vel = null;
    if (b.state === "air" || b.state === "dead") {
      bx = b.x;
      by = b.y;
      bz = Math.max(0.12, b.z);
      if (b.state === "air" && b.T) {
        const el = Math.min(s.t - b.releaseT, b.T);
        vel = [(b.target.x - b.from.x) / b.T, (b.target.y - b.from.y) / b.T, b.vz0 - 10.73 * el];
      }
    } else {
      const holder = s.carrier ? s.byId[s.carrier] : s.qb;
      if (holder) {
        const spec = poseFor(holder, ctx);
        [bx, by, bz] = ballInHands(solve(spec, holder, buildOf(holder), figScale), spec);
      }
    }
    if (bx !== undefined && !(b.state === "dead" && s.result && s.result.kind !== "incomplete")) {
      const c = P(bx, by, bz);
      const len = 0.31 * 1.75 * figScale * sc * (vel ? 1 : 0.72);
      let ang = -1.1;
      if (vel) {
        ang = Math.atan2(-(vel[1] * sinE + vel[2] * cosE), vel[0]);
        const sh = P(bx, by, 0);
        g.fillStyle = "rgba(10,20,8,0.35)";
        g.beginPath();
        g.ellipse(sh.x, sh.y, len * 0.5, len * 0.22, 0, 0, Math.PI * 2);
        g.fill();
        // Motion blur behind the ball.
        const tail = Math.min(70, Math.hypot(vel[0], vel[1] * sinE + vel[2] * cosE) * sc * 0.07);
        const grd = g.createLinearGradient(c.x, c.y, c.x - Math.cos(ang) * tail, c.y - Math.sin(ang) * tail);
        grd.addColorStop(0, "rgba(255,255,255,0.4)");
        grd.addColorStop(1, "rgba(255,255,255,0)");
        g.strokeStyle = grd;
        g.lineWidth = len * 0.42;
        g.lineCap = "butt";
        g.beginPath();
        g.moveTo(c.x, c.y);
        g.lineTo(c.x - Math.cos(ang) * tail, c.y - Math.sin(ang) * tail);
        g.stroke();
      }
      g.save();
      g.translate(c.x, c.y);
      g.rotate(ang);
      const a = len / 2;
      const r = len * 0.3;
      const shape = () => {
        g.beginPath();
        g.moveTo(-a, 0);
        g.quadraticCurveTo(0, -r * 2.05, a, 0);
        g.quadraticCurveTo(0, r * 2.05, -a, 0);
        g.closePath();
      };
      shape();
      const lg = g.createLinearGradient(0, -r, 0, r);
      lg.addColorStop(0, "#9a5a32");
      lg.addColorStop(0.55, "#6a3418");
      lg.addColorStop(1, "#3d1c0b");
      g.fillStyle = lg;
      g.fill();
      g.save();
      shape();
      g.clip();
      // Stripes and laces turn with the spiral: nine turns a second.
      const spin = vel ? s.t * Math.PI * 2 * 9 : 0.4;
      const cs = Math.cos(spin);
      const off = Math.sin(spin) * r * 0.75;
      g.fillStyle = "#f3efe6";
      if (cs > -0.2) {
        const hgt = r * (0.5 + 0.5 * Math.max(0, cs));
        g.fillRect(-a * 0.72, off - hgt, a * 0.11, hgt * 2);
        g.fillRect(a * 0.61, off - hgt, a * 0.11, hgt * 2);
        if (cs > 0.1) g.fillRect(-a * 0.3, off - r * 0.07, a * 0.6, r * 0.14);
      }
      g.restore();
      g.restore();
    }

    // A whisper of lens: darker toward the corners.
    const vg = g.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.45, W / 2, H / 2, Math.hypot(W, H) * 0.62);
    vg.addColorStop(0, "rgba(0,0,0,0)");
    vg.addColorStop(1, "rgba(0,0,0,0.28)");
    g.fillStyle = vg;
    g.fillRect(0, 0, W, H);

    // Labels.
    const presnap = s.phase === "presnap";
    if (!view.huddle && (presnap || s.phase === "live") && view.live) {
      const placed = [];
      const items = [];
      for (const p of s.offense) {
        if (p.pos === "OL" || p.pos === "QB" || !p.readNum) continue;
        if (p.routeKey === "block" && !presnap) continue;
        const h = heads.get(p.id);
        if (h) items.push({ p, h });
      }
      items.sort((a, b2) => b2.h.y - a.h.y);
      for (const { p, h } of items) tag(g, h.x, h.y, { num: p.readNum, text: p.label, color: readColor(p.readNum), hot: s.hotId === p.id && presnap, dim: vis && seen(vis.v, p.x, p.y) < 1 && view.focusId !== p.id, placed });
    }
    if (view.reveal) {
      g.font = '600 11px "IBM Plex Mono", ui-monospace, Menlo, monospace';
      g.textAlign = "center";
      g.textBaseline = "middle";
      for (const d of s.defense) {
        if (d.pos === "DL" || d.pos === "EDGE") continue;
        const h = heads.get(d.id);
        if (!h) continue;
        const t = SHORT[d.role] || d.role;
        const w = g.measureText(t).width + 8;
        g.fillStyle = "rgba(28,29,31,0.8)";
        g.fillRect(h.x - w / 2, h.y - 20, w, 15);
        g.fillStyle = "#f4efe2";
        g.fillText(t, h.x, h.y - 12);
      }
    }
  }

  function fallersOf(state) {
    const r = state.result;
    const out = new Set();
    if (state.phase !== "dead" || !r || r.oob || (r.kind !== "sack" && r.kind !== "complete" && r.kind !== "scramble" && r.kind !== "run")) return out;
    const c = r.kind === "sack" ? state.qb : state.carrier ? state.byId[state.carrier] : null;
    if (!c || c.y >= 100) return out;
    out.add(c.id);
    let best = null;
    let bd = 1.6;
    for (const d of c.side === "O" ? state.defense : state.offense) {
      const dd = Math.hypot(d.x - c.x, d.y - c.y);
      if (dd < bd) {
        bd = dd;
        best = d;
      }
    }
    if (r.by && state.byId[r.by]) out.add(r.by);
    else if (best) out.add(best.id);
    return out;
  }

  return {
    resize(w, h, r) {
      W = w;
      H = h;
      dpr = r;
      canvas.width = Math.round(w * r);
      canvas.height = Math.round(h * r);
    },
    render,
    dispose() {
      if (bakery) bakery.dispose();
    },
    info() {
      return { ...(bakery ? bakery.stats() : {}), cam: { ...cam } };
    },
  };
}
