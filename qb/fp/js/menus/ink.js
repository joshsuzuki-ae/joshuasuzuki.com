// Marker work in inline SVG: route diagrams, telestration over the film, and
// the small hand-drawn marks (underlines, loops, ticks) the menus use.
import { clipRoute } from "../play-card.js";

const NS = "http://www.w3.org/2000/svg";

export function s(tag, attrs = {}, ...kids) {
  const el = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === null || v === undefined || v === false) continue;
    if (k === "text") el.textContent = v;
    else if (k === "i") el.style.setProperty("--i", v);
    else el.setAttribute(k, String(v));
  }
  for (const c of kids.flat(Infinity)) if (c) el.append(c);
  return el;
}

const f = (n) => Math.round(n * 10) / 10;

// A repeatable wobble, so a stroke looks drawn by hand and stays put.
function wobble(seed) {
  let a = (seed * 9301 + 49297) % 233280;
  return () => {
    a = (a * 9301 + 49297) % 233280;
    return a / 233280 - 0.5;
  };
}

// A polyline drawn as a marker would: each leg bowed a little, corners rounded.
export function handPath(pts, seed = 1, amp = 1.6, round = 6) {
  if (pts.length < 2) return "";
  const r = wobble(seed);
  const P = pts.filter((p, i) => i === 0 || Math.hypot(p.x - pts[i - 1].x, p.y - pts[i - 1].y) > 0.5);
  if (P.length < 2) return "";
  let d = `M${f(P[0].x)} ${f(P[0].y)}`;
  let cur = P[0];
  const leg = (to) => {
    const dx = to.x - cur.x;
    const dy = to.y - cur.y;
    const len = Math.hypot(dx, dy) || 1;
    const k = r() * 2 * Math.min(amp, len * 0.06);
    d += `Q${f((cur.x + to.x) / 2 - (dy / len) * k)} ${f((cur.y + to.y) / 2 + (dx / len) * k)} ${f(to.x)} ${f(to.y)}`;
    cur = to;
  };
  for (let i = 1; i < P.length; i++) {
    const a = P[i - 1];
    const b = P[i];
    const c = P[i + 1];
    if (!c) {
      leg(b);
      break;
    }
    const l1 = Math.hypot(b.x - a.x, b.y - a.y);
    const l2 = Math.hypot(c.x - b.x, c.y - b.y);
    const k = Math.min(round, l1 / 2.5, l2 / 2.5);
    const p1 = { x: b.x - ((b.x - a.x) / l1) * k, y: b.y - ((b.y - a.y) / l1) * k };
    const p2 = { x: b.x + ((c.x - b.x) / l2) * k, y: b.y + ((c.y - b.y) / l2) * k };
    leg(p1);
    d += `Q${f(b.x)} ${f(b.y)} ${f(p2.x)} ${f(p2.y)}`;
    cur = p2;
  }
  return d;
}

function endDir(pts) {
  const b = pts[pts.length - 1];
  let a = pts[pts.length - 2];
  for (let i = pts.length - 2; i >= 0; i--) {
    a = pts[i];
    if (Math.hypot(b.x - a.x, b.y - a.y) > 3) break;
  }
  return Math.atan2(b.y - a.y, b.x - a.x);
}

function arrow(pts, size) {
  const b = pts[pts.length - 1];
  const g = endDir(pts);
  const l = { x: b.x - Math.cos(g - 0.55) * size, y: b.y - Math.sin(g - 0.55) * size };
  const r = { x: b.x - Math.cos(g + 0.5) * size * 0.92, y: b.y - Math.sin(g + 0.5) * size * 0.92 };
  return `M${f(l.x)} ${f(l.y)}L${f(b.x)} ${f(b.y)}L${f(r.x)} ${f(r.y)}`;
}

function tee(pts, size) {
  const b = pts[pts.length - 1];
  const g = endDir(pts) + Math.PI / 2;
  return `M${f(b.x - Math.cos(g) * size)} ${f(b.y - Math.sin(g) * size)}L${f(b.x + Math.cos(g) * size)} ${f(b.y + Math.sin(g) * size)}`;
}

// An open loop, overshooting where it began.
export function loopPath(cx, cy, rx, ry, seed = 3) {
  const r = wobble(seed);
  const start = -2.4 + r();
  const pts = [];
  const n = 28;
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const a = start + t * Math.PI * 2.22;
    const grow = 0.94 + t * 0.14 + Math.sin(t * 9 + seed) * 0.025;
    pts.push(`${f(cx + Math.cos(a) * rx * grow)} ${f(cy + Math.sin(a) * ry * grow)}`);
  }
  return `M${pts.join("L")}`;
}

