// The quarterback's play card: routes, receiver letters, read order, and the
// playcall in words, shown by default in the bottom-left before the snap.
// Offense only — nothing about the defense or coverage.
// The model builder and toggle state have no DOM dependencies so tests run
// under Node.
import { FIELD_WIDTH, HASH_LEFT, HASH_RIGHT } from "../../js/sim/field.js";
import { CONCEPTS, DROPS, FORMATIONS } from "../../js/sim/offense.js";
import { ROUTES, buildRoutePath } from "../../js/sim/routes.js";
import { motionPath } from "../../js/sim/engine.js";
import { snapPlayName } from "../../js/app/snap-flow.js";
import { readColor } from "../../js/render/read-colors.js";
import { h, kbd } from "../../js/ui/dom.js";
import { svg as svgEl, icon } from "./hud/kit.js";
import { LEGAL, legalScreen, ruledPlay, ruledOption, behindLine } from "./hud/screen-path.js";
import { headSpec, planHead, tagWord, textWidth } from "./hud/card-head.js";

const CUT_KEEP = new Set(["personnel", "formation", "strength", "motion", "concept"]);
const DEPTH_BACK = 7.5;
const DEPTH_AHEAD = 20.5;
// The colors the receiver tags wear in play for a man outside the read order.
const CHECK_COLOR = "#6b7890";
const OTHER_COLOR = "#7d93b2";
const BLOCK_COLOR = "#5c6573";

// Toggle + hold controller for the play card: pinned open by default before
// the snap, W or Play toggles it, Tab holds it up if closed, Esc or snapping
// closes it.
export function createPlayCard({ defaultOpen = true } = {}) {
  let pinned = !!defaultOpen;
  let held = false;
  let wide = false;
  return {
    // Drawn large, with the drop, the protection and the snap count: held up with Tab or opened by a press.
    get expanded() {
      return wide || held;
    },
    expand(on = !wide) {
      wide = !!on;
      return wide;
    },
    get pinned() {
      return pinned;
    },
    get held() {
      return held;
    },
    open() {
      pinned = true;
      held = false;
      wide = false;
      return true;
    },
    toggle() {
      pinned = !pinned;
      if (!pinned) held = wide = false;
      return pinned;
    },
    hold(on) {
      held = !!on;
      return pinned || held;
    },
    close() {
      const was = pinned || held;
      pinned = false;
      held = false;
      wide = false;
      return was;
    },
    isOpen(state) {
      return !!state && state.phase === "presnap" && (pinned || held);
    },
  };
}

// Clip a route polyline at `maxY` so deep routes end cleanly inside the card
// with an arrowhead pointing along the true stem direction.
export function clipRoute(pts, maxY) {
  if (!pts.length) return [];
  const out = [];
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    if (p.y <= maxY) {
      out.push({ x: p.x, y: p.y });
      continue;
    }
    if (out.length) {
      const a = out[out.length - 1];
      const dy = p.y - a.y;
      if (dy > 1e-4) {
        const t = (maxY - a.y) / dy;
        const x = a.x + (p.x - a.x) * t;
        if (Math.hypot(x - a.x, maxY - a.y) > 0.2) out.push({ x, y: maxY });
      }
    }
    break;
  }
  return out;
}

