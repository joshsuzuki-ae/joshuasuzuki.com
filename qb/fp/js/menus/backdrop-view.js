// What the menus lay over the stadium behind them: the window in the start
// menu, where the formation is aimed, and the shade under every other screen.
import { h, svg } from "./kit.js";
import { bookDiagram } from "./model.js";
import { backdropCam, backdropSpot, SHOT } from "./backdrop.js";
import { createRng } from "../../../js/sim/rng.js";
import { rollWeather } from "../../../js/sim/game.js";
import { resolveTheme } from "../../../js/render/teams.js";
import { CENTER_X, FIELD_WIDTH, HASH_LEFT, HASH_RIGHT } from "../../../js/sim/field.js";

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const RAD = Math.PI / 180;

// ------------------------------------------------------------ the stand-in

const diagrams = new Map();
function diagramOf(book, i) {
  const k = `${book}:${i}`;
  if (!diagrams.has(k)) {
    let men = [];
    try {
      // (backdrop.js counts its plays in the book's own list.)
      men = bookDiagram(book, i, "book");
    } catch {
      men = [];
    }
    diagrams.set(k, men);
  }
  return diagrams.get(k);
}

// Defenders to stand across from the play. Scenery only.
function defenders(men) {
  const out = [[-4, 2], [-1.5, 2], [1.5, 2], [4, 2], [-3, 6], [0.5, 6.5], [3.5, 6], [-6, 14], [6, 14]];
  const xs = men.map((m) => m.x);
  out.push([Math.min(...xs, -9), 7], [Math.max(...xs, 9), 7]);
  return out.map(([x, y]) => ({ x, y }));
}

// Draws world points into a box seen through `cam`.
function lens(cam, aspect, map, lim) {
  const cy = Math.cos(cam.yaw), sy = Math.sin(cam.yaw), cp = Math.cos(cam.pitch), sp = Math.sin(cam.pitch);
  const half = Math.tan((cam.fov * RAD) / 2);
  const NEAR = 4;
  const eye = ([px, py, pz = 0]) => {
    const dx = px - cam.x, dy = py - cam.y, dz = pz - cam.z;
    const ahead = dx * cy + dy * sy;
    return [dx * sy - dy * cy, dz * cp - ahead * sp, ahead * cp + dz * sp];
  };
  const flat = ([u, v, d]) => map(0.5 + u / d / (2 * half * aspect), 0.5 - v / d / (2 * half));
  const cut = (a, b) => {
    const k = (NEAR - a[2]) / (b[2] - a[2]);
    return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, NEAR];
  };
  const pt = (p) => `${p[0].toFixed(1)},${p[1].toFixed(1)}`;
  // The part of a segment near the box, so strokes stay short.
  const trim = (a, b) => {
    let t0 = 0, t1 = 1;
    const d = [b[0] - a[0], b[1] - a[1]];
    for (let k = 0; k < 2; k++) {
      for (const [p, q] of [[-d[k], a[k] + 40], [d[k], lim[k] + 40 - a[k]]]) {
        if (p === 0) {
          if (q < 0) return null;
          continue;
        }
        const t = q / p;
        if (p < 0) t0 = Math.max(t0, t);
        else t1 = Math.min(t1, t);
      }
    }
    if (t0 > t1) return null;
    return [[a[0] + d[0] * t0, a[1] + d[1] * t0], [a[0] + d[0] * t1, a[1] + d[1] * t1]];
  };
  return {
    at: (p) => flat(eye(p)),
    line(a, b) {
      let p = eye(a), q = eye(b);
      if (p[2] < NEAR && q[2] < NEAR) return "";
      if (p[2] < NEAR) p = cut(p, q);
      else if (q[2] < NEAR) q = cut(q, p);
      const seg = trim(flat(p), flat(q));
      return seg ? `M${pt(seg[0])}L${pt(seg[1])}` : "";
    },
    poly(pts) {
      const es = pts.map(eye);
      const out = [];
      for (let i = 0; i < es.length; i++) {
        const a = es[i], b = es[(i + 1) % es.length];
        if (a[2] >= NEAR) out.push(a);
        if (a[2] >= NEAR !== b[2] >= NEAR) out.push(cut(a, b));
      }
      return out.length < 3 ? "" : `M${out.map((e) => pt(flat(e))).join("L")}Z`;
    },
    path: (pts) => `M${pts.map((p) => pt(flat(eye(p)))).join("L")}`,
    disc(x, y, r) {
      const pts = [];
      for (let i = 0; i < 14; i++) pts.push([x + Math.cos((i / 14) * 2 * Math.PI) * r, y + Math.sin((i / 14) * 2 * Math.PI) * r, 0]);
      return `${this.path(pts)}Z`;
    },
  };
}

