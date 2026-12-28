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
import { h } from "../../js/ui/dom.js";

const CUT_KEEP = new Set(["personnel", "formation", "strength", "motion", "concept"]);
const DEPTH_BACK = 7.5;
const DEPTH_AHEAD = 20.5;
let svgNs = null;

// Toggle + hold controller for the play card: pinned open by default before
// the snap, W or Play toggles it, Tab holds it up if closed, Esc or snapping
// closes it.
export function createPlayCard({ defaultOpen = true } = {}) {
  let pinned = !!defaultOpen;
  let held = false;
  return {
    get pinned() {
      return pinned;
    },
    get held() {
      return held;
    },
    open() {
      pinned = true;
      held = false;
      return true;
    },
    toggle() {
      pinned = !pinned;
      if (!pinned) held = false;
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
    const rp = buildRoutePath(key, side, startX, state.los);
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
    const color = readNum ? readColor(readNum) : kind === "check" ? "#475569" : "#182842";
    skills.push({ id: p.id, label: p.label, x: p.x, y: p.y, motion, route: pts, name, kind, readNum, color });
  }
  skills.sort((a, b) => a.x - b.x);

  return { title, subtitle, tags, words, los: state.los, ballX: state.ballX, minY, maxY, linemen, qb, skills };
}

// The call as the radio reads it in a hurry-up or no-huddle snap: the
// formation, the motion and the play. The route tags stay on the play card.
const HURRY_KEEP = new Set(["formation", "strength", "motion", "concept"]);
const FULL_DETAIL = new Set(["Close", "Back Strong", "Back Weak"]);
export function hurryCall(call) {
  if (!Array.isArray(call)) return call;
  const short = call.filter((tk) => HURRY_KEEP.has(tk.kind) && !(tk.kind === "formation" && FULL_DETAIL.has(tk.text)));
  return short.some((tk) => tk.kind === "concept") ? short : call;
}

// The line under the card's title: the formation and protection as called.
export function cardCall(diagram) {
  const said = diagram.words.filter((tk) => tk.kind === "formation" || tk.kind === "strength" || tk.kind === "protection" || tk.kind === "motion").map((tk) => tk.text);
  return said.length ? said.join(" · ") : diagram.subtitle;
}

const FACE = '"Barlow Condensed", "Arial Narrow", sans-serif';

function svgEl(tag, attrs = {}) {
  if (!svgNs) {
    const existing = document.querySelector("svg");
    svgNs = existing ? existing.namespaceURI : document.createRange().createContextualFragment("<svg></svg>").firstChild.namespaceURI;
  }
  const el = document.createElementNS(svgNs, tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v !== null && v !== undefined) el.setAttribute(k, String(v));
  }
  return el;
}

function arrowPoints(a, b, size = 7.5) {
  const ang = Math.atan2(b.y - a.y, b.x - a.x);
  const tipX = b.x + Math.cos(ang) * 1.5;
  const tipY = b.y + Math.sin(ang) * 1.5;
  const lx = tipX - Math.cos(ang - 0.45) * size;
  const ly = tipY - Math.sin(ang - 0.45) * size;
  const rx = tipX - Math.cos(ang + 0.45) * size;
  const ry = tipY - Math.sin(ang + 0.45) * size;
  return `${tipX.toFixed(1)},${tipY.toFixed(1)} ${lx.toFixed(1)},${ly.toFixed(1)} ${rx.toFixed(1)},${ry.toFixed(1)}`;
}

function blockBar(a, b, half = 5.5) {
  const ang = Math.atan2(b.y - a.y, b.x - a.x);
  const nx = -Math.sin(ang) * half;
  const ny = Math.cos(ang) * half;
  return { x1: b.x - nx, y1: b.y - ny, x2: b.x + nx, y2: b.y + ny };
}

const CARD_W = 380;
const CARD_H = 184;
const CARD_PAD_X = 14;
const CARD_PAD_TOP = 12;
const CARD_PAD_BOT = 12;