// Build the offense-only play card diagram (routes, receiver letters, read
// order, and playcall words). Never reads defense, coverage, or tips.
export function playDiagram(state, scenario = null) {
  const c = CONCEPTS[state.concept];
  const f = FORMATIONS[state.formation];
  const d = DROPS[state.dropKey];
  const title = snapPlayName(state, scenario) || (c ? c.name : state.concept);
  const sideWord = state.dir > 0 ? "Right" : "Left";
  const subtitle = `${f ? f.name : state.formation} ${sideWord}${d ? ` · ${d.name}` : ""}`;
  const tags = [];
  if (state.killed) tags.push("Kill");
  if (state.audibled) tags.push("Audible");
  if (state.maxProtect) tags.push("Max protect");

  const rawCall = (Array.isArray(state.call) ? state.call : []).filter((tk) => !(tk.kind === "tag" && /^Hot\s/.test(tk.text)));
  const words = state.headsetCut
    ? [...rawCall.filter((tk) => CUT_KEEP.has(tk.kind)).map((tk) => ({ kind: tk.kind, text: tk.text })), { kind: "cut", text: "radio cut at 15" }]
    : rawCall.map((tk) => ({ kind: tk.kind, text: tk.text }));

  const minY = state.los - DEPTH_BACK;
  const maxY = Math.min(state.los + DEPTH_AHEAD, 108.5);
  const linemen = state.offense
    .filter((p) => p.pos === "OL")
    .map((p) => ({ id: p.id, label: p.label, x: p.x, y: p.y, center: p.label === "C" }))
    .sort((a, b) => a.x - b.x);

  const bootDir = d && d.boot ? (c && c.bootSide ? c.bootSide : -1) * state.dir : 0;
  const qb = { x: state.qb.x, y: state.qb.y, bootDir };
  const readById = new Map((state.reads || []).map((r) => [r.id, r.n]));

  const m = state.motion && !state.motion.done && !state.motion.settle ? state.motion : null;
  const skills = [];
  const ruled = ruledPlay(state);
  const option = ruledOption(state);
  const outlet = state.offense.find((p) => {
    const def = ROUTES[p.routeKey || "checkdown"] || ROUTES.go;
    return (p.pos === "RB" || p.pos === "FB") && !def.block;
  });
  for (const p of state.offense) {
    if (p.pos === "OL" || p.pos === "QB") continue;
    let key = p.routeKey || "checkdown";
    const type = m ? m.type : state.motionType || "across";
    const lead = m && m.id === p.id ? m.path.slice(m.idx) : !state.motion && state.motionMan === p.id ? motionPath(state, p, type) : [];
    const startX = lead.length ? lead[lead.length - 1].x : p.x;
    const startY = lead.length ? lead[lead.length - 1].y : p.y;
    let side = Math.abs(startX - state.ballX) < 0.6 && p.alignSide ? Math.sign(p.alignSide) : startX < state.ballX ? -1 : 1;
    if (key === "screen" && type === "jet" && state.motionMan) {
      const mm = state.byId[state.motionMan];
      side = -(m ? m.dir : mm.x < state.ballX ? 1 : -1);
    }
    const jetOnFly = lead.length > 0 && type === "jet" && key !== "block" && key !== "flat";
    const def = ROUTES[key] || ROUTES.go;
    const legal = legalScreen(ruled, "screen", key) || (!!option && option.men.includes(p.id));
    // A spare bubble man on an RPO takes a step out and goes up to block.
    const spare = !!option && !!(d && d.rpo) && option.spare.includes(p.id) && key === "bubble";
    const way = legal && p.routeMod && Math.abs(p.routeMod.side) === 1 && !(key === "screen" && type === "jet" && state.motionMan) ? p.routeMod.side : side;
    const rp = legal ? buildRoutePath(key, way, startX, state.los, LEGAL) : buildRoutePath(key, side, startX, state.los);
    let kind = "route";
    let pts = [];
    if (def.mesh) {
      kind = "mesh";
      const holeX = Math.max(2, Math.min(FIELD_WIDTH - 2, state.ballX + state.dir * 2.2));
      pts = [
        { x: startX, y: startY },
        { x: state.ballX + state.dir * 0.6, y: Math.min(state.los - 1.2, state.qb.y + 0.6) },
        { x: holeX, y: state.los + 3.2 },
      ];
    } else if (rp.block) {
      kind = "block";
      pts = [
        { x: startX, y: startY },
        { x: startX + (state.ballX - startX) * 0.15, y: Math.min(state.los - 0.5, startY + 2.1) },
      ];
    } else if (spare) {
      kind = "stalk";
      pts = [{ x: startX, y: startY }, { x: startX + side * 1.6, y: state.los - 1.4 }, { x: startX + side * 2.4, y: state.los + 3.5 }];
    } else if (rp.stalk) {
      kind = "stalk";
      pts = clipRoute([{ x: startX, y: startY }, ...rp.pts], maxY);
    } else {
      kind = rp.check ? "check" : "route";
      pts = clipRoute([{ x: startX, y: startY }, ...rp.pts], maxY);
    }
    const motion = lead.length ? [{ x: p.x, y: p.y }, ...lead.map((pt) => ({ x: pt.x, y: pt.y }))] : [];
    const name = lead.length ? (jetOnFly ? `Motion · ${rp.name} (Flat on fly)` : `Motion · ${rp.name}`) : rp.name;
    const readNum = kind === "block" || kind === "stalk" || kind === "mesh" ? null : p.readNum || readById.get(p.id) || null;
    const open = kind === "route" || kind === "check";
    // What his tag will carry in play: his read number, or C for the checkdown back.
    const badge = readNum ? String(readNum) : open && p === outlet ? "C" : "";
    const color = readNum ? readColor(readNum) : badge ? CHECK_COLOR : open ? OTHER_COLOR : BLOCK_COLOR;
    const skill = { id: p.id, label: p.label, x: p.x, y: p.y, motion, route: pts, name, kind, readNum, badge, color };
    if (legal) skill.legal = key;
    if (spare) skill.spare = true;
    skills.push(skill);
  }
  skills.sort((a, b) => a.x - b.x);

  // What the expanded card says under the diagram, from the words that got through.
  const said = (kind) => (words.find((w) => w.kind === kind) || {}).text || "";
  const facts = [
    ["Drop", d ? d.name : ""],
    ["Protection", said("protection")],
    ["Snap count", said("count")],
  ].filter((f) => f[1]);

  const formation = `${f ? f.name : state.formation} ${sideWord}`;
  return { title, subtitle, formation, facts, tags, words, los: state.los, ballX: state.ballX, minY, maxY, linemen, qb, skills };
}

// ---------------------------------------------------------------- layout

const clamp = (v, lo, hi) => (hi < lo ? (lo + hi) / 2 : Math.max(lo, Math.min(hi, v)));
const isOpenRoute = (sk) => sk.kind === "route" || sk.kind === "check";

// The window of field the card shows: cropped to the formation and its
// routes, so the men get the room the empty sidelines used to take.
function fieldWindow(diagram) {
  let lo = diagram.ballX - 8;
  let hi = diagram.ballX + 8;
  let deep = 0;
  let back = diagram.los - diagram.qb.y;
  let stack = 0;
  for (const sk of diagram.skills) {
    for (const p of [{ x: sk.x, y: sk.y }, ...sk.motion, ...sk.route]) {
      lo = Math.min(lo, p.x);
      hi = Math.max(hi, p.x);
      deep = Math.max(deep, p.y - diagram.los);
      back = Math.max(back, diagram.los - p.y);
    }
    if (Math.abs(sk.x - diagram.qb.x) < 0.8 && sk.y < diagram.qb.y) stack++;
  }
  if (diagram.qb.bootDir) {
    const to = diagram.qb.x + diagram.qb.bootDir * 10;
    lo = Math.min(lo, to);
    hi = Math.max(hi, to);
  }
  // Never so tight that a tight formation looks spread out.
  const least = 30;
  if (hi - lo < least) {
    const mid = (lo + hi) / 2;
    lo = mid - least / 2;
    hi = mid + least / 2;
  }
  const most = Math.max(4, diagram.maxY - diagram.los);
  const ahead = Math.min(most, clamp(Math.ceil((deep + 1.5) / 2.5) * 2.5, deep < 5 ? 7.5 : 10, DEPTH_AHEAD));
  return { lo, hi, ahead, back: Math.max(5, back), stack };
}