// The stadium and the day's play, drawn in perspective from the side the 3D
// camera will take. `o` is the open space of the w by h window.
function scene(spot, book, w, hgt, o) {
  const aspect = w / hgt;
  const dir = spot.more.dir || 1;
  const men = diagramOf(book, spot.play).map((m) => ({ ...m, x: m.x * dir, route: m.route.map((p) => ({ x: p.x * dir, y: p.y })) }));
  const foes = defenders(men);
  const los = 82, bx = CENTER_X;
  const on = (p) => [bx + p.x, los + p.y, 0];
  const lean = (spot.shot || SHOT).from[0] < 0 ? -1 : 1;
  const tall = Math.max(60, o.foot - o.top);
  // A camera of the drawing's own: high enough for the routes to read, with
  // the far wall low enough to leave room for the stands.
  const cx = bx + lean * 7, cy = los - 34, cz = 14;
  const cam = { x: cx, y: cy, z: cz, yaw: Math.atan2(los + 5 - cy, bx - cx), pitch: 0, fov: 30 };
  const deep = Math.min(-5, ...men.map((m) => m.y));
  const ang = (y) => Math.atan2(-cz, Math.hypot(bx - cx, y - cy));
  const near = ang(los + deep - 1), far = ang(116);
  const yFar = o.top + tall * (o.side ? 0.2 : 0.12), yNear = o.foot + (o.side ? Math.min(o.side.drop, tall * 0.15) * 0.4 : -tall * 0.06);
  cam.pitch = (near + far) / 2;
  // Pixels per unit of tangent, held back on narrow windows.
  const span = Math.tan(far - cam.pitch) - Math.tan(near - cam.pitch);
  const across = (o.side ? 36 : 31) / Math.hypot(bx - cx, los - cy);
  const k = Math.min((yNear - yFar) / span, w / across);
  cam.fov = (2 * Math.atan(hgt / 2 / k)) / RAD;
  const midY = (yNear + yFar) / 2 + ((yNear - yFar) - span * k) * 0.25;
  const L = lens(cam, aspect, (u, v) => [(u - 0.5) * w + o.cx, (v - 0.5) * hgt + midY], [w, hgt]);
  const el = svg("svg", { class: "bd-scene", viewBox: `0 0 ${Math.round(w)} ${Math.round(hgt)}`, preserveAspectRatio: "none", "aria-hidden": "true" });
  el.style.setProperty("--bd-k", clamp(Math.min(w / 800, tall / 220), 0.55, 1.3).toFixed(2));
  const put = (cls, d) => d && el.append(svg("path", { class: cls, d }));
  const f = (v) => v.toFixed(1);

  // Where the far wall crosses the window. The stands rise from it.
  const wallAt = (sx) => {
    const a = L.at([-20, 116, 0]), b = L.at([75, 116, 0]);
    return a[1] + ((b[1] - a[1]) * (sx - a[0])) / (b[0] - a[0]);
  };
  const wl = wallAt(-20), wr = wallAt(w + 20);
  const edge = (up, bow = 0) => `M-20,${f(wl - up)}Q${f(w / 2)},${f((wl + wr) / 2 - up + bow)} ${f(w + 20)},${f(wr - up)}`;
  const slab = (a, b, bow = 0) => `${edge(b, bow)}L${f(w + 20)},${f(wr - a)}Q${f(w / 2)},${f((wl + wr) / 2 - a + bow)} -20,${f(wl - a)}Z`;
  const deck = Math.max(60, (wl + wr) / 2);
  const bow = deck * 0.12;

  // The stands fill the window above the wall, in two decks.
  const rows = (a, b) => {
    const out = [];
    for (let up = a; up < b; up += 7) out.push(edge(up, bow));
    return out;
  };
  const low = rows(deck * 0.1, deck * 0.42), high = rows(deck * 0.54, deck * 1.3);
  put("bd-upper", slab(deck * 0.5, deck * 1.5, bow));
  put("bd-crowd", high.filter((_, i) => i % 2).join(""));
  put("bd-crowd bd-crowd-3", high.filter((_, i) => !(i % 2)).join(""));
  put("bd-fascia", slab(deck * 0.44, deck * 0.5, bow));
  put("bd-lower", slab(0, deck * 0.44, bow));
  put("bd-crowd", low.filter((_, i) => i % 2).join(""));
  put("bd-crowd bd-crowd-2", low.filter((_, i) => !(i % 2)).join(""));
  let aisles = "";
  for (let i = -8; i <= 8; i++) {
    const x = w / 2 + i * Math.max(60, w / 9);
    const y = wl + ((wr - wl) * (x + 20)) / (w + 40) + bow * 0.5 * (1 - (i / 6) ** 2);
    aisles += `M${f(x)},${f(y)}L${f(x + i * deck * 0.12)},${f(y - deck * 1.4)}`;
  }
  put("bd-aisle", aisles);
  put("bd-rim", edge(deck * 0.5, bow));
  put("bd-apron", `${edge(0, bow)}L${f(w + 20)},${f(hgt + 20)}L-20,${f(hgt + 20)}Z`);
  put("bd-wall", slab(-2, Math.max(5, deck * 0.06), bow));

  // Turf.
  const W = FIELD_WIDTH;
  const strip = (a, b, x0 = 0, x1 = W) => L.poly([[x0, a], [x1, a], [x1, b], [x0, b]]);
  put("bd-turf", strip(40, 110));
  let mow = "", yards = "";
  for (let y = 50; y < 100; y += 5) {
    if ((y / 5) % 2) mow += strip(y, y + 5);
    yards += L.line([0, y], [W, y]);
    if (y >= 60 && y < 90) for (let k = 1; k < 5; k++) for (const x of [HASH_LEFT, HASH_RIGHT]) yards += L.line([x - 0.4, y + k], [x + 0.4, y + k]);
  }
  put("bd-mow", mow);
  put("bd-endzone", strip(100, 110));
  put("bd-yards", yards);
  put("bd-bounds", L.line([0, 50], [0, 110]) + L.line([W, 50], [W, 110]) + L.line([0, 100], [W, 100]) + L.line([0, 110], [W, 110]));
  const g = 3.1, gy = 110;
  put("bd-post", L.line([CENTER_X, gy, 0], [CENTER_X, gy, 3]) + L.path([[CENTER_X - g, gy, 9], [CENTER_X - g, gy, 3], [CENTER_X + g, gy, 3], [CENTER_X + g, gy, 9]]));
  put("bd-los", L.line([0, los], [W, los]));
  put("bd-foes", foes.map((m) => L.disc(bx + m.x, los + m.y, 0.6)).join(""));

  // The play on the turf.
  let routes = "", tips = "", lead = "", leadTip = "";
  for (const m of men) {
    if (m.route.length < 2 || m.kind === "block") continue;
    const pts = [m.route[0]];
    for (const p of m.route.slice(1)) {
      const q = pts[pts.length - 1];
      if (p.y > 17) {
        const t = (17 - q.y) / (p.y - q.y);
        pts.push({ x: q.x + (p.x - q.x) * t, y: 17 });
        break;
      }
      pts.push(p);
    }
    if (pts.length < 2) continue;
    const b = pts[pts.length - 1], a = pts[pts.length - 2];
    const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    const ux = (b.x - a.x) / len, uy = (b.y - a.y) / len, k = Math.min(2.2, len);
    const nx = b.x - ux * k, ny = b.y - uy * k;
    const tip = L.poly([on({ x: b.x + ux * 0.8, y: b.y + uy * 0.8 }), on({ x: nx - uy * 1, y: ny + ux * 1 }), on({ x: nx + uy * 1, y: ny - ux * 1 })]);
    const body = L.path([...pts.slice(0, -1), { x: nx, y: ny }].map(on));
    if (m.lead) {
      lead += body;
      leadTip += tip;
    } else {
      routes += body;
      tips += tip;
    }
  }
  put("bd-route", routes);
  put("bd-tip", tips);
  put("bd-route-glow", lead);
  put("bd-route bd-lead", lead);
  put("bd-tip bd-lead", leadTip);
  const discs = (keep, r) => men.filter(keep).map((m) => L.disc(bx + m.x, los + m.y, r)).join("");
  put("bd-man bd-man-line", discs((m) => m.role === "line", 0.45));
  put("bd-man", discs((m) => m.role !== "line" && !m.lead, 0.7));
  put("bd-man bd-lead", discs((m) => m.lead, 0.8));
  return el;
}

