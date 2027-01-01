// A thumbstick for moving in the pocket on a touch screen. It gives the same
// direction the movement keys give. Where he may scramble freely it also
// says how hard he is pushed: a light push steps, a firm one scrambles.
import { canManualMove } from "../pocket.js";
import { cos, sin } from "../../../js/sim/math.js";
import { freeOn } from "../../../js/sim/free-scramble.js";
import { paceFor, wayFor, slackSteps, wayDegrees } from "./footing/pace.js";

export const STICK = Object.freeze({
  travel: 32, // pixels from the middle to the rim
  dead: 10, // pixels of rest in the middle
  leash: 48, // past this the middle follows the thumb, so turning back is quick
  ways: 16, // directions told apart, so a steady thumb sends one command
  hold: 0.2, // share of a direction's width it is kept past its edge
  clear: 30, // room a throw tag keeps from the stick
  recheck: 20, // frames between looks at where the stick sits
});

const STEP = (Math.PI * 2) / STICK.ways;
const round = (v) => Math.round(v * 1000) / 1000 || 0;

// The direction for a thumb `dx`, `dy` pixels from the middle (+y downfield),
// and where the knob is drawn. `was` is the direction held before, which a
// thumb on the line between two keeps.
export function stickVector(dx, dy, was = null) {
  const far = Math.hypot(dx, dy);
  const k = far > STICK.travel ? STICK.travel / far : 1;
  const knob = { kx: dx * k, ky: dy * k };
  if (!(far >= STICK.dead)) return { x: 0, y: 0, way: null, ...knob };
  const at = Math.atan2(-dy, dx) / STEP;
  let way = Math.round(at);
  if (was !== null && was !== undefined) {
    const off = Math.abs(at - was) % STICK.ways;
    if (Math.min(off, STICK.ways - off) < 0.5 + STICK.hold) way = was;
  }
  return { x: round(cos(way * STEP)), y: round(sin(way * STEP)), way, ...knob };
}

// The same stick where he may scramble freely: a longer throw with two
// gears, a pocket step and a full scramble.
export const FREE_STICK = Object.freeze({
  travel: 48, // pixels from the middle to the rim
  dead: 10, // pixels of rest in the middle
  rest: 8, // back under this a moving thumb has stopped
  at: Object.freeze([34]), // pixels at which a pocket step becomes a full scramble
  back: 8, // pixels nearer the middle before it eases off again
  leash: 56, // past this the middle follows the thumb
  slack: 6, // pixels sideways a thumb may tremble on one line
  drawn: 0.34, // share of the base's width the knob is drawn out at full travel
});

// How far in from the base's edge, in percent, the ring lies where the run
// begins: under the knob's middle at that push.
export const ringInset = () => 50 - 100 * FREE_STICK.drawn * (FREE_STICK.at[0] / FREE_STICK.travel);

// Direction and pace for a thumb `dx`, `dy` pixels from the middle. `was` is
// the answer held before ({ way, pace }), or null.
export function freeStickVector(dx, dy, was = null) {
  const far = Math.hypot(dx, dy);
  const k = far > FREE_STICK.travel ? FREE_STICK.travel / far : 1;
  const knob = { kx: dx * k, ky: dy * k };
  const held = !!was && was.way !== null && was.way !== undefined;
  if (!(far >= (held ? FREE_STICK.rest : FREE_STICK.dead))) return { x: 0, y: 0, way: null, pace: 0, ...knob };
  const { x, y, way } = wayFor(dx, dy, held ? was.way : null, slackSteps(FREE_STICK.slack, far));
  return { x, y, way, pace: paceFor(far, held ? was.pace : null, FREE_STICK), ...knob };
}

// The middle a thumb at `x`, `y` steers from, dragged along past the leash.
export function leashed(mid, x, y, leash = STICK.leash) {
  const far = Math.hypot(x - mid.x, y - mid.y);
  if (far <= leash) return mid;
  const k = leash / far;
  return { x: x - (x - mid.x) * k, y: y - (y - mid.y) * k };
}

// "off", "wait" (shown dim until his feet are free) or "on".
export function stickState(s) {
  if (!s || s.phase !== "live" || !s.ball || s.ball.state !== "held" || !s.setup || !s.setup.scramble) return "off";
  if (s.tackle && s.t >= s.tackle.t0) return "off";
  if (canManualMove(s)) return "on";
  const d = s.drop || {};
  // (Where he scrambles freely, steering through an RPO's mesh keeps the ball.)
  if (d.run || (d.rpo && !s.qbPulled && s.t < d.mesh && !freeOn(s))) return "off";
  if (d.option && !s.qbPulled && s.t > d.mesh) return "off";
  return "wait";
}

// Throw tags that would sit under the stick go up over it, stacked. `box` is
// the stick's box; a tag's middle is `up` pixels above its `y`.
export function clearOfStick(marks, box, up, gap = 54) {
  if (!box) return marks;
  const floor = box.top - STICK.clear + up;
  const moved = [];
  const near = marks.filter((m) => m.x > box.left - STICK.clear && m.x < box.right + STICK.clear).sort((a, b) => b.y - a.y);
  for (const m of near) {
    let y = Math.min(m.y, floor);
    for (const o of moved) {
      const dx = Math.abs(o.x - m.x);
      if (dx < gap) y = Math.min(y, o.y - Math.sqrt(gap * gap - dx * dx));
    }
    if (y < m.y) {
      m.y = y;
      moved.push(m);
    }
  }
  return marks;
}