// Sizes of everything drawn, in pixels, for a card `w` wide.
function metrics(w, h, k) {
  const u = k || clamp(Math.min(w / 290, h / 165), 0.92, 1.4);
  return {
    u,
    hh: 9.5 * u, // half height of a marker
    font: 14 * u,
    badge: 8 * u, // half size of a read badge
    badgeFont: 13 * u,
    qb: 7.5 * u,
    ol: 2.6 * u,
    gap: 3 * u,
    edge: 4,
    line: 2.2 * u,
  };
}

const overlapX = (a, b, gap) => a.hw + b.hw + gap - Math.abs(a.x - b.x);
const overlapY = (a, b, gap) => a.hh + b.hh + gap - Math.abs(a.y - b.y);
const hits = (a, b, gap = 0) => overlapX(a, b, gap) > 0.01 && overlapY(a, b, gap) > 0.01;

// The free spot nearest (x, y) for a box of that size.
function freeSpot(box, taken, W, H, gap, edge, { minY = -Infinity, maxY = Infinity, costY = 1 } = {}) {
  const fitX = (x) => clamp(x, box.hw + edge, W - box.hw - edge);
  const fitY = (y) => clamp(y, Math.max(box.hh + edge, minY), Math.min(H - box.hh - edge, maxY));
  const free = (x, y) => {
    const t = { x, y, hw: box.hw, hh: box.hh };
    return !taken.some((o) => hits(t, o, gap));
  };
  const x0 = fitX(box.x);
  const y0 = fitY(box.y);
  if (free(x0, y0)) return { x: x0, y: y0 };
  // Candidate spots sit just beside each thing in the way.
  const xs = [x0];
  const ys = [y0];
  for (const o of taken) {
    xs.push(fitX(o.x - o.hw - box.hw - gap - 0.5), fitX(o.x + o.hw + box.hw + gap + 0.5));
    ys.push(fitY(o.y - o.hh - box.hh - gap - 0.5), fitY(o.y + o.hh + box.hh + gap + 0.5));
  }
  let best = null;
  let cost = Infinity;
  for (const x of xs) {
    for (const y of ys) {
      const c = Math.hypot(x - x0, (y - y0) * costY);
      if (c < cost && free(x, y)) {
        cost = c;
        best = { x, y };
      }
    }
  }
  if (best) return best;
  if (minY > -Infinity || maxY < Infinity) return freeSpot(box, taken, W, H, gap, edge, { costY });
  if (gap > 0) return freeSpot(box, taken, W, H, 0, edge, { costY });
  return { x: x0, y: y0 };
}

// Push the markers of one row apart sideways, keeping their order and
// staying as near their spots as the row allows.
function spreadRow(row, lo, hi, gap) {
  const n = row.length;
  if (!n) return;
  // Blocks of touching markers, each centered on its members' wishes.
  const blocks = [];
  for (let i = 0; i < n; i++) {
    let b = { from: i, to: i, width: row[i].hw * 2, sum: row[i].ax - row[i].hw, n: 1 };
    b.left = clamp(b.sum, lo, hi - b.width);
    while (blocks.length && blocks[blocks.length - 1].left + blocks[blocks.length - 1].width + gap > b.left) {
      const a = blocks.pop();
      const shift = a.width + gap;
      const m = { from: a.from, to: b.to, width: shift + b.width, sum: a.sum + b.sum - shift * b.n, n: a.n + b.n };
      m.left = clamp(m.sum / m.n, lo, hi - m.width);
      b = m;
    }
    blocks.push(b);
  }
  for (const b of blocks) {
    let x = b.left;
    for (let i = b.from; i <= b.to; i++) {
      row[i].x = x + row[i].hw;
      x += row[i].hw * 2 + gap;
    }
  }
}

function segDist(p, a, b) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = dx * dx + dy * dy;
  const t = len ? clamp(((p.x - a.x) * dx + (p.y - a.y) * dy) / len, 0, 1) : 0;
  return Math.hypot(p.x - a.x - dx * t, p.y - a.y - dy * t);
}

// Carry a route's start to where its marker was moved. The stem keeps the
// whole shift, so a straight stem stays straight; past the first break the
// shift eases out.
function follow(pts, dx, dy, reach) {
  let stem = 0;
  while (stem + 1 < pts.length && Math.abs(pts[stem + 1].x - pts[0].x) < 6 && pts[stem + 1].y < pts[stem].y) stem++;
  let run = 0;
  let past = 0;
  return pts.map((p, i) => {
    const seg = i ? Math.hypot(p.x - pts[i - 1].x, p.y - pts[i - 1].y) : 0;
    run += seg;
    if (i > stem) past += seg;
    const wx = stem ? Math.max(0, 1 - past / (reach * 1.6)) : Math.max(0, 1 - run / reach);
    const wy = Math.max(0, 1 - run / reach);
    return { x: p.x + dx * wx, y: p.y + dy * wy };
  });
}

function tidy(pts, least) {
  const out = [pts[0]];
  for (let i = 1; i < pts.length; i++) {
    const a = out[out.length - 1];
    if (Math.hypot(pts[i].x - a.x, pts[i].y - a.y) >= least) out.push(pts[i]);
    else if (i === pts.length - 1 && out.length > 1) out[out.length - 1] = pts[i];
  }
  return out;
}

