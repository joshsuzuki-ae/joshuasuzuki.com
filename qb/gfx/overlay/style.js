// How each cue looks in this renderer. plan.js decides which cues show and
// hands over the shapes today's renderer draws; this turns them into
// broadcast graphics: translucent paint with a keyline and a soft glow.
import { FIELD_WIDTH } from "../../js/sim/field.js";
import { RIB, DIAL, FLAG, ROOM, tint, smooth, tidy, pathLength } from "./shapes.js";

// The pocket clock's three states, in the interface's own green and red.
const CLOCK = { "#3ddc84": "#3dd68c", "#ff4d4d": "#ff5d52" };

// The lines of play.
export const PAINT = {
  los: { color: "#2f7dff", width: 0.26, alpha: 0.88 },
  gain: { color: "#ffd21a", width: 0.28, alpha: 0.92 },
};

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const luma = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];

// The same hue, lifted so that darker read colors carry on grass. On snow
// pale colors are held down instead.
const lifted = new Map();
export function lift(color, snow = false) {
  const key = snow ? `${color}|s` : color;
  let out = lifted.get(key);
  if (out) return out;
  const c = tint(color), hi = Math.max(...c), lo = Math.min(...c), y = luma(c);
  if (hi - lo < 0.08) out = snow ? [0.97, 0.98, 1] : c.map((v) => Math.min(v, 0.97));
  else {
    const gain = clamp((snow ? 0.92 : 1.0) / hi, 1, 1.35);
    out = c.map((v) => v * gain);
    const want = snow ? 0 : 0.5, now = luma(out);
    if (now < want) { const t = ((want - now) / (1 - now)) * 0.6; out = out.map((v) => v + (1 - v) * t); }
    if (snow && y > 0.6) out = out.map((v) => v * 0.94);
  }
  lifted.set(key, (out = out.map((v) => clamp(v, 0, 1))));
  return out;
}

// What the look asks of the paint.
export function moodOf(look, parts = null) {
  const o = (look && look.overlay) || {};
  const id = String((look && look.id) || "");
  const light = parts && parts.light, wx = (light && light.look && light.look.weather) || (look && look.weather);
  let night = o.night;
  if (night === undefined) night = wx && Number.isFinite(wx.night) ? wx.night : /night/.test(id) ? 1 : /^dusk-(rain|snow)/.test(id) ? 0.35 : 0;
  return { snow: !!o.snow, night: clamp(Number(night) || 0, 0, 1), glow: Number.isFinite(o.glow) ? Math.max(0, o.glow) : 1 };
}

// Finishes: keyline width and alpha, glow reach and strength, fewest pixels.
function finishes(snow) {
  const f = (key, keyA, glow, glowA, least, flags = 0) => snow
    ? { key: key * 1.5 + 0.02, keyA: Math.min(0.85, keyA + 0.4), glow: glow * 0.6, glowA: glowA * 0.8, least: least * 1.1, flags }
    : { key, keyA, glow, glowA, least, flags };
  return {
    line: snow ? { key: 0.13, keyA: 0.85, glow: 0.2, glowA: 0.15, least: 2.0, flags: FLAG.FOG } : f(0.025, 0.22, 0.22, 0.12, 1.8, FLAG.FOG),
    route: f(0.04, 0.45, 0.35, 0.22, 2.6),
    focus: f(0.045, 0.5, 0.65, 0.45, 3.2),
    minor: f(0.035, 0.42, 0.25, 0.1, 2.0),
    trace: f(0.03, 0.35, 0.2, 0.16, 2.0),
    // Remembered routes: on snow their dark edges are held back.
    known: snow ? { key: 0.05, keyA: 0.56, glow: 0.1, glowA: 0.07, least: 2.1, flags: 0 } : f(0.03, 0.35, 0.2, 0.16, 2.0),
    link: f(0.04, 0.45, 0.25, 0.2, 1.8),
    mark: f(0.05, 0.5, 0.6, 0.3, 2.6),
    rail: f(0.04, 0.35, 0.3, 0.18, 1.6),
    arrow: f(0.06, 0.55, 0.45, 0.22, 3.2),
    clock: f(0.03, 0.45, 0.35, 0.32, 3.2),
    ring: f(0.04, 0.45, 0.35, 0.28, 2.2),
    reticle: f(0.035, 0.45, 0.35, 0.24, 2.4),
    zone: f(0.04, 0.35, 0.5, 0.2, 1.8),
    tele: f(0.05, 0.5, 0.5, 0.34, 2.6),
    none: { key: 0, keyA: 0, glow: 0, glowA: 0, least: 0 },
  };
}
const FINISH = [finishes(false), finishes(true)];