// ------------------------------------------------------------ the window

const books = new WeakMap();
let adopt = null; // the live backdrop, for a window swapped in without a call to aim()

// The open part of the start menu's hero. Until the stadium is drawn a
// drawing of it stands in, with the day's play on the turf.
export function backdropWindow(book) {
  const win = h(
    "div",
    { class: "qm-window bd-window", "aria-hidden": "true" },
    h("i", { class: "bd-veil" }),
    h("div", { class: "qm-standin bd-standin" }, h("i", { class: "bd-lights" })),
    h("i", { class: "qm-window-shade bd-shade" }),
    h("i", { class: "qm-corners" })
  );
  books.set(win, { book: (book && book.id) || book || "", drawn: "" });
  if (adopt) queueMicrotask(() => adopt && adopt(win));
  return win;
}

// Where `el` sits inside `root`, leaving out the transforms of an entrance.
function place(el, root) {
  let x = 0, y = 0, n = el;
  while (n && n !== root) {
    x += n.offsetLeft;
    y += n.offsetTop;
    n = n.offsetParent;
  }
  if (n === root) return { x, y, w: el.offsetWidth, h: el.offsetHeight };
  const r = el.getBoundingClientRect(), all = root.getBoundingClientRect();
  return { x: r.left - all.left, y: r.top - all.top, w: r.width, h: r.height };
}