// Lay the diagram out in a box `w` by `h` pixels. No two markers overlap.
// Called with a number, it lays out the old 380 by 200 card with markers
// scaled by that number.
export function layoutCardMarkers(diagram, size = 1, opts = {}) {
  const legacy = typeof size === "number";
  const W = legacy ? 380 : size.w;
  const H = legacy ? 200 : size.h;
  const { mini = false } = legacy ? opts : size;
  const M = metrics(W, H, legacy ? 1.2 * size : size.k);
  const { u, gap, edge } = M;
  const win = fieldWindow(diagram);

  const sizeOf = (sk) => {
    const wide = String(sk.label).length > 1;
    if (mini) return { hw: 3, hh: 3 };
    return { hw: (wide ? 12 : 9.5) * u, hh: M.hh };
  };

  // Depth: the backfield gets the pixels its rows need.
  const row = M.hh * 2 + gap;
  const top = mini ? 6 : M.badge + 8 * u;
  const under = diagram.los - diagram.qb.y < 2;
  let low;
  if (mini) low = H * 0.24;
  else {
    const rows = under ? 1 + win.stack + 0.55 : 2.05;
    // A large card gives the routes the extra room.
    low = clamp(rows * row + 6 * u, Math.min(H * 0.3, Math.max(H * 0.25, 62)), H * 0.52);
    low = Math.max(low, Math.min(rows * row + 4, H * 0.6));
    // Room under the front row for a screen kept behind the line.
    if (diagram.skills.some((sk) => sk.legal)) low = Math.max(low, Math.min(H * 0.5, 2.6 * row));
  }
  const losY = H - low;
  const side = mini ? 6 : 12 * u + edge;
  const sx = (x) => side + ((x - win.lo) / (win.hi - win.lo)) * (W - side * 2);
  const floor = H - (mini ? 5 : M.hh + edge);
  const lineY = losY + (mini ? 4 : M.hh + 1);
  const sy = (y) => {
    const d = y - diagram.los;
    if (d >= 0) return losY - (Math.min(d, win.ahead) / win.ahead) * (losY - top);
    // Just behind the line the men on it stand in one band; deeper men spread below.
    if (d > -1.6) return losY + (-d / 1.6) * (lineY - losY);
    return lineY + ((-d - 1.6) / Math.max(1, win.back - 1.6)) * (floor - lineY);
  };
  const at = (p) => ({ x: clamp(sx(p.x), edge + 2, W - edge - 2), y: clamp(sy(p.y), edge + 2, H - edge - 2) });

  // The line: five small blocks, never narrower than they can be told apart.
  const olStep = Math.max(M.ol * 2 + 1.5, 1.3 * ((W - side * 2) / (win.hi - win.lo)));
  const bx = sx(diagram.ballX);
  const olY = losY + (mini ? 3 : M.ol + 3);
  const linemen = diagram.linemen.map((o, i) => ({ ...o, px: bx + (i - (diagram.linemen.length - 1) / 2) * olStep, py: olY }));
  const lineBox = { x: bx, y: olY, hw: ((linemen.length - 1) / 2) * olStep + M.ol, hh: M.ol };

  const qr = mini ? 3 : M.qb;
  const qb = { x: sx(diagram.qb.x), y: Math.max(sy(diagram.qb.y), olY + M.ol + qr + (legacy ? Math.max(gap, 12 - M.ol - qr + 0.5) : gap)), hw: qr, hh: qr, r: qr };
  qb.y = Math.min(qb.y, H - qr - edge);

  const nodes = diagram.skills.map((sk) => {
    const { hw, hh } = sizeOf(sk);
    const d = diagram.los - sk.y;
    const front = d < 2.6;
    // Men on the line sit in one row; a man off it drops a touch.
    const y = front && !mini ? losY + hh + 2 + (d > 1.1 ? 4 * u : 0) : sy(sk.y);
    const x = sx(sk.x);
    return { sk, hw, hh, r: Math.max(hw, hh), wide: String(sk.label).length > 1, front, ax: x, ay: y, x, y };
  });

  if (!mini) {
    const taken = [lineBox, qb];
    const lo = edge;
    const hi = W - edge;
    // Each side of the line, spread outward from it.
    const front = nodes.filter((n) => n.front);
    const left = front.filter((n) => n.sk.x < diagram.ballX);
    const right = front.filter((n) => n.sk.x >= diagram.ballX);
    const need = (r) => r.reduce((a, n) => a + n.hw * 2 + gap, 0);
    const lLo = lo;
    const lHi = lineBox.x - lineBox.hw - gap;
    const rLo = lineBox.x + lineBox.hw + gap;
    const rHi = hi;
    const spill = [];
    for (const [r, a, b] of [[left, lLo, lHi], [right, rLo, rHi]]) {
      // Too many for one row: every other man of the crowd drops behind.
      const keep = r.slice();
      while (keep.length > 1 && need(keep) - gap > b - a) {
        let pick = 1;
        for (let i = 1; i < keep.length - 1; i++) if (keep[i].sk.y < keep[pick].sk.y) pick = i;
        spill.push(...keep.splice(Math.min(pick, keep.length - 1), 1));
      }
      spreadRow(keep, a, b, gap);
      for (const n of keep) {
        Object.assign(n, freeSpot(n, taken, W, H, gap, edge, { minY: losY + n.hh, costY: 2 }));
        taken.push(n);
      }
    }
    const rest = [...spill, ...nodes.filter((n) => !n.front).sort((a, b) => a.ay - b.ay)];
    for (const n of rest) {
      if (spill.includes(n)) n.y = n.ay + row;
      else if (Math.abs(n.sk.x - diagram.qb.x) >= 0.8 && Math.abs(n.ay - qb.y) < row) {
        // Beside the quarterback: level with him.
        const dir = n.sk.x < diagram.qb.x ? -1 : 1;
        n.x = qb.x + dir * Math.max(Math.abs(n.ax - qb.x), qr + n.hw + gap + 0.5);
        n.y = qb.y;
      } else if (n.sk.y < diagram.qb.y) n.y = Math.max(n.ay, qb.y + qr + n.hh + gap + 0.5);
      Object.assign(n, freeSpot(n, taken, W, H, gap, edge, { minY: losY + n.hh, costY: 1.3 }));
      taken.push(n);
    }
  }

  // Routes and motion in pixels, starting from each marker.
  const reach = 46 * u;
  for (const n of nodes) {
    const sk = n.sk;
    const dx = n.x - sx(sk.x);
    const dy = n.y - sy(sk.y);
    let motion = sk.motion.length > 1 ? sk.motion.map((p) => at({ x: p.x, y: Math.min(p.y, diagram.los - 0.75) })) : [];
    if (motion.length) {
      const lift = mini ? 0 : Math.max(0, losY + 5 - Math.min(...motion.map((p) => p.y)));
      motion = follow(motion.map((p) => ({ x: p.x, y: Math.min(H - edge, p.y + lift) })), dx, dy - lift, reach);
      motion[0] = { x: n.x, y: n.y };
    }
    let pts = sk.route.map(at);
    if (pts.length > 1) {
      const o = motion.length ? motion[motion.length - 1] : n;
      const ox = o.x - pts[0].x;
      const oy = o.y - pts[0].y;
      if (sk.kind === "block") {
        const len = mini ? 6 : n.hh + 8 * u;
        const lean = clamp((bx - o.x) * 0.12, -6 * u, 6 * u);
        pts = [{ x: o.x, y: o.y }, { x: o.x + lean, y: o.y - len }];
      } else if (sk.legal) {
        const boxes = mini ? [] : [lineBox, qb, ...nodes.filter((q) => q !== n)];
        pts = behindLine([{ x: o.x, y: o.y }, ...pts.slice(1)], { los: losY, air: mini ? 3 : M.badge + 3, run: mini ? 10 : n.hw + 24 * u, dip: sk.legal === "bubble" ? (mini ? 2 : 9 * u) : 0, left: edge + 6, right: W - edge - 6, bottom: H - edge - (mini ? 2 : M.badge), boxes, room: mini || !sk.badge ? 0 : M.badge + 6 * u, keep: M.badge + gap, own: n.hw });
      } else if (sk.spare) {
        const way = Math.sign(pts[2].x - pts[0].x) || 1;
        const out = clamp(o.x + way * (mini ? 4 : n.hw * 0.8), edge + 3, W - edge - 3);
        pts = [{ x: o.x, y: o.y }, { x: out, y: o.y }, { x: out, y: Math.min(pts[2].y, losY - (mini ? 4 : 14 * u)) }];
      } else {
        pts = follow(pts, ox, oy, reach).map((p) => ({ x: clamp(p.x, edge + 3, W - edge - 3), y: clamp(p.y, edge + 3, H - edge - 3) }));
        pts = tidy(pts, 1.5);
        if (!mini && pts.length > 1) {
          // A short route still clears its own marker.
          const end = pts[pts.length - 1];
          const inside = Math.abs(end.x - o.x) < n.hw + 8 * u && Math.abs(end.y - o.y) < n.hh + 8 * u;
          if (inside && !motion.length) {
            const peak = Math.min(...pts.map((p) => p.y));
            const lift = Math.max(0, peak - (o.y - n.hh - 14 * u));
            pts = pts.map((p, i) => (i ? { x: p.x, y: Math.max(edge + 3, p.y - lift) } : p));
          }
        }
      }
    }
    n.motion = motion;
    n.route = pts;
  }

  // Read badges beside the end of each route.
  const badges = [];
  if (!mini) {
    const taken = [lineBox, qb, ...nodes];
    const order = nodes.filter((n) => n.sk.badge && n.route.length > 1).sort((a, b) => (a.sk.readNum || 9) - (b.sk.readNum || 9));
    for (const n of order) {
      const end = n.route[n.route.length - 1];
      let prev = n.route[n.route.length - 2];
      for (let i = n.route.length - 2; i > 0 && Math.hypot(end.x - prev.x, end.y - prev.y) < 6; i--) prev = n.route[i - 1];
      let ang = Math.atan2(end.y - prev.y, end.x - prev.x);
      let from = end;
      const b = M.badge;
      let best = null;
      let cost = Infinity;
      // A route that doubles back (a curl, a hitch) is marked past its break.
      let hook = false;
      if (n.route.length > 2) {
        const a0 = n.route[n.route.length - 3];
        const a1 = n.route[n.route.length - 2];
        const v1 = [a1.x - a0.x, a1.y - a0.y];
        const v2 = [end.x - a1.x, end.y - a1.y];
        const l2 = Math.hypot(...v2);
        hook = l2 < 16 * u && (v1[0] * v2[0] + v1[1] * v2[1]) / (Math.hypot(...v1) * l2 || 1) < -0.2;
        if (hook) {
          ang = Math.atan2(v1[1], v1[0]);
          from = a1;
        }
      }
      const tip = { x: end.x, y: end.y, hw: 4 * u, hh: 4 * u };
      if (n.sk.legal) ang = end.x < n.route[0].x ? Math.PI : 0;
      for (const far of [0, 0.7, 1.5]) {
        for (const [turn, pref] of [[0, 0], [0.8, 3], [-0.8, 3], [1.57, 5], [-1.57, 5], [2.3, 12], [-2.3, 12]]) {
          const dir = ang + turn;
          const dist = b / Math.max(Math.abs(Math.cos(dir)), Math.abs(Math.sin(dir))) + 6 * u + far * b;
          const rx = from.x + Math.cos(dir) * dist;
          const ry = from.y + Math.sin(dir) * dist;
          const c = { x: clamp(rx, b + edge, W - b - edge), y: clamp(ry, n.sk.legal ? losY + b + 1 : b + edge, H - b - edge), hw: b, hh: b };
          if (taken.some((o) => hits(c, o, gap - 0.5))) continue;
          let k = pref + far * 14 + Math.hypot(c.x - rx, c.y - ry) * 2 + (hits(c, tip, 1) ? 30 : 0);
          for (const o of nodes) {
            for (let i = 1; i < o.route.length; i++) {
              const d = segDist(c, o.route[i - 1], o.route[i]);
              if (d < b + 1) k += (b + 1 - d) * (o === n ? 1.2 : 2.2);
            }
            if (o !== n && o.route.length > 1) {
              const e = o.route[o.route.length - 1];
              const d = Math.hypot(e.x - c.x, e.y - c.y);
              if (d < b * 2.4) k += (b * 2.4 - d) * 2;
            }
          }
          if (k < cost) {
            cost = k;
            best = c;
          }
        }
        if (best && cost < 16) break;
      }
      if (!best) best = { ...freeSpot({ x: end.x, y: end.y, hw: b, hh: b }, taken, W, H, gap, edge, n.sk.legal ? { minY: losY + b } : undefined), hw: b, hh: b };
      const badge = { ...best, r: b, text: n.sk.badge, n: n.sk.readNum, color: n.sk.color, sk: n.sk, end };
      badges.push(badge);
      taken.push(badge);
    }
  }

  let boot = null;
  if (diagram.qb.bootDir) {
    const d = diagram.qb.bootDir;
    const y = Math.min(H - edge - 2, qb.y + 12 * u);
    boot = [{ x: qb.x, y: qb.y }, { x: clamp(sx(diagram.qb.x + d * 6), edge + 4, W - edge - 4), y }, { x: clamp(sx(diagram.qb.x + d * 10), edge + 6, W - edge - 6), y: qb.y + 2 }];
  }

  return { w: W, h: H, m: M, mini, sx, sy, losY, ahead: win.ahead, centerY: linemen.some((o) => o.center) ? olY : null, linemen, line: lineBox, qb, nodes, badges, boot };
}

