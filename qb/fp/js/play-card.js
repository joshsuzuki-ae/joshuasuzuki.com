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

  // What the expanded card says under the diagram, from the words that got through.
  const said = (kind) => (words.find((w) => w.kind === kind) || {}).text || "";
  const facts = [
    ["Drop", d ? d.name : ""],
    ["Protection", said("protection")],
    ["Snap count", said("count")],
  ].filter((f) => f[1]);

  return { title, subtitle, facts, tags, words, los: state.los, ballX: state.ballX, minY, maxY, linemen, qb, skills };
}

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
const CARD_H = 200;
const CARD_PAD_X = 12;
const CARD_PAD_TOP = 14;
const CARD_PAD_BOT = 14;
const FACE = '"Barlow Condensed", "Arial Narrow", sans-serif';
const INK = "#151920";
const GREY = "#5d6673";

// `size` scales the markers: the compact card is shown smaller than it is
// drawn, so its letters are drawn larger to stay readable.
export function layoutCardMarkers(diagram, size = 1) {
  const back = Math.max(1, diagram.los - diagram.minY);
  const ahead = Math.max(1, diagram.maxY - diagram.los);
  const room = CARD_H - CARD_PAD_TOP - CARD_PAD_BOT;
  // The backfield gets more than its share of the depth, so the men there don't pile up.
  const low = room * 0.36;
  const losY = CARD_H - CARD_PAD_BOT - low;
  const sx = (x) => CARD_PAD_X + (x / FIELD_WIDTH) * (CARD_W - CARD_PAD_X * 2);
  const sy = (y) => (y >= diagram.los ? losY - ((y - diagram.los) / ahead) * (room - low) : losY + ((diagram.los - y) / back) * low);
  const inX = (x, r) => Math.max(r + 2, Math.min(CARD_W - r - 2, x));
  const inY = (y, r) => Math.max(r + 2, Math.min(CARD_H - r - 2, y));
  const centerOl = diagram.linemen.find((o) => o.center);
  const qx = sx(diagram.qb.x);
  const qr = 9 * size;
  const qy = centerOl ? Math.max(sy(diagram.qb.y), sy(centerOl.y) + 6 + qr + 3) : sy(diagram.qb.y);
  const anchors = [{ x: qx, y: qy, r: qr }];
  const nodes = diagram.skills.map((sk) => {
    const wide = sk.label.length > 1;
    const r = (wide ? 13 : 11) * size;
    return { sk, wide, r, x: inX(sx(sk.x), r), y: inY(sy(sk.y), r) };
  });
  for (let pass = 0; pass < 12; pass++) {
    for (const a of nodes) {
      for (const o of anchors) {
        const dx = a.x - o.x;
        const dy = a.y - o.y;
        const need = a.r + o.r + 2;
        const dist = Math.hypot(dx, dy);
        if (dist < need) {
          const dirX = Math.abs(dx) > 0.5 ? Math.sign(dx) : a.sk.x >= diagram.qb.x ? 1 : -1;
          a.x = inX(o.x + dirX * Math.sqrt(Math.max(0, need * need - dy * dy)), a.r);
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
          a.x = inX(a.x - nx * half, a.r);
          b.x = inX(b.x + nx * half, b.r);
          a.y = inY(a.y - ny * half, a.r);
          b.y = inY(b.y + ny * half, b.r);
        }
      }
    }
  }
  return { sx, sy, centerY: centerOl ? sy(centerOl.y) : null, qb: { x: qx, y: qy, r: qr }, nodes };
}

const f1 = (v) => v.toFixed(1);
const pathOf = (pts) => pts.map((p, i) => `${i ? "L" : "M"}${f1(p.x)},${f1(p.y)}`).join(" ");

function cardText(x, y, size, fill, text, anchor = "middle") {
  const el = svgEl("text", { x: f1(x), y: f1(y + size * 0.34), "text-anchor": anchor, fill, "font-size": f1(size), "font-weight": 800, "font-family": FACE });
  el.textContent = text;
  return el;
}

