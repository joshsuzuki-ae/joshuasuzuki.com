// The inside of the helmet and the rush felt at its edges. Both are drawn
// once and only faded or moved afterward. The pure parts run under Node.
import { svg } from "./kit.js";

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const f = (v) => (Math.round(v * 10) / 10).toString();

// The opening he looks through, in a box 1000 units tall: a brow that dips
// at the temples and cheek pads that close in toward the bottom corners.
export function frameShape(aspect) {
  const H = 1000;
  const W = Math.round(H * clamp(aspect || 1.6, 0.4, 3.2));
  const upright = W < H;
  const u = Math.min(W, H) / 1000;
  const side = (upright ? 10 : 16) * u;
  const brow = (upright ? 14 : 20) * u;
  const temple = (upright ? 80 : 130) * u;
  const cheek = (upright ? 80 : 160) * u;
  const chin = (upright ? 14 : 22) * u;
  const mid = W / 2;
  const L = (x) => f(x);
  const R = (x) => f(W - x);
  const hole = [
    `M${f(mid)},${f(brow)}`,
    `C${f(W * 0.72)},${f(brow)} ${R(temple * 1.5)},${f(brow + temple * 0.12)} ${R(temple * 0.55)},${f(brow + temple * 0.62)}`,
    `C${R(side * 1.6)},${f(brow + temple * 1.05)} ${R(side)},${f(H * 0.3)} ${R(side)},${f(H * 0.46)}`,
    `C${R(side)},${f(H * 0.66)} ${R(side + cheek * 0.12)},${f(H * 0.8)} ${R(cheek * 0.62)},${f(H - chin - cheek * 0.5)}`,
    `C${R(cheek * 1.05)},${f(H - chin - cheek * 0.08)} ${R(cheek * 1.7)},${f(H - chin)} ${f(mid)},${f(H - chin)}`,
    `C${L(cheek * 1.7)},${f(H - chin)} ${L(cheek * 1.05)},${f(H - chin - cheek * 0.08)} ${L(cheek * 0.62)},${f(H - chin - cheek * 0.5)}`,
    `C${L(side + cheek * 0.12)},${f(H * 0.8)} ${L(side)},${f(H * 0.66)} ${L(side)},${f(H * 0.46)}`,
    `C${L(side)},${f(H * 0.3)} ${L(side * 1.6)},${f(brow + temple * 1.05)} ${L(temple * 0.55)},${f(brow + temple * 0.62)}`,
    `C${L(temple * 1.5)},${f(brow + temple * 0.12)} ${f(W * 0.28)},${f(brow)} ${f(mid)},${f(brow)}Z`,
  ].join(" ");
  const pad = 400;
  const shell = `M${-pad},${-pad}H${W + pad}V${H + pad}H${-pad}Z ${hole}`;
  // The facemask: one bar low across the opening. It is too near the eyes to
  // be in focus, and fades out over the middle.
  const y0 = H * (upright ? 0.84 : 0.76);
  const y1 = H * (upright ? 0.92 : 0.92);
  const bar = `M${-40},${f(y0)} C${f(W * 0.18)},${f(y1)} ${f(W * 0.82)},${f(y1)} ${W + 40},${f(y0)}`;
  return { W, H, u, hole, shell, bar };
}

