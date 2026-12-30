// Keeps the score bug and the play clock steady: their parts are changed
// in place, and the bug is fitted to the room the top bar leaves it.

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
  if (el.textContent !== text) el.textContent = text;
  el.classList.toggle("low", playClockLow(s, situation));
}

// Marks the cells the stylesheet holds to a steady width.
export function dress(parts, game) {
  const ser = game && game.mode === "situation" && game.sitGame ? game.sitGame.series : null;
  for (const p of parts) {
    const cls = p.getAttribute("class") || "";
    if (cls.includes("clock-live")) p.setAttribute("data-sb", ser && ser.clock > 599 ? "clock-long" : "clock");
    else if (cls === "dd") p.setAttribute("data-sb", "down");
    else if (!cls) p.setAttribute("data-sb", "spot");
  }
  return parts;
}

// What, changing, must reach the score bug in the same frame.
export function createWatch() {
  let was = [];
  const now = (app) => {
    const s = app.state, g = app.game, ser = g && g.sitGame ? g.sitGame.series : null;
    return [s, s && s.phase === "presnap", app.lastEntry, app.sideline, app.sitSnap, ser, ser && ser.over, ser && ser.us, ser && ser.them, ser && ser.down, ser && ser.timeouts];
  };
  return {
    seen(app) { was = now(app); },
    stale(app) {
      if (!app.state) return false;
      const n = now(app);
      return n.some((v, i) => v !== was[i]);
    },
  };
}

// Fits the score bug beside the play clock and the menu: as it is, then
// tighter, then on two rows. The room for the play clock is kept while it
// is away, so the fit holds through a whole play.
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
    const sig = `${room}|${[...bug.children].map((c) => c.textContent.length).join()}`;
    if (!force && sig === seen) return;
    seen = sig;
    const steps = bug.querySelector(".sit-team") ? ["", "tight", "rows"] : ["", "tight"];
    for (const k of steps) {
      set(k);
      if (k === "rows") bug.style.setProperty("--sb-room", `${room}px`);
      if (Math.max(bug.scrollWidth, bug.offsetWidth) <= room) break;
    }
  };
}