const stroke = (d, cls, i = 0) => s("path", { d, class: `fr-ink ${cls}`, pathLength: 1, i });

// A marker underline that stretches under a label.
export function underline(seed = 1) {
  const r = wobble(seed * 7);
  const y = 5 + r() * 2;
  return s(
    "svg",
    { class: "fr-under", viewBox: "0 0 200 10", preserveAspectRatio: "none", "aria-hidden": "true" },
    stroke(`M2 ${f(y + 1.5)}C50 ${f(y - 2)} 120 ${f(y + 1)} 198 ${f(y - 1.5)}`, "u1"),
    stroke(`M30 ${f(y + 3.5)}C80 ${f(y + 2)} 130 ${f(y + 3)} 170 ${f(y + 1.8)}`, "u2")
  );
}

export function loopMark(seed = 2) {
  return s("svg", { class: "fr-loop", viewBox: "0 0 100 60", preserveAspectRatio: "none", "aria-hidden": "true" }, stroke(loopPath(50, 30, 45, 25, seed), "l1"));
}

export function tick(seed = 1) {
  return s("svg", { class: "fr-tick", viewBox: "0 0 20 20", "aria-hidden": "true" }, stroke(handPath([{ x: 3, y: 11 }, { x: 8, y: 16 }, { x: 17, y: 4 }], seed, 0.8, 1.5), "t1"));
}

export function cross() {
  return s("svg", { class: "fr-cross", viewBox: "0 0 40 40", "aria-hidden": "true" }, stroke("M8 9Q20 19 32 32", "x1"), stroke("M31 8Q21 20 9 31", "x1", 1));
}

export function arrowIcon(dir = "right") {
  const rot = { right: 0, left: 180, out: -45, down: 90 }[dir];
  return s("svg", { class: "fr-icon", viewBox: "0 0 16 16", "aria-hidden": "true" }, s("path", { d: "M2 8H14M9 3L14 8L9 13", transform: `rotate(${rot} 8 8)` }));
}

export function soundIcon(on) {
  return s(
    "svg",
    { class: "fr-icon", viewBox: "0 0 16 16", "aria-hidden": "true" },
    s("path", { d: "M2 6H5L9 3V13L5 10H2Z" }),
    s("path", { d: on ? "M11.5 5.5Q13.5 8 11.5 10.5M13.5 3.5Q16.5 8 13.5 12.5" : "M11.5 6L15 10M15 6L11.5 10" })
  );
}

