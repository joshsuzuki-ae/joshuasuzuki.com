// One fitting sound for each press in the menus (menus/shell.js). The menus
// name a cue before they act, so it is held until the press is over and
// chosen by what the press did.
import { gather, noteAsked } from "./interface-turns.js";

const ROW = "[data-book][aria-current], [data-id][aria-current]";
const QUICK_SITUATION = new Set(["featured", "warmup", "next"]);
const attr = (el, n) => (el && el.getAttribute ? el.getAttribute(n) : null);
const near = (el, sel) => (el && el.closest ? el.closest(sel) : null);

// The one cue for a press, or null. `before` and `after`: { root, top, depth,
// asking, game, mode, loading }. `on`: what was pressed, { nav, setting,
// row, fold }.
export function settleMenu(asked, before, after, on = {}) {
  const name = asked[asked.length - 1] || null;
  if (!name) return null;
  if (asked.includes("error")) return on.setting && asked.length === 1 ? null : "error"; // an arrow past the end of a setting
  if (after.asking && !before.asking) return "open";
  if (name === "adjust") return on.setting === "choice" ? "select" : "adjust";
  if (name !== "select" && name !== "start") return name;

  const left = !after.root;
  const fresh = !!after.game && after.game !== before.game;
  const began = left && (fresh || !!after.loading || !before.game);
  const ended = !!after.top && after.top.startsWith("final") && after.root !== before.root;
  if (name === "select" && before.top === "playbook" && after.top !== "playbook" && !ended) return "playbook";
  if (began) {
    const sit = fresh ? after.mode === "situation" : before.top === "situations" || QUICK_SITUATION.has(on.nav) || (before.top === "final-situation" && on.nav !== "daily");
    return sit ? "situation" : "start";
  }
  if (name === "start") return name;
  if (on.row) return "pick";
  if (on.fold) return on.fold === "true" ? "open" : "close";
  if (left || ended) return name;
  if (after.root !== before.root) return after.top === "home" ? "back" : name;
  if (after.depth > before.depth) return "open";
  if (after.depth < before.depth) return "back";
  return name;
}

// Returns { take(name) }: true when the cue belongs to an open menu.
export function wireMenus({ api, inner, book, overlay, win, doc, game }) {
  const app = (game && game.app) || {};
  const rootNow = () => {
    if (overlay.hidden) return null;
    const r = overlay.firstElementChild;
    return r && r.classList && r.classList.contains("qm") && attr(r, "data-top") ? r : null;
  };
  const look = () => {
    const root = rootNow();
    const layer = root && root.querySelector(".qm-layer");
    const g = app.game || null;
    return {
      root,
      top: root ? attr(root, "data-top") : null,
      depth: layer ? layer.children.length : 0,
      asking: !!root && root.hasAttribute("data-asking"),
      game: g,
      mode: g ? g.mode : null,
      loading: !root && !!(game && game.loadingScreen && game.loadingScreen()),
    };
  };

  const say = (name) => {
    if (!name) return;
    noteAsked(book, name);
    api.cue(name);
  };

  // What happened earlier in this same turn.
  const turn = { moved: false, slid: null, due: false };
  const forget = () => {
    if (turn.due) return;
    turn.due = true;
    queueMicrotask(() => Object.assign(turn, { moved: false, slid: null, due: false }));
  };

  // What lasts for the rest of this event, across its listeners.
  let pressed = null;
  let edge = false;

  let volumes = {};
  for (const c of api.CHANNELS || []) volumes[c.id] = api.getVolume(c.id);
  if (api.onChange) {
    api.onChange((now) => {
      const ids = Object.keys(now.volumes).filter((id) => now.volumes[id] !== volumes[id]);
      volumes = { ...now.volumes };
      if (!ids.length) return;
      turn.slid = ids.length === 1 && !turn.slid ? ids[0] : "";
      forget();
    });
  }

  // A volume slider answers with its own channel where that has a sample.
  const slide = (id) => {
    noteAsked(book, "adjust");
    if ((id === "voice" || id === "effects") && inner.preview && inner.preview(id)) return;
    inner.play("adjust", { rate: 0.8 + api.getVolume(id) * 0.5 });
  };

  const hold = gather(
    () => {
      const el = pressed || doc.activeElement;
      const row = near(el, "[data-setting]");
      edge = false;
      return { before: look(), el, clicked: !!pressed, setting: row ? attr(row, "data-type") : null, slid: turn.slid, moved: turn.moved };
    },
    (asked, t) => {
      // The key is heard just after the menus have acted on it.
      if (asked[0] === "move" && !t.moved && !turn.moved) {
        setTimeout(() => edge || say("move"), 0);
        return;
      }
      const after = look();
      const on = {
        nav: attr(near(t.el, "[data-nav]"), "data-nav"),
        setting: t.setting,
        row: t.clicked && !!near(t.el, ROW),
        fold: attr(t.el, "aria-expanded"),
      };
      const name = settleMenu(asked, t.before, after, on);
      if (name === "adjust" && t.slid) return slide(t.slid);
      say(name);
    }
  );

  doc.addEventListener(
    "focusin",
    () => {
      turn.moved = true;
      forget();
    },
    true
  );

  // A press on a list's row shows it as the focus lands, before the click.
  let down = null;
  win.addEventListener(
    "pointerdown",
    (ev) => {
      const row = rootNow() && near(ev.target, ROW);
      down = row && attr(row, "aria-current") !== "true" ? row : null;
    },
    true
  );
  win.addEventListener(
    "click",
    (ev) => {
      if (!rootNow()) return;
      pressed = near(ev.target, "button, a[href]");
      setTimeout(() => (pressed = null), 0);
      const row = down;
      down = null;
      if (!row || near(ev.target, ROW) !== row) return;
      setTimeout(() => {
        if (attr(row, "aria-current") === "true" && rootNow()) say("pick");
      }, 0);
    },
    true
  );

  // Tab moves the focus without a cue of the menus' own.
  win.addEventListener(
    "keydown",
    (ev) => {
      edge = ev.key === "Home" || ev.key === "End";
      pressed = null;
      if (ev.key !== "Tab" || ev.ctrlKey || ev.metaKey || ev.altKey) return;
      const root = rootNow();
      if (!root) return;
      const from = doc.activeElement;
      // The menus wrap the focus round before this hears the key.
      const wrapped = !!ev.defaultPrevented && !!from && root.contains(from) && from.tabIndex >= 0 && !from.hasAttribute("data-screen");
      setTimeout(() => {
        const to = doc.activeElement;
        if (rootNow() === root && to && root.contains(to) && (wrapped || to !== from)) say("move");
      }, 0);
    },
    true
  );

  return {
    take(name) {
      if (!rootNow()) return false;
      noteAsked(book, name);
      hold(name);
      return true;
    },
  };
}
