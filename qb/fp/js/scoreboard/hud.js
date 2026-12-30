// Keeps the score bug and the play clock steady: their parts are changed
// in place, and the bug is fitted to the room the top bar leaves it.
import { boardColors } from "../../../js/gameday/scoreboard.js";
import { outcomeOf } from "./news.js";
import { dailySpotFrom } from "./spot.js";
import { putText } from "../hud/text.js";

const kindOf = (n) => (n.nodeType === 3 ? "#text" : `${n.nodeName}.${(n.getAttribute("class") || "").split(" ")[0]}`);

function morph(old, next) {
  if (old.nodeType === 3) {
    if (old.nodeValue !== next.nodeValue) old.nodeValue = next.nodeValue;
    return;
  }
  for (const a of [...old.attributes]) if (!next.hasAttribute(a.name)) old.removeAttribute(a.name);
  for (const a of next.attributes) {
    if (old.getAttribute(a.name) === a.value) continue;
    // (The page's policy lets styles in only through the style object.)
    if (a.name === "style") old.style.cssText = next.style.cssText;
    else old.setAttribute(a.name, a.value);
  }
  patch(old, [...next.childNodes]);
}

// Makes `el`'s children say what `nodes` say, reusing those of the same kind.
export function patch(el, nodes) {
  const have = [...el.childNodes];
  nodes.forEach((n, i) => {
    const old = have[i];
    if (!old) el.appendChild(n);
    else if (kindOf(old) === kindOf(n)) morph(old, n);
    else el.replaceChild(n, old);
  });
  for (let i = nodes.length; i < have.length; i++) el.removeChild(have[i]);
  return el;
}

export const playClockText = (sec) => String(Math.max(0, Math.ceil(sec)));
export const playClockLow = (s, situation) => s.playClock < 5 && (!s.huddleFrozen || !!situation);

export function showPlayClock(el, s, situation) {
  const text = playClockText(s.playClock);
  if (el.textContent !== text) putText(el, text);
  el.classList.toggle("low", playClockLow(s, situation));
}

// Team color as light: a wash white figures read on, and an edge.
function tint(el, primary, secondary) {
  const c = boardColors({ primary: primary.trim(), secondary: secondary.trim() });
  el.style.setProperty("--sb-team", c.ground);
  el.style.setProperty("--sb-edge", c.trim);
}

// The play clock's cells to show, given those main.js offers. A spike or a
// kneel is a snap like any other, so the play clock goes with it.
export const clockParts = (parts, app) => (app && app.sitSnap ? [] : parts);

// Whether this quarter of the drive began with ten minutes or more. The
// clock keeps that room to the quarter's end. (Q1 and Q3 run on into the
// next quarter at 15:00.)
const longClock = (ser) => ser.clock > 599 || (ser.startQuarter ?? ser.quarter) < ser.quarter || ser.startClock > 599;

// Marks the cells the stylesheet holds to a steady width, gives each team
// its colors and says how a drive ended.
export function dress(parts, game, theme = null) {
  const ser = game && game.mode === "situation" && game.sitGame ? game.sitGame.series : null;
  for (const p of parts) {
    const cls = p.getAttribute("class") || "";
    if (cls.includes("clock-live")) p.setAttribute("data-sb", ser && longClock(ser) ? "clock-long" : "clock");
    else if (cls === "dd") {
      p.setAttribute("data-sb", "down");
      const o = ser ? outcomeOf(game, ser) : null;
      if (o && o.short) p.textContent = o.short;
      if (o && o.kind !== "try") p.setAttribute("data-tone", o.tone || "over");
    } else if (!cls) {
      p.setAttribute("data-sb", "spot");
      if (game && game.mode !== "situation") p.textContent = dailySpotFrom(p.textContent);
    } else if (cls.includes("sit-team")) tint(p, p.style.getPropertyValue("--tc"), p.style.getPropertyValue("--ts"));
    else if (cls === "snap-num" && theme) {
      const t = theme.road ? theme.away : theme.home;
      if (t && t.primary) tint(p, t.primary, t.secondary || "#c8ccd2");
    }
  }
  return parts;
}