// The open space of the window, in its own pixels.
function opening(win, above, below, w, hgt) {
  const fx = parseFloat(getComputedStyle(win).getPropertyValue("--fx")) || 0.5;
  const top = above ? above.offsetTop + above.offsetHeight : hgt * 0.12;
  const foot = below ? below.offsetTop : hgt * 0.65;
  const tall = Math.max(hgt * 0.16, foot - top);
  let cx = w * fx, wide = w * 0.95, y0 = top + tall * 0.06, y1 = top + tall * 1.04;
  // Words on the left and lower buttons on the right: the box stands over the
  // gap between them and may sink a little into it.
  const kids = below ? [...below.children].filter((k) => k.offsetWidth && k.offsetHeight) : [];
  // Some layouts shade the words themselves. Then this one only helps.
  const under = below ? getComputedStyle(below, "::before") : null;
  const shaded = !!under && under.content !== "none" && under.backgroundImage !== "none";
  let side = null;
  if (shaded && w > 640 && w / hgt > 1) {
    // A wide lower third across the whole foot.
    cx = w * 0.52;
    wide = w * 0.8;
    y0 = top + tall * 0.12;
    y1 = top + tall * 0.94;
  } else if (kids.length === 2) {
    const [a, b] = kids.slice().sort((p, q) => p.offsetLeft - q.offsetLeft);
    const off = a.offsetParent === below ? below.offsetLeft : 0;
    const left = off + a.offsetLeft + a.offsetWidth;
    const right = off + b.offsetLeft;
    if (right - left > 8 && b.offsetTop < a.offsetTop + a.offsetHeight) {
      side = { left, right, drop: Math.max(0, b.offsetTop - a.offsetTop) };
      cx = clamp((left + right) / 2, w * (fx - 0.04), w * (fx + 0.02));
      wide = Math.min(w * 0.7, 2 * (w - cx));
      y0 = top + tall * 0.06;
      y1 = top + tall + Math.min(side.drop * 0.5, tall * 0.12);
    }
  }
  return { cx, cy: (y0 + y1) / 2, w: wide, h: y1 - y0, top, foot, side, shaded };
}

function measure(root, s) {
  if (!s || !s.window || !root) return null;
  const box = place(s.window, root);
  const all = { w: root.clientWidth || root.getBoundingClientRect().width, h: root.clientHeight || root.getBoundingClientRect().height };
  if (!box.w || !box.h || !all.w || !all.h) return null;
  const [above, below] = s.between || [];
  const o = opening(s.window, above, below, box.w, box.h);
  const aim = { x: +((box.x + o.cx) / all.w - 0.5).toFixed(3), y: +((box.y + o.cy) / all.h - 0.5).toFixed(3) || 0.001 };
  // On a phone a deep back may stand a little below the open space.
  const room = { w: o.w / all.w, h: o.h / all.h, deep: o.side ? 8 : 6.5, seat: o.side ? 0.8 : 0.4 };
  return { box, all, o, aim, room };
}

function apply(root, s, m) {
  root.style.setProperty("--aim-x", m.aim.x.toFixed(3));
  root.style.setProperty("--aim-y", m.aim.y.toFixed(3));
  const st = s.window.style;
  const pct = (v, of) => `${((v / of) * 100).toFixed(1)}%`;
  st.setProperty("--bd-top", pct(m.o.top, m.box.h));
  st.setProperty("--bd-foot", pct(m.o.foot, m.box.h));
  st.setProperty("--bd-x", pct(m.o.cx, m.box.w));
  st.setProperty("--bd-y", pct(m.o.cy, m.box.h));
  st.setProperty("--bd-side", m.o.side ? pct(m.o.side.left, m.box.w) : "100%");
  s.window.toggleAttribute("data-bd-side", !!m.o.side);
  s.window.toggleAttribute("data-bd-shaded", m.o.shaded);
  return Math.max(0.45, Math.min(1, m.box.w / m.all.w));
}