// ---------------------------------------------------------------- drawing

const f1 = (v) => (Math.round(v * 10) / 10).toString();
const pathOf = (pts) => pts.map((p, i) => `${i ? "L" : "M"}${f1(p.x)},${f1(p.y)}`).join("");

function arrow(a, b, size) {
  const ang = Math.atan2(b.y - a.y, b.x - a.x);
  const tx = b.x + Math.cos(ang) * size * 0.35;
  const ty = b.y + Math.sin(ang) * size * 0.35;
  const pt = (t, s) => `${f1(tx - Math.cos(ang + t) * s)},${f1(ty - Math.sin(ang + t) * s)}`;
  return `M${f1(tx)},${f1(ty)}L${pt(-0.55, size)}L${pt(0, size * 0.68)}L${pt(0.55, size)}Z`;
}

// White on the read color, darkened just enough to read.
function deepen(hex, k = 0.72) {
  const n = parseInt(hex.slice(1), 16);
  const c = [n >> 16, (n >> 8) & 255, n & 255].map((v) => Math.round(v * k));
  return `rgb(${c.join(",")})`;
}

function label(x, y, size, text, cls) {
  const el = svgEl("text", { x: f1(x), y: f1(y + size * 0.35), "text-anchor": "middle", "font-size": f1(size), class: cls });
  el.textContent = text;
  return el;
}