// Render the wristband: the play's name over its route diagram. Expanded, it
// adds the drop, the protection and the snap count.
export function renderPlayCard(diagram, { onClose, onExpand, onHear, expanded = false, size = 1.35 } = {}) {
  const W = CARD_W;
  const H = CARD_H;
  const layout = layoutCardMarkers(diagram, size);
  const { sx, sy } = layout;
  const at = (p) => ({ x: sx(p.x), y: sy(p.y) });

  const svg = svgEl("svg", { class: "fp-play-svg", viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": `${diagram.title} offensive routes` });

  // Crisp laminated ivory-white sideline play card surface.
  svg.append(svgEl("rect", { x: 0, y: 0, width: W, height: H, fill: "#faf9f5" }));

  // 5-yard reference lines ahead of the line of scrimmage.
  for (let d = 5; d <= 20; d += 5) {
    const fy = diagram.los + d;
    if (fy > diagram.maxY - 0.5) break;
    const py = f1(sy(fy));
    svg.append(svgEl("line", { x1: 0, y1: py, x2: W, y2: py, stroke: "#e1e3e6", "stroke-width": 1.2 }));
    if (expanded && d % 10 === 0) svg.append(cardText(4, sy(fy) - 6, 11, GREY, String(d), "start"));
  }

  // Hash marks along the field.
  for (let d = 2.5; d <= 20; d += 2.5) {
    const fy = diagram.los + d;
    if (fy > diagram.maxY - 0.5) continue;
    const py = f1(sy(fy));
    for (const hx of [HASH_LEFT, HASH_RIGHT]) {
      const px = sx(hx);
      svg.append(svgEl("line", { x1: f1(px - 2.5), y1: py, x2: f1(px + 2.5), y2: py, stroke: "#c9cdd3", "stroke-width": 1 }));
    }
  }

  // Goal line when inside the red zone.
  if (100 > diagram.minY && 100 <= diagram.maxY) {
    const gy = sy(100);
    svg.append(svgEl("rect", { x: 0, y: 0, width: W, height: f1(gy), fill: "#e9ebee" }));
    svg.append(svgEl("line", { x1: 0, y1: f1(gy), x2: W, y2: f1(gy), stroke: INK, "stroke-width": 2.2 }));
  }

  // Line of scrimmage.
  const losY = sy(diagram.los);
  svg.append(svgEl("line", { x1: 0, y1: f1(losY), x2: W, y2: f1(losY), stroke: "#2563eb", "stroke-width": 2, opacity: 0.7 }));

  // QB bootleg rollout stem when the play rolls him out.
  if (diagram.qb.bootDir) {
    const q0 = at(diagram.qb);
    const q1 = at({ x: diagram.qb.x + diagram.qb.bootDir * 6.5, y: diagram.qb.y - 2.2 });
    const q2 = at({ x: diagram.qb.x + diagram.qb.bootDir * 10.5, y: diagram.qb.y - 0.6 });
    svg.append(svgEl("path", { d: `M${f1(q0.x)},${f1(q0.y)} Q${f1(q1.x)},${f1(q1.y)} ${f1(q2.x)},${f1(q2.y)}`, fill: "none", stroke: GREY, "stroke-width": 2, "stroke-dasharray": "4 3" }));
    svg.append(svgEl("polygon", { points: arrowPoints(q1, q2, 7), fill: GREY }));
  }

  // Pre-snap motion paths (drawn under routes, tucked clearly behind the LOS line).
  for (const sk of diagram.skills) {
    if (sk.motion.length < 2) continue;
    const mpts = sk.motion.map((p) => ({ x: sx(p.x), y: sy(Math.min(p.y, diagram.los - 0.75)) }));
    svg.append(svgEl("path", { d: pathOf(mpts), fill: "none", stroke: "#7c5a2b", "stroke-width": 2, "stroke-dasharray": "3 3", "stroke-linecap": "round" }));
    svg.append(svgEl("polygon", { points: arrowPoints(mpts[mpts.length - 2], mpts[mpts.length - 1], 6.5), fill: "#7c5a2b" }));
  }

  // Routes, blocks, and mesh tracks (read-ordered routes tinted by progression).
  const readBadges = [];
  const br = 10 * size;
  for (const sk of diagram.skills) {
    if (sk.route.length < 2) continue;
    const rpts = sk.route.map(at);
    const d = pathOf(rpts);
    const prev = rpts[rpts.length - 2];
    const end = rpts[rpts.length - 1];
    if (sk.kind === "block" || sk.kind === "stalk") {
      svg.append(svgEl("path", { d, fill: "none", stroke: GREY, "stroke-width": 2.2, "stroke-linecap": "round" }));
      const bar = blockBar(prev, end, 6.5);
      svg.append(svgEl("line", { x1: f1(bar.x1), y1: f1(bar.y1), x2: f1(bar.x2), y2: f1(bar.y2), stroke: GREY, "stroke-width": 2.6, "stroke-linecap": "round" }));
    } else if (sk.kind === "mesh") {
      svg.append(svgEl("path", { d, fill: "none", stroke: INK, "stroke-width": 3.4, "stroke-linecap": "round", "stroke-linejoin": "round" }));
      svg.append(svgEl("polygon", { points: arrowPoints(prev, end, 10), fill: INK }));
    } else {
      const dashed = sk.kind === "check";
      const stroke = sk.color || (dashed ? GREY : INK);
      svg.append(svgEl("path", { d, fill: "none", stroke, "stroke-width": dashed ? 2.4 : 3.2, "stroke-dasharray": dashed ? "5 4" : null, "stroke-linecap": "round", "stroke-linejoin": "round" }));
      svg.append(svgEl("polygon", { points: arrowPoints(prev, end, dashed ? 8 : 10), fill: stroke }));
      if (sk.readNum) {
        // Beside the arrowhead, on whichever side is clear of the other markers.
        const ang = Math.atan2(end.y - prev.y, end.x - prev.x);
        const taken = [...layout.nodes, layout.qb, ...readBadges];
        let spot = null;
        let room = -Infinity;
        for (const turn of [Math.PI / 2, -Math.PI / 2, 0, Math.PI * 0.75, -Math.PI * 0.75]) {
          const x = Math.max(br + 2, Math.min(W - br - 2, end.x + Math.cos(ang + turn) * (br + 5)));
          const y = Math.max(br + 2, Math.min(H - br - 2, end.y + Math.sin(ang + turn) * (br + 5)));
          const gap = Math.min(99, ...taken.map((o) => Math.hypot(o.x - x, o.y - y) - o.r - br));
          if (gap > room + 0.5) {
            room = gap;
            spot = { x, y };
          }
          if (gap >= 2) break;
        }
        readBadges.push({ n: sk.readNum, ...spot, r: br, color: stroke });
      }
    }
  }

  // Offensive line (5 squares; center filled solid).
  for (const ol of diagram.linemen) {
    svg.append(svgEl("rect", { x: f1(sx(ol.x) - 4), y: f1(sy(ol.y) - 4), width: 8, height: 8, fill: ol.center ? INK : "#faf9f5", stroke: INK, "stroke-width": 1.6 }));
  }

  // Quarterback marker (nudged clear below the center square under center).
  const { x: qx, y: qy, r: qr } = layout.qb;
  svg.append(svgEl("circle", { cx: f1(qx), cy: f1(qy), r: f1(qr), fill: "#faf9f5", stroke: INK, "stroke-width": 2 }));
  svg.append(cardText(qx, qy, 13 * size, INK, "Q"));

  // Offensive skill badges (position letter at alignment).
  for (const n of layout.nodes) {
    const fill = n.sk.readNum ? n.sk.color : INK;
    const hw = (n.wide ? 13 : 10.5) * size;
    const hh = 10.5 * size;
    svg.append(svgEl("rect", { x: f1(n.x - hw), y: f1(n.y - hh), width: f1(hw * 2), height: f1(hh * 2), rx: 3, fill, stroke: "#faf9f5", "stroke-width": 2 }));
    svg.append(cardText(n.x, n.y, (n.wide ? 14.5 : 16) * size, "#ffffff", n.sk.label));
  }

  // Read-order badges beside each route's end.
  for (const rb of readBadges) {
    svg.append(svgEl("circle", { cx: f1(rb.x), cy: f1(rb.y), r: f1(rb.r), fill: "#faf9f5", stroke: rb.color, "stroke-width": 2.6 }));
    svg.append(cardText(rb.x, rb.y, 15 * size, INK, String(rb.n)));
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
    onHear ? h("button", { class: "fp-play-hear", type: "button", "aria-label": "Hear the call again", title: "Hear the call again", onclick: onHear }, h("i", { "aria-hidden": "true" }), expanded ? "Hear call" : null) : null,
    onClose ? h("button", { class: "fp-play-close", type: "button", "aria-label": "Hide play diagram", text: "×", onclick: onClose }) : null
  );
  const sheet = onExpand
    ? h("button", { class: "fp-play-sheet", type: "button", "aria-expanded": String(expanded), "aria-label": expanded ? "Shrink play diagram" : "Expand play diagram", onclick: onExpand }, svg, h("i", { class: "fp-play-zoom", "aria-hidden": "true" }))
    : h("div", { class: "fp-play-sheet" }, svg);
  const facts = expanded && diagram.facts && diagram.facts.length
    ? h("dl", { class: "fp-play-facts" }, diagram.facts.map(([k, v]) => h("div", {}, h("dt", { text: k }), h("dd", { text: v }))))
    : null;

  return h("div", { class: "fp-play-card" }, head, sheet, facts);
}