// Aims the formation at the open part of the screen's window. Returns the
// share of the screen's width it is seen through, or 0 with nothing to aim at.
export function aimBackdrop(root, s) {
  const m = measure(root, s);
  return m ? apply(root, s, m) : 0;
}

// The day's light before the 3D picture has said what it is, worked out the
// way the game does.
function lightOf(dateKey, book) {
  try {
    let kept = {};
    try {
      kept = JSON.parse(localStorage.getItem("qb-game:v1")) || {};
    } catch {}
    const seedKey = `daily:${dateKey}`;
    const weather = rollWeather(createRng(seedKey));
    const kickoff = new URLSearchParams(location.search).get("kickoff") || kept.kickoff;
    return resolveTheme({ team: kept.team, playbook: book, seedKey, kickoff, weather, road: createRng(`${seedKey}:venue`).chance(0.5) });
  } catch {
    return null;
  }
}

function dressLight(el, theme) {
  if (!el || !theme) return;
  if (theme.time) el.setAttribute("data-bd-light", theme.time);
  if (theme.weather) el.setAttribute("data-bd-sky", theme.weather);
}

// `redraw()` has the still frame drawn again, `rebuild()` lines the formation
// up again from backdropSpot(). `info()` is what the menus know.
export function createBackdrop({ redraw, rebuild, info }) {
  let part = 1;
  let room = null;
  let root = null;
  let win = null;
  let seen = false; // the stadium has shown once on this page
  const know = () => {
    try {
      return (info && info()) || {};
    } catch {
      return {};
    }
  };
  const spotNow = (book) => {
    const i = know();
    return backdropSpot({ dateKey: i.dateKey, book: i.book || book, centerX: CENTER_X });
  };

  function paint(m) {
    const held = win && books.get(win);
    if (!held) return;
    const i = know();
    const book = i.book || held.book;
    const key = [book, i.dateKey, m.box.w, m.box.h, m.box.x, m.box.y, m.all.w, m.all.h, m.aim.x, m.aim.y].join("|");
    if (held.drawn === key) return;
    held.drawn = key;
    const live = i.theme && i.app && i.app.preview && !i.app.preview.board;
    const theme = live ? i.theme : lightOf(i.dateKey, book);
    dressLight(win, theme);
    dressLight(root, theme);
    // Once the stadium shows, the drawing under it is never seen again.
    if (root.hasAttribute("data-drawn")) return;
    // Back from a game the stadium is a frame or two away: cover it plainly.
    if (seen) {
      win.setAttribute("data-bd-back", "");
      return;
    }
    try {
      const stand = win.querySelector(".bd-standin");
      const old = stand.querySelector(".bd-scene");
      const next = scene(spotNow(book), book, m.box.w, m.box.h, m.o);
      if (old) old.replaceWith(next);
      else stand.prepend(next);
    } catch (e) {
      console.warn(e);
    }
  }

  // True when the camera has to move.
  function aim(r, s) {
    const m = measure(r, s);
    if (!m) return false;
    root = r;
    win = s.window;
    room = m.room;
    part = apply(r, s, m);
    paint(m);
    return true;
  }

  // A start menu built again in place (another playbook) brings a new window.
  adopt = (fresh) => {
    if (fresh === win || !fresh.isConnected || !fresh.parentElement) return;
    const r = fresh.closest(".qm");
    const [above, below] = [...fresh.parentElement.children].filter((k) => k !== fresh);
    if (r && aim(r, { window: fresh, between: [above, below] }) && redraw) redraw();
  };

  return {
    aim,
    // A screen came up, or the menus closed (null).
    shown(r, s) {
      root = r;
      if (!r) {
        win = null;
        return;
      }
      if (s && s.window) win = s.window;
      const i = know();
      if (i.game && i.app && i.app.state) seen = true;
      if (!r.hasAttribute("data-bd-light") && !i.game) dressLight(r, lightOf(i.dateKey, i.book));
    },
    cam(cam, s, aim, aspect) {
      seen = true;
      const i = know();
      if (i.theme && !s.board) {
        dressLight(root, i.theme);
        dressLight(win, i.theme);
      }
      // A situation's preview keeps the one standard shot at any spot.
      if (s.board) return backdropCam(cam, s, aim, aspect, SHOT, part, room);
      return backdropCam(cam, s, aim, aspect, spotNow().shot, part, room);
    },
  };
}