const stroke = (d, color, width, extra = {}) => svgEl("path", { d, fill: "none", stroke: color, "stroke-width": f1(width), "stroke-linecap": "round", "stroke-linejoin": "round", ...extra });

// The diagram alone, drawn at `w` by `h` pixels.
export function renderDiagram(diagram, { w = 290, h: ht = 168, mini = false, yards = false } = {}) {
  const L = layoutCardMarkers(diagram, { w, h: ht, mini });
  const { m: M, sy, losY } = L;
  const u = M.u;
  const svg = svgEl("svg", { class: `pc-svg${mini ? " mini" : ""}`, viewBox: `0 0 ${w} ${ht}`, width: w, height: ht, role: "img", "aria-label": `${diagram.title} offensive routes` });

  svg.append(svgEl("rect", { class: "pc-field", x: 0, y: 0, width: w, height: ht }));
  if (100 > diagram.los && 100 - diagram.los <= L.ahead + 0.01) {
    const gy = sy(100);
    svg.append(svgEl("rect", { class: "pc-zone", x: 0, y: 0, width: w, height: f1(gy) }), svgEl("line", { class: "pc-goal", x1: 0, y1: f1(gy), x2: w, y2: f1(gy) }));
  }
  for (let d = 5; d <= L.ahead; d += 5) {
    if (diagram.los + d >= 100) break;
    const y = f1(sy(diagram.los + d));
    svg.append(svgEl("line", { class: "pc-yard", x1: 0, y1: y, x2: w, y2: y }));
    if (yards) {
      // On whichever edge the routes leave clear.
      const ty = sy(diagram.los + d) - 8;
      const clearAt = (x) => !L.badges.some((b) => hits({ x, y: ty, hw: 8, hh: 6 }, b, 2)) && !L.nodes.some((n) => n.route.some((p, i) => i && segDist({ x, y: ty }, n.route[i - 1], p) < 12));
      const x = [14, w - 14].find(clearAt);
      if (x) svg.append(label(x, ty, 12, String(d), "pc-yard-n"));
    }
  }
  if (!mini) {
    let ticks = "";
    for (let d = 1; d < L.ahead; d++) {
      if (d % 5 === 0 || diagram.los + d >= 100) continue;
      const y = f1(sy(diagram.los + d));
      for (const hx of [HASH_LEFT, HASH_RIGHT]) ticks += `M${f1(L.sx(hx) - 2)},${y}h4`;
    }
    if (ticks) svg.append(svgEl("path", { class: "pc-hash", d: ticks }));
  }
  svg.append(svgEl("rect", { class: "pc-back", x: 0, y: f1(losY), width: w, height: f1(ht - losY) }));
  svg.append(svgEl("line", { class: "pc-los", x1: 0, y1: f1(losY), x2: w, y2: f1(losY) }));

  if (L.boot) {
    const [a, b, c] = L.boot;
    svg.append(svgEl("path", { class: "pc-boot", d: `M${f1(a.x)},${f1(a.y)}Q${f1(b.x)},${f1(b.y)} ${f1(c.x)},${f1(c.y)}`, "stroke-width": f1(1.6 * u) }));
    svg.append(svgEl("path", { class: "pc-boot-tip", d: arrow(b, c, 7 * u) }));
  }

  for (const n of L.nodes) {
    if (n.motion.length < 2) continue;
    const end = n.motion[n.motion.length - 1];
    svg.append(stroke(pathOf(n.motion), null, mini ? 1.2 : 1.6 * u, { class: "pc-motion", "stroke-dasharray": `${f1(2 * u)} ${f1(4 * u)}` }));
    svg.append(svgEl("circle", { class: "pc-motion-end", cx: f1(end.x), cy: f1(end.y), r: f1(mini ? 2 : 3.5 * u) }));
  }

  // Quiet routes first, the first read last and on top.
  const rank = (n) => (n.sk.readNum ? 10 - n.sk.readNum : isOpenRoute(n.sk) ? 1 : n.sk.kind === "mesh" ? 5 : 0);
  const drawn = L.nodes.filter((n) => n.route.length > 1).sort((a, b) => rank(a) - rank(b));
  for (const n of drawn) {
    const sk = n.sk;
    const pts = n.route;
    const end = pts[pts.length - 1];
    const prev = pts[pts.length - 2];
    const d = pathOf(pts);
    if (sk.kind === "block" || sk.kind === "stalk") {
      const ang = Math.atan2(end.y - prev.y, end.x - prev.x);
      const half = mini ? 3 : 5 * u;
      const nx = -Math.sin(ang) * half;
      const ny = Math.cos(ang) * half;
      svg.append(stroke(`${d}M${f1(end.x - nx)},${f1(end.y - ny)}L${f1(end.x + nx)},${f1(end.y + ny)}`, null, mini ? 1.3 : 1.8 * u, { class: "pc-block" }));
      continue;
    }
    const run = sk.kind === "mesh";
    const lead = !!sk.readNum || run;
    const width = mini ? (lead ? 1.8 : 1.3) : (run ? 3.2 : lead ? 2.4 : 1.7) * u;
    const color = run ? null : sk.color;
    const cls = run ? "pc-run" : lead ? null : "pc-other";
    if (!mini) svg.append(stroke(d, null, width + 3, { class: "pc-casing" }));
    svg.append(stroke(d, color, width, { class: cls, "stroke-dasharray": sk.kind === "check" ? `${f1(4 * u)} ${f1(4 * u)}` : null }));
    svg.append(svgEl("path", { d: arrow(prev, end, mini ? 6 : (lead ? 9 : 7.5) * u), fill: color, class: run ? "pc-run-tip" : lead ? null : "pc-other" }));
  }

  for (const o of L.linemen) {
    const r = mini ? 1.8 : M.ol;
    svg.append(svgEl("rect", { class: o.center ? "pc-ol c" : "pc-ol", x: f1(o.px - r), y: f1(o.py - r), width: f1(r * 2), height: f1(r * 2), rx: 1 }));
  }

  const { qb } = L;
  svg.append(svgEl("circle", { class: "pc-qb", cx: f1(qb.x), cy: f1(qb.y), r: f1(qb.r) }));
  if (!mini) svg.append(label(qb.x, qb.y, 11.5 * u, "Q", "pc-qb-t"));

  for (const n of L.nodes) {
    const sk = n.sk;
    const open = isOpenRoute(sk);
    if (mini) {
      svg.append(svgEl("circle", { cx: f1(n.x), cy: f1(n.y), r: 3, fill: sk.color, class: open ? "pc-dot" : "pc-dot off" }));
      continue;
    }
    const box = { x: f1(n.x - n.hw), y: f1(n.y - n.hh), width: f1(n.hw * 2), height: f1(n.hh * 2), rx: f1(n.hh) };
    const g = svgEl("g", { class: `pc-man${open ? "" : sk.kind === "mesh" ? " run" : " off"}${sk.readNum ? " read" : ""}` });
    const bg = svgEl("rect", { ...box, class: "pc-man-bg" });
    if (sk.badge) bg.style.stroke = sk.color;
    g.append(bg);
    g.append(label(n.x, n.y, M.font, sk.label, "pc-let"));
    svg.append(g);
  }

  for (const b of L.badges) {
    svg.append(svgEl("rect", { class: "pc-badge", x: f1(b.x - b.hw), y: f1(b.y - b.hh), width: f1(b.hw * 2), height: f1(b.hh * 2), rx: f1(3.5 * u), fill: deepen(b.color), stroke: b.color }));
    svg.append(label(b.x, b.y, M.badgeFont, b.text, "pc-num"));
  }
  return svg;
}