export function drawLines(shapes, lines, snow) {
  const fin = FINISH[snow ? 1 : 0].line;
  for (const l of lines) {
    const p = l.gain ? PAINT.gain : PAINT.los;
    shapes.ribbon([{ x: 0, y: l.y }, { x: FIELD_WIDTH, y: l.y }], RIB.LINE, p.color, p.width, snow ? 0.95 : p.alpha, fin);
  }
}

// Smoothed routes, kept while the same route is shown. One shape serves
// every size and focus; only the stroke and the head grow.
const paths = new Map();
function routePath(pts) {
  let key = "";
  for (const p of pts) {
    if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y)) return [];
    key += `|${p.x.toFixed(2)},${p.y.toFixed(2)}`;
  }
  let got = paths.get(key);
  if (!got) {
    if (paths.size > 64) paths.clear();
    paths.set(key, (got = smooth(pts, { bend: 1.1, room: ROOM, keep: 2.1 })));
  }
  return got;
}

// Share of the throw's flight gone, 0 to 1.
export function flight(s, lead = 0) {
  const b = s && s.ball;
  if (!b || !(b.T > 0) || !Number.isFinite(b.releaseT) || !Number.isFinite(s.t)) return 1;
  return clamp((s.t + lead - b.releaseT) / b.T, 0, 1);
}