// The play from above, offense going up the page.
export function diagram(d, { w = 420, h = 250, mini = false, ahead = 18, back = 7.5 } = {}) {
  const svg = s("svg", { class: `fr-diagram${mini ? " mini" : ""}`, viewBox: `0 0 ${w} ${h}`, "aria-hidden": "true", preserveAspectRatio: "xMidYMid meet" });
  if (!d) return svg;
  // Fit the depth to the play, so short concepts fill the board.
  const deepest = Math.max(8, ...d.skills.flatMap((k) => k.route.map((p) => p.y - d.los)));
  ahead = Math.min(ahead, deepest + 2.5);
  const xs = [...d.skills.map((k) => k.x), ...d.skills.flatMap((k) => k.route.map((p) => p.x)), ...d.linemen.map((l) => l.x)];
  let lo = Math.min(...xs) - 3.2;
  let hi = Math.max(...xs) + 3.2;
  const depth = ahead + back;
  const span = Math.max(hi - lo, 30);
  const k = Math.min(w / span, h / depth);
  const mid = (lo + hi) / 2;
  const top = d.los + ahead + (h / k - depth) / 2;
  const X = (x) => w / 2 + (x - mid) * k;
  const Y = (y) => (top - y) * k;
  const P = (p) => ({ x: X(p.x), y: Y(p.y) });
  const u = mini ? 0.8 : 1;

  if (!mini) {
    const grid = s("g", { class: "fr-grid" });
    for (let yd = -10; yd <= ahead + 20; yd += 5) {
      if (yd === 0) continue;
      const y = f(Y(d.los + yd));
      if (y < 8 || y > h - 4) continue;
      grid.append(s("path", { d: `M0 ${y}H${w}` }));
      if (yd > 0) grid.append(s("text", { x: 4, y: y - 4, text: `+${yd}` }));
    }
    svg.append(grid);
  }
  svg.append(s("path", { class: "fr-los", d: `M0 ${f(Y(d.los))}H${w}` }));

  const r = Math.max(3.2, Math.min(mini ? 3.4 : 8, k * 0.6));
  const clip = (pts) => {
    const max = d.los + ahead - 0.8;
    const out = [];
    for (let i = 0; i < pts.length; i++) {
      if (pts[i].y <= max) {
        out.push(pts[i]);
        continue;
      }
      const a = out[out.length - 1];
      if (a) out.push({ x: a.x + ((pts[i].x - a.x) * (max - a.y)) / (pts[i].y - a.y), y: max });
      break;
    }
    return out;
  };

  const order = [...d.skills].sort((a, b) => (b.readNum || 9) - (a.readNum || 9));
  order.forEach((m, i) => {
    const lead = m.readNum === 1;
    const cls = lead ? "lead" : m.kind === "block" || m.kind === "stalk" || m.kind === "check" || !m.readNum ? "soft" : "route";
    if (m.motion.length > 1) svg.append(s("path", { class: "fr-motion", d: handPath(m.motion.map(P), i + 5, 0.6, 3) }));
    const pts = clip(m.route).map(P);
    if (pts.length < 2) return;
    const end = m.kind === "block" || m.kind === "stalk" ? tee(pts, 4 * u) : arrow(pts, (lead ? 9 : 7) * u);
    const path = handPath(pts, i + 2, 2.2 * u, 7 * u);
    svg.append(s("g", { class: `fr-rt ${cls}` }, lead ? stroke(path, "hl", i) : null, stroke(path, "leg", i), stroke(end, "tip", i)));
    if (!mini && m.readNum) {
      const e = pts[pts.length - 1];
      const g = endDir(pts);
      const tx = Math.max(10, Math.min(w - 10, e.x + Math.cos(g) * 13));
      const ty = Math.max(10, Math.min(h - 8, e.y + Math.sin(g) * 13));
      svg.append(s("text", { class: `fr-read ${cls}`, x: f(tx), y: f(ty + 4), text: m.readNum, i }));
    }
  });
  for (const l of d.linemen) {
    const p = P(l);
    svg.append(l.center ? s("rect", { class: "fr-man ol", x: f(p.x - r * 0.8), y: f(p.y - r * 0.8), width: f(r * 1.6), height: f(r * 1.6) }) : s("circle", { class: "fr-man ol", cx: f(p.x), cy: f(p.y), r: f(r * 0.85) }));
  }
  const q = P(d.qb);
  svg.append(s("circle", { class: "fr-man qb", cx: f(q.x), cy: f(q.y), r: f(r) }));
  for (const m of d.skills) {
    const p = P(m);
    svg.append(s("circle", { class: `fr-man${m.readNum === 1 ? " lead" : ""}`, cx: f(p.x), cy: f(p.y), r: f(r * 1.1) }));
  }
  return svg;
}

// A drive drawn along a strip of field, from the ball to the goal line.
export function fieldStrip(los, { w = 420, h = 92, hold = false } = {}) {
  const pad = 14;
  const X = (yd) => pad + ((yd + 10) / 120) * (w - pad * 2);
  const y0 = 14;
  const y1 = h - 22;
  const svg = s("svg", { class: "fr-strip", viewBox: `0 0 ${w} ${h}`, "aria-hidden": "true" });
  svg.append(s("rect", { class: "ez", x: f(X(-10)), y: y0, width: f(X(0) - X(-10)), height: y1 - y0 }));
  svg.append(s("rect", { class: "ez goal", x: f(X(100)), y: y0, width: f(X(110) - X(100)), height: y1 - y0 }));
  for (let yd = 0; yd <= 100; yd += 10) {
    svg.append(s("path", { class: yd % 50 === 0 ? "yl major" : "yl", d: `M${f(X(yd))} ${y0}V${y1}` }));
    if (yd > 0 && yd < 100 && yd % 20 === 0) svg.append(s("text", { x: f(X(yd)), y: h - 6, text: yd > 50 ? 100 - yd : yd }));
  }
  svg.append(s("rect", { class: "edge", x: f(X(-10)), y: y0, width: f(X(110) - X(-10)), height: y1 - y0 }));
  const mid = (y0 + y1) / 2;
  const x = X(los);
  const to = hold ? X(Math.min(98, los + 14)) : X(104);
  const pts = [{ x, y: mid }, { x: x + (to - x) * 0.35, y: mid - 9 }, { x: x + (to - x) * 0.65, y: mid + 6 }, { x: to, y: mid - 2 }];
  svg.append(s("g", { class: "fr-rt lead" }, stroke(handPath(pts, 4, 2, 14), "leg"), stroke(hold ? tee(pts, 7) : arrow(pts, 9), "tip"), stroke(loopPath(x, mid, 11, 11, 5), "ring")));
  svg.append(s("circle", { class: "ball", cx: f(x), cy: f(mid), r: 4 }));
  return svg;
}

const teleRoutes = (d) => d.skills.filter((m) => m.route.length > 1 && m.kind !== "block" && m.kind !== "stalk");