export function layoutCardMarkers(diagram) {
  const spanY = Math.max(1, diagram.maxY - diagram.minY);
  const sx = (x) => CARD_PAD_X + (x / FIELD_WIDTH) * (CARD_W - CARD_PAD_X * 2);
  const sy = (y) => CARD_H - CARD_PAD_BOT - ((y - diagram.minY) / spanY) * (CARD_H - CARD_PAD_TOP - CARD_PAD_BOT);
  const centerOl = diagram.linemen.find((o) => o.center);
  const qx = sx(diagram.qb.x);
  const qy = centerOl ? Math.max(sy(diagram.qb.y), sy(centerOl.y) + 12.5) : sy(diagram.qb.y);
  const anchors = [{ x: qx, y: qy, r: 8.5 }];
  const nodes = diagram.skills.map((sk) => {
    const wide = sk.label.length > 1;
    return { sk, wide, r: wide ? 13 : 11, x: sx(sk.x), y: sy(sk.y) };
  });
  for (let pass = 0; pass < 8; pass++) {
    for (const a of nodes) {
      for (const o of anchors) {
        const dx = a.x - o.x;
        const dy = a.y - o.y;
        const need = a.r + o.r + 2;
        const dist = Math.hypot(dx, dy);
        if (dist < need) {
          const push = need - dist;
          const dirX = Math.abs(dx) > 0.5 ? Math.sign(dx) : a.sk.x >= diagram.qb.x ? 1 : -1;
          a.x = Math.max(CARD_PAD_X + a.r, Math.min(CARD_W - CARD_PAD_X - a.r, a.x + dirX * push));
        }
      }
    }
    for (let i = 0; i < nodes.length; i++) {
      for (let j = i + 1; j < nodes.length; j++) {
        const a = nodes[i];
        const b = nodes[j];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const need = a.r + b.r + 2;
        const dist = Math.hypot(dx, dy);
        if (dist < need) {
          const half = (need - dist) * 0.55;
          const nx = dist > 0.5 ? dx / dist : 1;
          const ny = dist > 0.5 ? dy / dist : 0;
          a.x = Math.max(CARD_PAD_X + a.r, Math.min(CARD_W - CARD_PAD_X - a.r, a.x - nx * half));
          b.x = Math.max(CARD_PAD_X + b.r, Math.min(CARD_W - CARD_PAD_X - b.r, b.x + nx * half));
          a.y = Math.max(CARD_PAD_TOP + 8, Math.min(CARD_H - CARD_PAD_BOT - 8, a.y - ny * half));
          b.y = Math.max(CARD_PAD_TOP + 8, Math.min(CARD_H - CARD_PAD_BOT - 8, b.y + ny * half));
        }
      }
    }
  }
  return { sx, sy, centerY: centerOl ? sy(centerOl.y) : null, qb: { x: qx, y: qy }, nodes };
}