// Something with the calls drawArt() makes, laying styled shapes into `shapes`.
export function createStyler(shapes, { calm = false } = {}) {
  let F = null, fin = FINISH[0], snow = false, name = "", about = {}, nth = 0, big = 1, later = [];
  const col = (c) => lift(c, snow);

  function gain(g) {
    const { fromY, toY, span, cx } = g;
    const line = col(g.lineCol), arrow = col(g.arrowCol), band = tint(g.bandCol);
    if (span >= 0.12) {
      shapes.band(0.4, fromY, FIELD_WIDTH - 0.4, toY, band, 0.1, snow ? 0.36 : 0.28, cx, fin.none);
      for (const x of [0.55, FIELD_WIDTH - 0.55]) shapes.ribbon([{ x, y: fromY }, { x, y: toY }], RIB.MARK, line, 0.26, 0.85, fin.rail);
    }
    shapes.ribbon([{ x: 0.3, y: toY }, { x: FIELD_WIDTH - 0.3, y: toY }], RIB.MARK, line, 0.32, 0.96, fin.mark);
    if (span >= 0.35) {
      // The mark follows the carrier through a replay, so it grows smoothly.
      const dir = toY > fromY ? 1 : -1, gap = clamp((span - 2) * 0.4, 0, 0.9);
      const head = clamp((span - 0.9) * 1.2, 0, clamp(span * 0.3, 0.9, 1.8));
      shapes.ribbon([{ x: cx, y: fromY }, { x: cx, y: toY - dir * gap }], RIB.ARROW, arrow, 0.44, 0.95, fin.arrow, { head: head > 0.3 ? head : 0, half: head * 0.52, tail: Math.min(span * 0.5, 7) });
      shapes.dial(cx, fromY, 0.3, 0.1, DIAL.DOT, line, 0.95 * clamp((span - 0.6) / 0.8, 0, 1), fin.ring);
    }
    shapes.dial(cx, toY, 0.7, 0.17, DIAL.SPOT, arrow, 0.97, fin.tele, { fill: 0.3, open: 1.5 });
  }

  const api = {
    calm,
    begin(frame) {
      F = frame; snow = !!F.snow; fin = FINISH[snow ? 1 : 0];
      // Larger figures ask for somewhat heavier strokes.
      big = 1 + (clamp(F.scale || 1, 1, 2) - 1) * 0.5;
      name = ""; about = {}; nth = 0; later = [];
    },
    end() {
      for (const f of later) f();
      later = [];
    },
    cue(n, a) {
      name = n; about = a || {}; nth = 0;
      if (n === "gain") gain(about);
    },
    line(pts, color, w, alpha = 1, dash = null, arrow = 0) {
      const i = nth++;
      if (name === "route") {
        if (i === 0) return; // the keyline comes with the paint
        const { read, focus, dim } = about;
        const width = (read ? 0.42 : 0.3) * (focus ? 1.25 : 1) * big;
        const head = (read ? 1.5 : 1.15) * (focus ? 1.15 : 1) * big;
        const path = routePath(pts);
        const len = pathLength(path);
        const draw = () => shapes.ribbon(path, focus ? RIB.FOCUS : RIB.ROUTE, col(color), width, (read ? (snow ? 0.95 : 0.9) : 0.8) * (dim ? 0.55 : 1),
          focus ? fin.focus : read ? fin.route : fin.minor,
          { dash: dash ? [0.9 * big, 0.55 * big] : null, head, half: head * 0.5, fit: true, tail: Math.min(3.5, len * 0.3) });
        if (focus) later.push(draw); else draw();
      } else if (name === "known") {
        // Remembered routes stay faint, so the field reads first.
        const path = routePath(pts);
        shapes.ribbon(path, RIB.TRACE, col(color), (snow ? 0.26 : 0.28) * big, snow ? 0.56 : 0.62, fin.known, { dash: [0.6 * big, 0.6 * big], head: 1.0 * big, half: 0.5 * big, fit: true, tail: 2 });
      } else if (name === "ghost") {
        const path = tidy(pts, 0.2);
        if (path.length < 2) return;
        shapes.ribbon(path, RIB.TRACE, col(color), 0.3 * big, 0.85, fin.trace, { dash: [0.55 * big, 0.35 * big], fade: 0.45, tail: 0.5 });
      } else if (name === "man") {
        shapes.ribbon(pts, RIB.LINK, col(color), 0.18 * big, 0.9, fin.link, { dash: [0.7 * big, 0.45 * big] });
        const b = pts[pts.length - 1];
        shapes.dial(b.x, b.y, 0.7 * big, 0.12 * big, DIAL.RING, col(color), 0.85, fin.link, { fill: 0.15, open: 1.5 });
      } else if (name !== "gain") shapes.ribbon(pts, RIB.ROUTE, col(color), w, alpha, fin.route, { dash, head: arrow, half: arrow * 0.55 });
    },
    ring(x, y, r, w, color, alpha = 1, _steps, ry = r, frac = 1) {
      const i = nth++;
      switch (name) {
        case "clock": {
          if (i === 0) return;
          const s = F.s, share = clamp(about.frac ?? frac, 0.025, 1);
          // Short of time, the clock beats.
          const beat = about.live && !calm && share <= 0.3 && Number.isFinite(s.t) ? 0.5 + 0.5 * Math.sin(s.t * 14) : 0;
          const f = beat ? { ...fin.clock, glowA: fin.clock.glowA * (1 + 0.8 * beat) } : fin.clock;
          shapes.dial(x, y, r * big, 0.2 * big, DIAL.CLOCK, col(CLOCK[color] || color), 0.97, f, { share, fill: 0.08 + 0.06 * beat, open: 1.5 });
          return;
        }
        case "key": shapes.dial(x, y, r * 0.92 * big, 0.13 * big, DIAL.KEY, col(color), 0.95, fin.ring, { fill: 0.12, extra: 0.34 * big, reach: 0.5 * big, open: 1.7 }); return;
        case "hover": shapes.dial(x, y, r, 0.12 * big, DIAL.RING, col(color), 0.95, fin.ring, { fill: 0.12, extra: 0.28 * r, reach: 0.35 * r, open: 1.5 }); return;
        case "landing": {
          const rr = r * 1.2 * big, gone = flight(F.s, F.lead);
          shapes.dial(x, y, rr, 0.14 * big, DIAL.RETICLE, col(color), 0.92, fin.reticle, { fill: 0.12, phase: gone, reach: gone < 1 ? rr * 1.3 : 0, open: 2.2 });
          return;
        }
        case "zone": shapes.dial(x, y, r, 0.16 * big, DIAL.ZONE, col(color), 0.85, fin.zone, { ry, fill: snow ? 0.16 : 0.12 }); return;
        case "tele": shapes.dial(x, y, r, 0.2 * big, DIAL.TELE, col(color), 0.96, fin.tele, { fill: about.fill ? 0.22 : 0.1, open: 1.5 }); return;
        case "gain": return;
        default: shapes.dial(x, y, r, w, DIAL.RING, col(color), alpha, fin.ring, { ry });
      }
    },
    disc(x, y, r, color, alpha = 1) {
      nth++;
      if (name === "rush") shapes.dial(x, y, r * big, 0.12 * big, DIAL.RUSH, col(color), 0.85, fin.link, { fill: 0.3, open: 1.5 });
      else if (name !== "zone" && name !== "tele" && name !== "gain") shapes.dial(x, y, r, 0.1, DIAL.DOT, col(color), alpha, fin.none);
    },
    wedge(x, y, angle, half, len, color, alpha) {
      shapes.beam(x, y, angle, half, len, col(color), alpha * 1.3, fin.none);
    },
    rect(x0, y0, x1, y1, color, a0 = 1, a1 = a0) {
      if (name === "gain" || !(Math.max(a0, a1) > 0.002)) return;
      shapes.band(x0, y0, x1, y1, col(color), clamp(a0, 0, 1), clamp(a1, 0, 1), (x0 + x1) / 2, fin.none, true);
    },
    blob() {},
  };
  return api;
}