// The card's frame around the diagram, in pixels.
export const CARD_FRAME = { head: 34, headTouch: 40, facts: 46, factsSide: 132, border: 2 };

// A press with the mouse leaves no focus behind for Enter to find later.
const noFocus = (ev) => ev.preventDefault();

const tagEl = (t, word) => h("span", { class: `pc-tag${t === "Cut" ? " cut" : ""}`, text: word });

// What each drawn card with tags needs to fit its head once on the page.
const HEADS = new WeakMap();

// The card: the play's name over its route diagram. Expanded, it adds the
// drop, the protection and the snap count. `w` and `h` size the diagram.
export function renderPlayCard(diagram, { onExpand, onHear, expanded = false, w, h: ht, side = false } = {}) {
  const W = w || (expanded ? 520 : 290);
  const H = ht || Math.round(W * 0.58);
  const svg = renderDiagram(diagram, { w: W, h: H, yards: expanded });
  const spec = headSpec(diagram, { W, width: side ? W + CARD_FRAME.factsSide : W, expanded, hear: !!onHear, zoom: !!onExpand });
  const { tags, long, form, labeled } = spec;

  const head = h(
    "div",
    { class: "pc-head" },
    h(
      "div",
      { class: `pc-title${long ? " long" : ""}` },
      h("b", { text: diagram.title, title: diagram.title }),
      form ? h("span", { class: "pc-form", text: diagram.formation }) : null,
      tags.map((t) => tagEl(t, tagWord(t, expanded)))
    ),
    onHear
      ? h("button", { class: "pc-btn pc-hear", type: "button", "aria-label": "Hear the call again", "aria-keyshortcuts": "R", title: "Hear the call again (R)", onmousedown: noFocus, onclick: onHear }, icon("speaker"), labeled ? h("span", { text: "Hear call" }) : null, labeled ? kbd("R") : null)
      : null,
    onExpand
      ? h("button", { class: "pc-btn pc-zoom", type: "button", "aria-label": expanded ? "Shrink play card" : "Enlarge play card", "aria-expanded": String(expanded), title: expanded ? "Shrink (Esc)" : "Enlarge (hold Tab)", onmousedown: noFocus, onclick: onExpand }, icon(expanded ? "shrink" : "expand"))
      : null
  );
  const sheet = onExpand
    ? h("button", { class: "pc-sheet fp-play-sheet", type: "button", tabindex: "-1", "aria-expanded": String(expanded), "aria-label": expanded ? "Shrink play diagram" : "Expand play diagram", onmousedown: noFocus, onclick: onExpand }, svg)
    : h("div", { class: "pc-sheet fp-play-sheet" }, svg);
  const facts =
    expanded && diagram.facts && diagram.facts.length
      ? h("dl", { class: "pc-facts" }, diagram.facts.map(([k, v]) => h("div", {}, h("dt", { text: k }), h("dd", { text: v }))))
      : null;
  const el = h("div", { class: `pc${expanded ? " big" : ""}${side ? " pc-beside" : ""}` }, head, sheet, facts);
  if (tags.length) {
    const hear = head.querySelector(".pc-hear");
    HEADS.set(el, { diagram, spec, W, H, head, sheet, svg, hear, title: head.firstChild, kids: [...head.firstChild.childNodes], label: hear ? [...hear.childNodes].slice(1) : [], plan: null });
  }
  return el;
}