// Render the wristband DOM element (laminated sleeve with playcall in words,
// SVG route diagram, and skill assignment list).
export function renderPlayCard(diagram, { onClose, routes = false } = {}) {
  const W = CARD_W;
  const H = CARD_H;
  const PAD_X = CARD_PAD_X;
  const PAD_TOP = CARD_PAD_TOP;
  const PAD_BOT = CARD_PAD_BOT;
  const layout = layoutCardMarkers(diagram);
  const { sx, sy } = layout;

  const svg = svgEl("svg", { class: "fp-play-svg", viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": `${diagram.title} offensive routes` });

  // Crisp laminated ivory-white sideline play card surface.
  svg.append(svgEl("rect", { x: 0, y: 0, width: W, height: H, rx: 0, fill: "#faf9f5" }));

  // Sidelines.
  svg.append(svgEl("line", { x1: sx(0), y1: 6, x2: sx(0), y2: H - 6, stroke: "#cbd7e8", "stroke-width": 1.2 }));
  svg.append(svgEl("line", { x1: sx(FIELD_WIDTH), y1: 6, x2: sx(FIELD_WIDTH), y2: H - 6, stroke: "#cbd7e8", "stroke-width": 1.2 }));

  // 5-yard horizontal reference lines ahead of the line of scrimmage.
  for (let d = 5; d <= 20; d += 5) {
    const fy = diagram.los + d;
    if (fy > diagram.maxY - 0.5) break;
    const py = sy(fy);
    svg.append(svgEl("line", { x1: sx(0), y1: py.toFixed(1), x2: sx(FIELD_WIDTH), y2: py.toFixed(1), stroke: "#dce5f2", "stroke-width": 1, "stroke-dasharray": "3 3" }));
    const lbl = svgEl("text", { x: 4, y: (py + 3).toFixed(1), fill: "#4d5f7a", "font-size": 11, "font-weight": 700, "font-family": FACE });
    lbl.textContent = `+${d}`;
    svg.append(lbl);
  }

  // Hash marks along the field.
  for (let d = -5; d <= 20; d += 2.5) {
    const fy = diagram.los + d;
    if (fy < diagram.minY + 0.5 || fy > diagram.maxY - 0.5) continue;
    const py = sy(fy);
    for (const hx of [HASH_LEFT, HASH_RIGHT]) {
      const px = sx(hx);
      svg.append(svgEl("line", { x1: (px - 2.5).toFixed(1), y1: py.toFixed(1), x2: (px + 2.5).toFixed(1), y2: py.toFixed(1), stroke: "#bccbe0", "stroke-width": 1 }));
    }
  }

  // Goal line when inside the red zone.
  if (100 > diagram.minY && 100 <= diagram.maxY) {
    const gy = sy(100);
    svg.append(svgEl("line", { x1: sx(0), y1: gy.toFixed(1), x2: sx(FIELD_WIDTH), y2: gy.toFixed(1), stroke: "#c2590a", "stroke-width": 2 }));
    const gl = svgEl("text", { x: W - 18, y: (gy - 3).toFixed(1), fill: "#c2590a", "font-size": 11, "font-weight": 800, "font-family": FACE });
    gl.textContent = "GL";
    svg.append(gl);
  }

  // Line of scrimmage.
  const losY = sy(diagram.los);
  svg.append(svgEl("line", { x1: sx(0), y1: losY.toFixed(1), x2: sx(FIELD_WIDTH), y2: losY.toFixed(1), stroke: "#2563eb", "stroke-width": 1.8, opacity: 0.78 }));

  // QB bootleg rollout stem when the play rolls him out.
  if (diagram.qb.bootDir) {
    const q0 = { x: sx(diagram.qb.x), y: sy(diagram.qb.y) };
    const q1 = { x: sx(diagram.qb.x + diagram.qb.bootDir * 6.5), y: sy(diagram.qb.y - 2.2) };
    const q2 = { x: sx(diagram.qb.x + diagram.qb.bootDir * 10.5), y: sy(diagram.qb.y - 0.6) };
    svg.append(svgEl("path", { d: `M${q0.x.toFixed(1)},${q0.y.toFixed(1)} Q${q1.x.toFixed(1)},${q1.y.toFixed(1)} ${q2.x.toFixed(1)},${q2.y.toFixed(1)}`, fill: "none", stroke: "#475569", "stroke-width": 1.7, "stroke-dasharray": "4 3" }));
    svg.append(svgEl("polygon", { points: arrowPoints(q1, q2, 6), fill: "#475569" }));
  }

  // Pre-snap motion paths (drawn under routes, tucked clearly behind the LOS line).
  for (const sk of diagram.skills) {
    if (sk.motion.length < 2) continue;
    const mpts = sk.motion.map((p) => ({ x: sx(p.x), y: sy(Math.min(p.y, diagram.los - 0.75)) }));
    const d = mpts.map((p, i) => `${i ? "L" : "M"}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");
    svg.append(svgEl("path", { d, fill: "none", stroke: "#7c5a2b", "stroke-width": 1.8, "stroke-dasharray": "3 3", "stroke-linecap": "round" }));
    const prev = mpts[mpts.length - 2];
    const end = mpts[mpts.length - 1];
    svg.append(svgEl("polygon", { points: arrowPoints(prev, end, 5.5), fill: "#7c5a2b" }));
  }

  // Routes, blocks, and mesh tracks (read-ordered routes tinted by progression).
  const readBadges = [];
  for (const sk of diagram.skills) {
    if (sk.route.length < 2) continue;
    const rpts = sk.route.map((p) => ({ x: sx(p.x), y: sy(p.y) }));
    const d = rpts.map((p, i) => `${i ? "L" : "M"}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");
    const prev = rpts[rpts.length - 2];
    const end = rpts[rpts.length - 1];
    if (sk.kind === "block" || sk.kind === "stalk") {
      svg.append(svgEl("path", { d, fill: "none", stroke: "#64748b", "stroke-width": 1.8, "stroke-linecap": "round" }));
      const bar = blockBar(prev, end, 5.5);
      svg.append(svgEl("line", { x1: bar.x1.toFixed(1), y1: bar.y1.toFixed(1), x2: bar.x2.toFixed(1), y2: bar.y2.toFixed(1), stroke: "#64748b", "stroke-width": 2.2, "stroke-linecap": "round" }));
    } else if (sk.kind === "mesh") {
      svg.append(svgEl("path", { d, fill: "none", stroke: "#182842", "stroke-width": 2.8, "stroke-linecap": "round", "stroke-linejoin": "round" }));
      svg.append(svgEl("polygon", { points: arrowPoints(prev, end, 8), fill: "#182842" }));
    } else {
      const dashed = sk.kind === "check";
      const stroke = sk.color || (dashed ? "#475569" : "#111c30");
      svg.append(svgEl("path", { d, fill: "none", stroke, "stroke-width": dashed ? 2 : 2.6, "stroke-dasharray": dashed ? "5 4" : null, "stroke-linecap": "round", "stroke-linejoin": "round" }));
      svg.append(svgEl("polygon", { points: arrowPoints(prev, end, dashed ? 6.5 : 7.8), fill: stroke }));
      if (sk.readNum) {
        const bx = Math.max(14, Math.min(W - 14, end.x));
        const by = Math.max(13, Math.min(H - 14, end.y - 10));
        readBadges.push({ n: sk.readNum, x: bx, y: by, color: stroke });
      }
    }
  }

  // Football at the center.
  svg.append(svgEl("ellipse", { cx: sx(diagram.ballX).toFixed(1), cy: (losY - 1).toFixed(1), rx: 3.4, ry: 2.1, fill: "#8a4218", stroke: "#faf9f5", "stroke-width": 0.7 }));

  // Offensive line (5 squares; center filled solid).
  for (const ol of diagram.linemen) {
    const px = sx(ol.x);
    const py = sy(ol.y);
    svg.append(svgEl("rect", { x: (px - 4.5).toFixed(1), y: (py - 4.5).toFixed(1), width: 9, height: 9, rx: 2, fill: ol.center ? "#14233d" : "#faf9f5", stroke: "#14233d", "stroke-width": 1.6 }));
  }

  // Quarterback marker (nudged clear below the center square under center).
  const { x: qx, y: qy } = layout.qb;
  svg.append(svgEl("circle", { cx: qx.toFixed(1), cy: qy.toFixed(1), r: 6.5, fill: "#faf9f5", stroke: "#14233d", "stroke-width": 1.8 }));
  const qt = svgEl("text", { x: qx.toFixed(1), y: (qy + 3.2).toFixed(1), "text-anchor": "middle", fill: "#14233d", "font-size": 10, "font-weight": 800, "font-family": FACE });
  qt.textContent = "Q";
  svg.append(qt);

  // Offensive skill badges (position letter at alignment).
  for (const n of layout.nodes) {
    const fill = n.sk.readNum ? n.sk.color : "#14233d";
    svg.append(svgEl("rect", { x: (n.x - (n.wide ? 13 : 10.5)).toFixed(1), y: (n.y - 10).toFixed(1), width: n.wide ? 26 : 21, height: 20, rx: 2, fill, stroke: "#faf9f5", "stroke-width": 1.5 }));
    const txt = svgEl("text", { x: n.x.toFixed(1), y: (n.y + 5.5).toFixed(1), "text-anchor": "middle", fill: "#ffffff", "font-size": n.wide ? 14 : 16, "font-weight": 800, "font-family": FACE });
    txt.textContent = n.sk.label;
    svg.append(txt);
  }

  // Read-order badges near each route's break/tip, separated slightly if crowded.
  for (let i = 0; i < readBadges.length; i++) {
    for (let j = 0; j < i; j++) {
      const a = readBadges[i];
      const b = readBadges[j];
      if (Math.hypot(a.x - b.x, a.y - b.y) < 20) a.y = Math.max(13, b.y - 20);
    }
  }
  for (const rb of readBadges) {
    svg.append(svgEl("circle", { cx: rb.x.toFixed(1), cy: rb.y.toFixed(1), r: 10, fill: rb.color, stroke: "#f8f6ef", "stroke-width": 1.5 }));
    const num = svgEl("text", { x: rb.x.toFixed(1), y: (rb.y + 5).toFixed(1), "text-anchor": "middle", fill: "#ffffff", "font-size": 14, "font-weight": 800, "font-family": FACE });
    num.textContent = String(rb.n);
    svg.append(num);
  }

  const cut = diagram.words.some((tk) => tk.kind === "cut");
  const tags = cut ? [...diagram.tags, "Cut"] : diagram.tags;
  const head = h(
    "div",
    { class: "fp-play-head" },
    h(
      "div",
      { class: "fp-play-title" },
      h("b", { text: diagram.title }),
      ...tags.map((t) => h("span", { class: "fp-play-tag", text: t }))
    ),
    onClose ? h("button", { class: "fp-play-close", type: "button", "aria-label": "Hide play diagram", text: "×", onclick: onClose }) : null
  );

  const call = h("p", { class: "fp-play-call", text: cardCall(diagram) });
  const routeList = routes && h(
    "ol",
    { class: "fp-play-routes" },
    diagram.skills
      .slice()
      .sort((a, b) => (a.readNum || 9) - (b.readNum || 9) || a.x - b.x)
      .map((sk) => h("li", { vars: { "--c": sk.readNum ? sk.color : "#5b6470" } }, h("b", { text: sk.label }), h("span", { text: sk.name })))
  );
  return h("div", { class: "fp-play-card" }, head, call, h("div", { class: "fp-play-sheet" }, svg), routeList || null);
}