// The middle of the play across the field, for the film camera to aim at.
export function teleMid(d) {
  if (!d) return null;
  const xs = [d.qb, ...d.skills, ...teleRoutes(d).flatMap((m) => clipRoute(m.route, d.los + 18))].map((p) => p.x);
  return (Math.min(...xs) + Math.max(...xs)) / 2;
}

// The same routes laid on the turf of the film, through the camera's projection.
export function telestrate(svg, d, project, w, h, { mode = "routes", defense = [], men = false } = {}) {
  svg.replaceChildren();
  svg.setAttribute("viewBox", `0 0 ${f(w)} ${f(h)}`);
  if (!d) return;
  const P = (p, z = 0.05) => project(p.x, p.y, z);
  const scale = Math.max(0.6, Math.min(1.2, w / 900));
  const dense = (pts) => {
    const out = [];
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 4));
      for (let j = 0; j < n; j++) out.push({ x: a.x + ((b.x - a.x) * j) / n, y: a.y + ((b.y - a.y) * j) / n });
    }
    out.push(pts[pts.length - 1]);
    return out;
  };
  const ring = (p, cls, i, size = 1.5) => {
    const c = P(p);
    const e = P({ x: p.x + size, y: p.y });
    const n = P({ x: p.x, y: p.y + size });
    if (!c || !e || !n) return;
    const rx = Math.max(9, Math.hypot(e.x - c.x, e.y - c.y));
    const ry = Math.max(5, Math.abs(n.y - c.y));
    svg.append(s("g", { class: `fr-tele ${cls}` }, stroke(loopPath(c.x, c.y, rx, ry, i + 3), "ring", i)));
  };
  if (men) {
    for (const m of [...d.linemen, d.qb, ...d.skills]) {
      const c = P(m);
      if (c) svg.append(s("ellipse", { class: "fr-fb-man", cx: f(c.x), cy: f(c.y), rx: f(7 * scale), ry: f(4 * scale) }));
    }
  }
  if (mode === "defense") {
    defense.forEach((p, i) => ring(p, i === 0 ? "lead" : "route", i, 1.3));
    return;
  }
  const order = teleRoutes(d).sort((a, b) => (b.readNum || 9) - (a.readNum || 9));
  order.forEach((m, i) => {
    const lead = m.readNum === 1;
    const cls = lead ? "lead" : m.readNum ? "route" : "soft";
    const pts = dense(clipRoute(m.route, d.los + 18)).map((p) => P(p));
    if (pts.length < 2) return;
    if (pts.some((p) => !p)) return;
    const dPath = handPath(pts, i + 8, 1.5 * scale, 10 * scale);
    const tip = arrow(pts, (lead ? 13 : 10) * scale);
    svg.append(s("g", { class: `fr-tele ${cls}` }, stroke(dPath, "shade", i), stroke(dPath, "leg", i), stroke(tip, "tip", i)));
    if (lead) ring(m.route[0], "lead", i, 1.6);
    if (m.readNum && (w > 420 || lead)) {
      const e = pts[pts.length - 1];
      const g = endDir(pts);
      const tx = Math.max(14, Math.min(w - 14, e.x + Math.cos(g) * 18 * Math.max(0.8, scale)));
      const ty = Math.max(14, Math.min(h - 14, e.y + Math.sin(g) * 18 * Math.max(0.8, scale)));
      svg.append(s("g", { class: `fr-tele-n ${cls}`, i, transform: `translate(${f(tx)} ${f(ty)})` }, s("rect", { x: -10, y: -10, width: 20, height: 20 }), s("text", { y: 4, text: m.readNum })));
    }
  });
}

// Before the stadium is drawn: the field in the same perspective, in chalk.
export function fallbackField(svg, project, w, h, los) {
  svg.replaceChildren();
  svg.setAttribute("viewBox", `0 0 ${f(w)} ${f(h)}`);
  const W = 160 / 3;
  const line = (a, b, cls) => {
    const p = project(a[0], a[1], 0);
    const q = project(b[0], b[1], 0);
    if (p && q) svg.append(s("path", { class: cls, d: `M${f(p.x)} ${f(p.y)}L${f(q.x)} ${f(q.y)}` }));
  };
  const from = Math.max(-10, Math.floor((los - 10) / 5) * 5);
  for (let y = from; y <= 110; y += 5) line([0, y], [W, y], y % 10 === 0 ? "fb major" : "fb");
  line([0, from], [0, 110], "fb major");
  line([W, from], [W, 110], "fb major");
  for (let y = from; y < 100; y++) for (const x of [23.6, 29.7]) line([x - 0.4, y], [x + 0.4, y], "fb");
  line([0, los], [W, los], "fb los");
}