export function createFrame(el) {
  let built = 0;
  function build() {
    const w = el.clientWidth || window.innerWidth;
    const h = el.clientHeight || window.innerHeight;
    const aspect = w / Math.max(1, h);
    if (Math.abs(aspect - built) < 0.02) return;
    built = aspect;
    const s = frameShape(aspect);
    const stop = (o, c, a) => svg("stop", { offset: o, "stop-color": c, "stop-opacity": a });
    const blur = (id, r) => svg("filter", { id, x: "-20%", y: "-20%", width: "140%", height: "140%", "color-interpolation-filters": "sRGB" }, svg("feGaussianBlur", { stdDeviation: f(r * s.u) }));
    const defs = svg(
      "defs",
      {},
      blur("hud-fr-soft", 20),
      blur("hud-fr-wide", 60),
      blur("hud-fr-bar", 9),
      svg("linearGradient", { id: "hud-fr-fade", x1: 0, x2: 1, y1: 0, y2: 0 }, stop(0, "#fff", 1), stop(0.14, "#fff", 0.9), stop(0.3, "#fff", 0.3), stop(0.42, "#fff", 0), stop(0.58, "#fff", 0), stop(0.7, "#fff", 0.3), stop(0.86, "#fff", 0.9), stop(1, "#fff", 1)),
      svg("mask", { id: "hud-fr-mask", maskUnits: "userSpaceOnUse", x: 0, y: 0, width: s.W, height: s.H }, svg("rect", { x: 0, y: 0, width: s.W, height: s.H, fill: "url(#hud-fr-fade)" })),
      svg("linearGradient", { id: "hud-fr-rim", x1: 0, x2: 0, y1: 0, y2: 1 }, stop(0, "#8fa3c0", 0.04), stop(0.5, "#8fa3c0", 0.08), stop(1, "#a9bad2", 0.26))
    );
    const mask = svg(
      "g",
      { mask: "url(#hud-fr-mask)" },
      svg(
        "g",
        { filter: "url(#hud-fr-bar)", fill: "none", "stroke-linecap": "round" },
        svg("path", { d: s.bar, stroke: "#07080b", "stroke-width": f(34 * s.u), opacity: 0.7 }),
        svg("path", { d: s.bar, stroke: "#a9b9d0", "stroke-width": f(7 * s.u), opacity: 0.3, transform: `translate(0,${f(-12 * s.u)})` })
      )
    );
    const shade = svg("path", { d: s.hole, fill: "none", stroke: "#050608", "stroke-width": f(70 * s.u), opacity: 0.45, filter: "url(#hud-fr-wide)" });
    const shell = svg("path", { d: s.shell, fill: "#050608", "fill-rule": "evenodd", stroke: "#050608", "stroke-width": f(24 * s.u), filter: "url(#hud-fr-soft)" });
    const rim = svg("path", { d: s.hole, fill: "none", stroke: "url(#hud-fr-rim)", "stroke-width": f(8 * s.u), filter: "url(#hud-fr-bar)", transform: `translate(${f(s.W * 0.006)},${f(s.H * 0.004)}) scale(0.988,0.986)` });
    el.setAttribute("viewBox", `0 0 ${s.W} ${s.H}`);
    el.setAttribute("preserveAspectRatio", "xMidYMid slice");
    el.classList.add("hud-frame");
    el.replaceChildren(defs, shade, mask, shell, rim);
  }
  build();
  window.addEventListener("resize", build);
  return { build };
}

// ---------------------------------------------------------------- pressure

export const RUSH_FROM = 1.5; // seconds to contact when the cue starts
export const RUSH_FULL = 0.25;

export function rushAmount(ttc) {
  if (!(ttc < RUSH_FROM)) return 0;
  // Felt early: the cue is already readable when there is still time to move.
  return 0.2 + 0.8 * Math.pow(clamp(1 - (ttc - RUSH_FULL) / (RUSH_FROM - RUSH_FULL), 0, 1), 0.75);
}

// `off` is the rush's bearing from where he looks, positive to his left.
// Returns how strongly each edge glows and where along it (0 top, 1 bottom).
export function rushCue(off, amount) {
  const a = Math.abs(off);
  const out = { left: 0, right: 0, back: 0, at: 0.5, urgent: amount > 0.82 };
  if (amount <= 0) return out;
  // Straight ahead both edges glow alike; a little off center the near one leads.
  const far = 0.85 * (1 - clamp((a - 0.08) / 0.4, 0, 1));
  const behind = clamp((a - 2) / 0.5, 0, 1);
  const near = amount * (0.85 + 0.15 * clamp(a / 0.5, 0, 1)) * (1 - behind * 0.7);
  out.left = off >= 0 ? near : amount * far;
  out.right = off >= 0 ? amount * far : near;
  out.back = amount * behind;
  out.at = 0.42 + clamp((a - 0.2) / 2, 0, 1) * 0.34;
  return out;
}

// A tapered crescent bulging toward the edge the rush comes from, drawn for
// the left edge in a 40×200 box.
export function rushMark() {
  return svg(
    "svg",
    { class: "hud-rush-arc", viewBox: "0 0 40 200", preserveAspectRatio: "none", "aria-hidden": "true" },
    svg("path", { class: "halo", d: "M31,0 Q-18,100 31,200 Q4,100 31,0Z" }),
    svg("path", { class: "core", d: "M26,8 Q-8,100 26,192 Q10,100 26,8Z" }),
    svg("path", { class: "inner", d: "M38,52 Q16,100 38,148 Q24,100 38,52Z" })
  );
}

// Eases the cue so a change of nearest rusher never pops.
export function createRush() {
  const now = { left: 0, right: 0, back: 0, at: 0.5, urgent: false };
  const ease = (v, to, dt) => {
    const k = 1 - Math.exp(-dt * (to > v ? 14 : 6));
    const n = v + (to - v) * k;
    return Math.abs(n - to) < 0.004 ? to : n;
  };
  return {
    now,
    step(to, dt) {
      const lit = now.left + now.right > 0.02;
      now.left = ease(now.left, to.left, dt);
      now.right = ease(now.right, to.right, dt);
      now.back = ease(now.back, to.back, dt);
      if (to.left + to.right > 0) now.at = lit ? now.at + (to.at - now.at) * (1 - Math.exp(-dt * 8)) : to.at;
      now.urgent = to.urgent || (now.urgent && Math.max(to.left, to.right, to.back) > 0.55);
      return now;
    },
    reset() {
      now.left = now.right = now.back = 0;
      now.urgent = false;
    },
  };
}
