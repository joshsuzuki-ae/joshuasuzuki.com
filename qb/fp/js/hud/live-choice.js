// The scramble choice, pressure cues and the helmet frame.
import { clamp } from "./live-kit.js";
import { h, kbd } from "../../../js/ui/dom.js";
import { icon } from "./kit.js";
import { findSpot } from "./live-spot.js";
import { createFrame, createRush, rushCue, rushAmount, rushMark } from "./live-frame.js";

export const MOVES = {
  climb: { icon: "up", label: "Step up", hint: "In the pocket" },
  left: { icon: "left", label: "Left", hint: "Roll out" },
  right: { icon: "right", label: "Right", hint: "Roll out" },
  run: { icon: "run", label: "Run", hint: "Tuck and go", key: "R" },
};

// Which side of the field the rush comes from, for the choice: -1, 0 or 1.
export function rushSide(s) {
  const p = s && s.pressure;
  if (!p || !(p.ttc < 1.5)) return 0;
  const x = Math.cos(p.angle);
  return Math.abs(x) < 0.35 ? 0 : x < 0 ? -1 : 1;
}

// The words of the choice that depend on where he is. Out of the pocket on
// his own feet, there is no pocket left to step up in or stay in.
export function choiceWords(s, can) {
  const out = !!(s && s.free && s.scramble);
  return {
    climb: can.climb ? MOVES.climb.hint : out ? "Out of pocket" : "No room",
    cancel: out ? "Close" : "Stay in the pocket",
  };
}

// placer: see live-kit.js.
export function createChoice(placer, { els, clock, onCancelChoice, stage, calm, app }) {
  const { layout, scale, edge, fixed, topOf, arrange } = placer;
  const { choice, helmet, edges } = els;
  // Low in the middle, beside the live dock when there is room and above it
  // when there isn't.
  function placeChoice() {
    if (choice.hidden) return;
    const obs = fixed((n) => n.startsWith("choice"));
    const z = scale();
    const m = edge();
    const w = panel.offsetWidth * z;
    const hh = panel.offsetHeight * z;
    const bounds = { left: m, top: topOf(obs) + 8, right: layout.w - m, bottom: layout.h - m };
    const spot = findSpot({ w, h: hh, cx: layout.w / 2, y: bounds.bottom - hh, dir: -1, bounds, obstacles: obs, gap: 12 * z });
    panel.style.setProperty("--hud-x", `${(spot.left / z).toFixed(1)}px`);
    panel.style.setProperty("--hud-y", `${((layout.h - spot.top - hh) / z).toFixed(1)}px`);
    for (const n of [...layout.rects.keys()]) if (n.startsWith("choice")) layout.rects.delete(n);
    layout.rects.set("choice-panel", { name: "choice-panel", left: spot.left, top: spot.top, right: spot.left + w, bottom: spot.top + hh });
  }

  // ------------------------------------------------------------ frame and rush
  const frame = createFrame(helmet).el;
  const rush = createRush();
  const glows = {};
  for (const k of ["left", "right", "back"]) {
    const glow = h("i", { class: "hud-rush-glow" });
    const arc = rushMark();
    edges[k].classList.add("hud-rush");
    edges[k].append(glow, arc);
    frame.after(edges[k]);
    glows[k] = { el: edges[k], v: "", at: "" };
  }
  let urgent = false;

  function paintRush() {
    const n = rush.now;
    for (const k in glows) {
      const g = glows[k];
      const v = String(Math.round(n[k] * 100) / 100);
      if (v !== g.v || g.el.style.opacity !== v) {
        g.v = v;
        g.el.style.opacity = v;
      }
      if (k !== "back" && n[k] > 0) {
        const at = (n.at * 100).toFixed(1);
        if (at !== g.at) {
          g.at = at;
          g.el.style.setProperty("--rush-at", at);
        }
      }
    }
    if (n.urgent !== urgent) {
      urgent = n.urgent;
      for (const k in glows) glows[k].el.classList.toggle("urgent", urgent);
    }
  }

  let rushAt = -1e9;
  // `off` is null when there is no rush to feel.
  function pressure(ttc, off) {
    const amount = off === null ? 0 : rushAmount(ttc);
    if (!amount && !rush.now.left && !rush.now.right && !rush.now.back) return;
    const now = clock.now();
    const dt = clamp((now - rushAt) / 1000, 0.03, 0.12);
    rushAt = now;
    rush.step(rushCue(off || 0, amount), dt);
    paintRush();
  }

  function calmRush() {
    rush.reset();
    paintRush();
  }

  // ------------------------------------------------------------ scramble choice
  const timer = h("i");
  const mode = h("span", { class: "hud-ch-mode" });
  const cancelBtn = h("button", { class: "hud-ch-cancel", type: "button", "aria-label": "Stay in the pocket", onclick: onCancelChoice }, h("span", { text: "Cancel" }), kbd("Esc"));
  const head = h("div", { class: "hud-ch-head" }, h("b", { text: "Scramble" }), mode, cancelBtn);
  const pad = h("div", { class: "hud-ch-pad" });
  const moves = {};
  for (const b of [...choice.querySelectorAll("[data-move]")]) {
    const id = b.dataset.move;
    const d = MOVES[id];
    const hint = h("small", { text: d.hint });
    b.replaceChildren(icon(d.icon), h("span", { class: "hud-ch-words" }, h("b", { text: d.label }), hint), ...(id === "run" ? kbd(d.key) : [h("kbd", { "aria-hidden": "true" }, icon(d.icon))]));
    b.setAttribute("aria-label", id === "left" || id === "right" ? `Roll out ${id}` : d.label);
    moves[id] = { b, hint };
    pad.append(b);
  }
  const panel = h("div", { class: "hud-ch", "data-hud-piece": "panel", "data-fp-ui": "" }, head, pad, h("div", { class: "hud-ch-timer", "aria-hidden": "true" }, timer));
  choice.classList.add("hud-choice");
  choice.setAttribute("role", "group");
  choice.setAttribute("aria-label", "Scramble");
  choice.replaceChildren(h("div", { class: "hud-ch-veil", "aria-hidden": "true" }), panel);
  let span = 2.6;
  let open = false;
  let left = -1;

  function choosing(on, pocket, s, can) {
    if (!on) {
      open = false;
      return;
    }
    if (!open) {
      open = true;
      span = Math.max(0.1, pocket.left);
      left = -1;
      const side = rushSide(s);
      for (const [id, dir] of [["left", -1], ["right", 1]]) {
        moves[id].b.dataset.hot = side === dir ? "1" : "";
      }
    }
    mode.textContent = pocket.slow ? "Slow motion" : "";
    mode.hidden = !pocket.slow;
    const words = choiceWords(s, can);
    moves.climb.hint.textContent = words.climb;
    if (cancelBtn.getAttribute("aria-label") !== words.cancel) cancelBtn.setAttribute("aria-label", words.cancel);
    for (const id of ["left", "right"]) {
      const hot = can.escape && moves[id].b.dataset.hot === "1";
      moves[id].b.classList.toggle("hot", hot);
      moves[id].hint.textContent = !can.escape ? "Unavailable" : hot ? "Pressure" : MOVES[id].hint;
    }
    countdown(pocket);
    arrange();
  }

  function countdown(pocket) {
    if (!open) return;
    const v = Math.round(clamp(pocket.left / span, 0, 1) * 200);
    if (v === left) return;
    left = v;
    timer.style.transform = `scaleX(${v / 200})`;
    panel.classList.toggle("ending", v < 60);
  }

  return { pressure, calmRush, choosing, countdown, placeChoice };
}