export function createStick(stage) {
  const make = (tag, cls) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    return e;
  };
  const el = make("div", "fp-stick");
  el.dataset.fpUi = "";
  el.dataset.hudExtra = "stick";
  el.setAttribute("aria-hidden", "true");
  el.hidden = true;
  const base = make("div", "fp-stick-base");
  const arc = make("b", "fp-stick-arc");
  const knob = make("i");
  const ways = make("span", "fp-stick-ways");
  const ns = document.createRange().createContextualFragment("<svg></svg>").firstChild.namespaceURI;
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 100 100");
  const path = document.createElementNS(ns, "path");
  path.setAttribute("d", "M44 16l6-6 6 6M44 84l6 6 6-6M16 44l-6 6 6 6M84 44l6 6-6 6");
  svg.append(path);
  ways.append(svg);
  base.append(ways, arc, knob);
  el.append(base);
  stage.append(el);

  let id = null;
  let mid = { x: 0, y: 0 };
  let v = { x: 0, y: 0 };
  let way = null;
  let state = "off";
  let box = null;
  let age = 0;
  let free = false;
  let runner = false;
  let pace = 0;
  let drawnAt = { x: 0, y: 0 };

  const draw = (kx, ky) => {
    if (free) {
      drawnAt = { x: kx, y: ky };
      const k = ((base.offsetWidth || 120) * FREE_STICK.drawn) / FREE_STICK.travel;
      knob.style.transform = `translate(${(kx * k).toFixed(1)}px, ${(ky * k).toFixed(1)}px)`;
      el.classList.toggle("going", way !== null);
      el.classList.toggle("firm", way !== null && (runner || pace >= 1));
      if (way !== null) arc.style.transform = `rotate(${(90 - wayDegrees(way)).toFixed(1)}deg)`;
      return;
    }
    // (A smaller stick draws the same push shorter.)
    const k = box ? Math.min(1, (box.right - box.left) / 108) * 0.8 : 1;
    knob.style.transform = `translate(${(kx * k).toFixed(1)}px, ${(ky * k).toFixed(1)}px)`;
    el.classList.toggle("going", way !== null);
    if (way !== null) arc.style.transform = `rotate(${(90 - (way * 360) / STICK.ways).toFixed(1)}deg)`;
  };
  const follow = (ev) => {
    if (free) {
      mid = leashed(mid, ev.clientX, ev.clientY, FREE_STICK.leash);
      const n = freeStickVector(ev.clientX - mid.x, ev.clientY - mid.y, { way, pace });
      if (n.way !== way || n.pace !== pace) v = n.way === null ? { x: 0, y: 0 } : { x: n.x, y: n.y, pace: n.pace };
      way = n.way;
      pace = n.pace;
      draw(n.kx, n.ky);
      return;
    }
    mid = leashed(mid, ev.clientX, ev.clientY);
    const n = stickVector(ev.clientX - mid.x, ev.clientY - mid.y, way);
    v = { x: n.x, y: n.y };
    way = n.way;
    draw(n.kx, n.ky);
  };
  const release = () => {
    if (id === null && way === null) return;
    id = null;
    v = { x: 0, y: 0 };
    way = null;
    pace = 0;
    el.classList.remove("held");
    draw(0, 0);
  };
  el.addEventListener("pointerdown", (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    if (id !== null || ev.button > 0) return;
    id = ev.pointerId;
    // Steered from wherever the thumb came down: resting it there moves nobody.
    mid = { x: ev.clientX, y: ev.clientY };
    try {
      el.setPointerCapture(id);
    } catch {
      /* the window still hears it */
    }
    el.classList.add("held");
  });
  window.addEventListener("pointermove", (ev) => ev.pointerId === id && follow(ev));
  const lift = (ev) => ev.pointerId === id && release();
  window.addEventListener("pointerup", lift);
  window.addEventListener("pointercancel", lift);
  el.addEventListener("lostpointercapture", lift);
  el.addEventListener("touchstart", (ev) => ev.preventDefault(), { passive: false });
  el.addEventListener("contextmenu", (ev) => ev.preventDefault());

  const measure = () => {
    age = 0;
    const r = base.getBoundingClientRect();
    const o = stage.getBoundingClientRect();
    box = r.width > 0 ? { left: r.left - o.left, right: r.right - o.left, top: r.top - o.top, bottom: r.bottom - o.top } : null;
  };
  window.addEventListener("resize", () => state !== "off" && measure());

  return {
    el,
    release,
    vector: () => v,
    box: () => box,
    // Each frame. `show` is whether a stick belongs on screen at all; `aside`
    // dims it and lets go while the scramble choice is up.
    sync(s, show, aside = false) {
      const next = show ? stickState(s) : "off";
      if (next !== "off") {
        const f = freeOn(s);
        if (f !== free) {
          el.classList.toggle("runner", f && !!(s.tucked || s.qbRunner));
          release();
          free = f;
          el.classList.toggle("free", f);
          if (f) el.style.setProperty("--stick-ring", `${ringInset().toFixed(1)}%`);
          else {
            el.classList.remove("firm", "runner");
            el.style.removeProperty("--stick-ring");
          }
        }
        const runs = !!(s.tucked || s.qbRunner);
        if (runs !== runner) {
          runner = runs;
          el.classList.toggle("runner", free && runs);
          if (free && way !== null) draw(drawnAt.x, drawnAt.y);
        }
      }
      if (next !== "off" && aside !== el.classList.contains("aside")) {
        el.classList.toggle("aside", aside);
        if (aside) release();
      }
      // (The buttons under it come and go, and it rides over them.)
      if (next === state) {
        if (state !== "off" && ++age >= STICK.recheck) measure();
        return;
      }
      const was = state;
      state = next;
      el.classList.toggle("wait", next === "wait");
      if (next === "off") {
        el.hidden = true;
        box = null;
        release();
      } else {
        if (was === "off") el.hidden = false;
        measure();
      }
    },
  };
}