// Sets the quarter apart from the clock's figures. The cell's text stays
// "Q4 9:55", and the figures stay its last node, where the shared clock
// writer puts the whole line again.
export function splitClock(el) {
  const text = el && el.lastChild;
  if (!text || text.nodeType !== 3) return el;
  const m = /^(Q\d+)( \d+:\d\d)$/.exec(text.nodeValue);
  if (!m) return el;
  let q = el.querySelector(".sb-q");
  if (!q) {
    q = document.createElement("b");
    q.setAttribute("class", "sb-q");
    el.removeChild(text);
    el.appendChild(q);
    el.appendChild(text);
  }
  if (q.textContent !== m[1]) q.textContent = m[1];
  text.nodeValue = m[2];
  return el;
}

// Which side's score went up since the last look at the same game.
export function createScoreWatch() {
  let of = null, was = [0, 0];
  return function scored(game) {
    const ser = game && game.mode === "situation" && game.sitGame ? game.sitGame.series : null;
    if (!ser) return [];
    const now = [ser.us, ser.them];
    const up = of === game ? [0, 1].filter((i) => now[i] > was[i]) : [];
    of = game; was = now;
    return up;
  };
}

// Lifts a score that has just changed.
export function liftScore(cell) {
  const fig = cell && cell.children[1];
  if (!fig || !fig.animate || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  fig.animate([{ transform: "translateY(7px) scale(1.25)", opacity: 0 }, { transform: "none", opacity: 1 }], { duration: 420, easing: "cubic-bezier(0.3, 1.3, 0.5, 1)" });
}

// What, changing, must reach the score bug in the same frame.
export function createWatch(more = () => []) {
  let was = [];
  const now = (app) => {
    const s = app.state, g = app.game, ser = g && g.sitGame ? g.sitGame.series : null;
    return [s, s && s.phase === "presnap", app.lastEntry, app.sideline, app.sitSnap, ser, ser && ser.over, ser && ser.us, ser && ser.them, ser && ser.down, ser && ser.timeouts, ...more(app)];
  };
  return {
    seen(app) { was = now(app); },
    stale(app) {
      if (!app.state) return false;
      const n = now(app);
      return n.length !== was.length || n.some((v, i) => v !== was[i]);
    },
  };
}

// Fits the score bug beside the play clock and the menu: as it is, then
// tighter, then on two rows. The room for the play clock is kept while it
// is away, so the fit holds through a whole play. A short window starts
// tight, to leave the middle of the picture open.
export function createFitter({ bar, bug, clock }) {
  let clockRoom = 0, seen = "";
  const set = (k) => { if (k) bug.setAttribute("data-fit", k); else bug.removeAttribute("data-fit"); };
  return function fit(force = false) {
    if (!bar || !bug || !clock || bug.hidden || !bar.clientWidth) return;
    const right = clock.parentElement;
    if (!right) return;
    const own = clock.hidden ? 0 : clock.offsetWidth;
    if (own) clockRoom = own;
    const gap = parseFloat(getComputedStyle(bar).columnGap) || 0;
    const inner = parseFloat(getComputedStyle(right).columnGap) || 0;
    const room = Math.floor(bar.clientWidth - right.offsetWidth - (own || !clockRoom ? 0 : clockRoom + inner) - gap);
    const short = bar.ownerDocument && bar.ownerDocument.documentElement.clientHeight <= 520;
    const sig = `${room}|${short}|${[...bug.children].map((c) => c.textContent.length).join()}`;
    if (!force && sig === seen) return;
    seen = sig;
    const steps = bug.querySelector(".sit-team") ? ["", "tight", "rows"] : ["", "tight"];
    if (short) steps.shift();
    for (const k of steps) {
      set(k);
      if (k === "rows") bug.style.setProperty("--sb-room", `${room}px`);
      if (Math.max(bug.scrollWidth, bug.offsetWidth) <= room) break;
    }
  };
}