// Each string's advance per em, read off the page once.
const EMS = new Map();
export const forgetCardWidths = () => EMS.clear();

// Widths read off a card on the page, in its own pixels whatever the zoom
// or the scale of an animation. Null while the card has no layout.
function readHead(c) {
  const { spec, head, title, hear } = c;
  const outer = head.getBoundingClientRect().width;
  if (!outer || !head.offsetWidth) return null;
  const k = outer / head.offsetWidth;
  const wide = (n) => n.getBoundingClientRect().width / k;
  const room = wide(title);
  // The name gives way first, so a whole name means the line fits.
  const last = c.kids[c.kids.length - 1].getBoundingClientRect();
  const name = c.kids[0];
  const text = document.createRange();
  text.selectNodeContents(name);
  const over = (text.getBoundingClientRect().width - name.getBoundingClientRect().width) / k;
  if (over <= 0.01 && (last.right - title.getBoundingClientRect().right) / k <= 0.01) return { fits: true };
  let bare = room;
  if (c.label.length) {
    const was = wide(hear);
    for (const n of c.label) n.remove();
    bare = room + was - wide(hear);
    hear.append(...c.label);
  }
  const want = [[spec.title, 800], ...spec.tags.flatMap((t) => [[tagWord(t, true), 700], [tagWord(t, false), 700]])];
  const probes = new Map();
  for (const [str, weight] of want) {
    const key = `${weight}|${str}`;
    if (EMS.has(key) || probes.has(key)) continue;
    probes.set(key, h("b", { text: str, style: { position: "absolute", visibility: "hidden", fontSize: "100px", fontWeight: String(weight), letterSpacing: "0px" } }));
  }
  if (probes.size) {
    title.append(...probes.values());
    for (const [key, probe] of probes) EMS.set(key, wide(probe) / 100);
    for (const probe of probes.values()) probe.remove();
  }
  const measure = (str, px, track = 0, weight = 800) => {
    const em = EMS.get(`${weight}|${str}`);
    return em ? (em + String(str).length * track) * px : textWidth(str, px, track, weight);
  };
  return { fits: false, room, bare, width: head.offsetWidth, measure };
}

// Gives the name and every tag of a card on the page room to be read. A
// head whose name and tags already fit on one line is left as it is.
export function fitPlayCard(el, { touch = false } = {}) {
  const c = HEADS.get(el);
  if (!c) return null;
  const { spec, head, title, sheet } = c;
  if (c.plan && !c.plan.plain) {
    title.className = `pc-title${spec.long ? " long" : ""}`;
    c.kids[0].removeAttribute("style");
    title.replaceChildren(...c.kids);
    if (c.hear) c.hear.append(...c.label);
    if (c.strip) c.strip.remove();
    c.strip = null;
    if (sheet.firstChild !== c.svg) sheet.replaceChildren(c.svg);
  }
  const seen = readHead(c);
  const plan = planHead(spec, { touch, seen: seen || {} });
  c.plan = plan;
  if (plan.plain) return plan;

  const tags = spec.tags.map((t, i) => tagEl(t, plan.words[i]));
  if (!plan.labeled) for (const n of c.label) n.remove();
  const name = c.kids[0];
  if (plan.mode === "row") {
    title.replaceChildren(name, ...tags);
    return plan;
  }
  name.style.fontSize = `${plan.size}px`;
  const cls = `pc-tags${plan.tight ? " tight" : ""}`;
  const group = h("div", { class: cls }, tags.slice(plan.beside));
  if (plan.mode === "stack") {
    title.className = "pc-title pc-stack";
    title.replaceChildren(plan.beside ? h("div", { class: `${cls} pc-lead` }, name, tags.slice(0, plan.beside)) : name, group);
    return plan;
  }
  title.className = `pc-title pc-alone${plan.wrap ? " wrap" : ""}`;
  title.replaceChildren(name);
  group.classList.add("pc-strip");
  group.style.height = `${plan.strip}px`;
  c.strip = group;
  head.after(group);
  // The row of tags comes out of the diagram, so the card keeps its size.
  sheet.replaceChildren(renderDiagram(c.diagram, { w: c.W, h: c.H - plan.strip, yards: spec.expanded }));
  return plan;
}
