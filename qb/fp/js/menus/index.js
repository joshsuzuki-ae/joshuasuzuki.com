// First Person's menus. main.js hands over what they need to know and do
// (createMenus), and this file decides what each screen shows and where
// every press leads.
export { wear } from "../broadcast.js";
import { h, button, link, wear } from "./kit.js";
import { createShell } from "./shell.js";
import { DIRS, move, focusOn, trapTab } from "./nav.js";
import { registerSetting, settingChanged, exposeMenus, settingGroups, onSettingChange } from "./settings.js";
import { cue, joinOthers, registerGuide, watchGuide, guideOf } from "./bridge.js";
import { mainGameHref, matchup, dailyState, history, bookCard, situationCard, situationCount, gameState, leaveAsk, discardAsk, dailyFinal, situationFinal, downWords, spotWords } from "./model.js";
import { backdropCam, SHOT } from "./backdrop.js";
import { homeScreen, pauseScreen } from "./home.js";
import { playbookScreen, situationsScreen, situations } from "./pickers.js";
import { settingsScreen, controlsScreen, creditsScreen } from "./options.js";
import { dailyFinalScreen, situationFinalScreen } from "./finals.js";
import { askView, faultScreen, unsupportedScreen, loadingView, slowSheet } from "./dialogs.js";

let menus = null;

// ------------------------------------------------------------ what main.js called `tv`

// The page a wait or a sheet is put on.
export function page(...kids) {
  const wait = kids.some((k) => k && k.classList && k.classList.contains("tv-loading"));
  const el = h("div", { class: "tv qm", dataset: { kind: wait ? "loading" : "slow", input: "keys" } }, h("div", { class: "qm-shade", "aria-hidden": "true" }), ...kids);
  if (!wait) sheetKeys(el);
  return el;
}

export function loading({ text }) {
  return loadingView({ text, about: menus ? menus.coming() : null, picture: menus ? menus.picture : null });
}

export const sheet = slowSheet;

// Arrows and Tab among a sheet's buttons. Escape, Enter and Space stay main.js's.
function sheetKeys(el) {
  el.addEventListener("keydown", (ev) => {
    if (ev.ctrlKey || ev.metaKey || ev.altKey) return;
    const code = ev.code || ev.key;
    if (code === "Tab") return trapTab(el, ev);
    const dir = DIRS[code];
    if (!dir) return;
    ev.preventDefault();
    ev.stopPropagation();
    const to = move(el, dir);
    if (to) {
      focusOn(to);
      cue("move");
    }
  });
}

export { backdropCam };

// ------------------------------------------------------------ the game's own settings

const SOUND_HINT = "All game sound on or off.";
const OWN = {
  Sound: { id: "sound", group: "Audio", order: 10, type: "toggle", calm: SOUND_HINT, hint: () => (window.fpAudio && window.fpAudio.status === "failed" ? "Sound couldn't load. The game will try again." : SOUND_HINT), about: "Turns every sound in the game on or off: the coordinator's call, the crowd, the hits and the menus." },
  Camera: { id: "camera", group: "Game", order: 10, hint: "Where each snap starts.", about: "Helmet puts you behind the quarterback's eyes. Film cam looks down from behind the offense. You can switch at any time during a game." },
  "Broadcast lines": { id: "lines", group: "Game", order: 20, hint: "The lines of scrimmage and to gain on the turf.", about: "Draws the line of scrimmage and the first-down line on the field. Film cam always shows them." },
  Helmet: { id: "helmet", group: "Game", order: 30, hint: "The facemask at the edge of your view.", about: "Shows the inside of the helmet and its facemask around the view, or clears it away." },
  Quality: { id: "quality", group: "Graphics", order: 10, hint: "Auto keeps the frame rate steady.", about: "Auto lowers detail when frames run slow and brings it back when they recover. Pick a level to hold it there." },
};

// main.js's settings ({ label, value, options, set }) in the registry.
function adopt(list) {
  const find = (label) => list().find((s) => s.label === label);
  list().forEach((s, i) => {
    if (!s || !s.label || !Array.isArray(s.options) || s.options.length < 2) return;
    const own = OWN[s.label] || { id: `game.${s.label.toLowerCase().replace(/\W+/g, "-")}`, group: "Game", order: 50 + i };
    const get = () => (find(s.label) || s).value;
    const set = (v) => (find(s.label) || s).set(v);
    if (own.type === "toggle") registerSetting({ ...own, label: s.label, default: true, get: () => get() === "on", set: (v) => set(v ? "on" : "off") });
    else registerSetting({ ...own, label: s.label, type: "choice", options: s.options, get, set });
  });
}

// ------------------------------------------------------------ the menus

// `host`: see createMenus's call in main.js.
export function createMenus(host) {
  const { app, prefs, dateKey } = host;
  const href = mainGameHref(location.search);
  let adopted = false;
  let coming = null; // what was just started, for the wait that follows
  let drawnOnce = false;

  const over = (g) => !!g.over || !!(g.sitGame && g.sitGame.over);
  const live = () => (app.game && !over(app.game) ? app.game : null);
  // A game whose last snap is still on screen can be paused too.
  let ended = null;
  const held = () => live() || (app.game && app.state && app.game !== ended ? app.game : null);
  const shell = createShell({
    overlay: host.overlay,
    open: (root, go, esc, keys) => host.open(root, go, esc, keys),
    close: () => (app.game && app.state ? host.close() : host.menu()),
    blocked: () => host.blocked(),
    help: () => api.help(),
    wake: () => host.wake(),
    onChange: (s) => {
      if (!s) return;
      if (s.id === "home") host.preview(null);
      // Anything over the first screen is a sheet to the game's own keys.
      host.sheet(shell.depth > 1 || shell.root.dataset.kind === "alone" ? () => shell.back() : null);
      if (aimAt(s)) host.aim();
    },
  });

  // The formation goes in the open part of the start menu's window.
  function aimAt(s) {
    const root = shell.root;
    if (!s.window || !root) return false;
    const r = s.window.getBoundingClientRect();
    const all = root.getBoundingClientRect();
    if (!r.width || !all.width) return false;
    const fx = parseFloat(getComputedStyle(s.window).getPropertyValue("--fx")) || 0.5;
    // Midway between what sits at the top of the window and what sits at its foot.
    const [above, below] = s.between;
    const y = r.top - all.top + s.el.scrollTop + (above.offsetTop + above.offsetHeight + below.offsetTop) / 2;
    root.style.setProperty("--aim-x", ((r.left - all.left + r.width * fx) / all.width - 0.5).toFixed(3));
    root.style.setProperty("--aim-y", ((y / all.height - 0.5) || 0.001).toFixed(3));
    zoom = Math.max(0.45, Math.min(1, r.width / all.width));
    return true;
  }
  let zoom = 1;
  const reaim = () => {
    if (!shell.top || !shell.top.window) return;
    if (aimAt(shell.top)) host.aim();
  };
  window.addEventListener("resize", reaim);
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(reaim);

  const ctx = () => ({ inGame: !!live(), touch: !!app.touch, close: () => shell.close() });
  function ready() {
    joinOthers(window);
    if (!adopted) {
      adopted = true;
      adopt(host.settings);
      registerSetting({ id: "guide", group: "Game", order: 90, type: "action", label: "Tutorial", hint: "Walk through the basics again on your next snap.", button: "Replay", when: () => !!guideOf(window) && !(held() && !live()), run: () => guide() });
      // (The start menu has a place of its own for these.)
      registerSetting({ id: "credits", group: "Game", order: 95, type: "action", label: "Credits", hint: "Who made the assets this game is built with.", button: "View", when: () => !shell.has("home"), run: () => api.open("credits") });
    }
  }
  exposeMenus(window, { guide: registerGuide, open: (what) => api.open(what) });
  watchGuide(window);

  const dress = (m) => (root) => {
    if (m) {
      wear(root, m.us, "--us2");
      wear(root, m.them, "--them");
    }
    root.toggleAttribute("data-drawn", drawnOnce || !!app.state);
  };
  const ask = (q, yes) => shell.ask(q, yes, askView);
  // Asks before `what` ends the game in progress. A snap just finished counts first.
  function askLeave(what, more, yes) {
    const was = live();
    const pending = !!was && was.mode === "daily" && !!host.settle();
    if (was && !live()) return host.result();
    ask(leaveAsk(was, what, { dateKey, pending, ...more }), yes);
  }
  const back = () => shell.back();
  const kicker = () => (shell.has("pause") ? "Paused" : shell.has("home") ? "Main menu" : "");

  const today = () => {
    const g = host.previewGame();
    return matchup(host.themeFor(g), g.weather);
  };
  const state = () => dailyState(prefs, dateKey, host.book());

  // ---- starting things

  function startDaily({ fresh = false } = {}) {
    const st = state();
    const run = () => {
      coming = { over: `Daily No. ${st.number}`, title: "Today's five", match: today() };
      host.daily({ fresh });
    };
    const g = live();
    if (g) {
      return askLeave(g.mode === "daily" ? "restart" : "switch", { to: "today's five" }, () => (!fresh && st.status === "other" ? ask(discardAsk(st, host.book()), run) : run()));
    }
    if (fresh) return ask(discardAsk(st), run);
    if (st.status === "other") return ask(discardAsk(st, host.book()), run);
    run();
  }

  function startSituation(sit) {
    const c = situationCard(sit.id);
    const run = () => {
      const m = today();
      coming = c ? { over: c.event, title: c.name, match: { us: c.us, them: c.them, joiner: "vs", kickoff: m.kickoff, sky: m.sky } } : null;
      host.situation(sit);
    };
    const g = live();
    if (!g) return run();
    askLeave(g.mode === "situation" && g.situation.id === sit.id ? "restart" : "switch", { to: c ? c.name : "this situation" }, run);
  }

  function restart() {
    const g = live();
    if (!g) return;
    if (g.mode === "situation") startSituation(g.situation);
    else startDaily({ fresh: true });
  }

  function leave() {
    // The stand-in covers the window until the stadium behind the menu is drawn again.
    drawnOnce = false;
    host.quit();
  }

  function quit() {
    if (!live()) return leave();
    askLeave("quit", {}, leave);
  }

  function toMain(ev) {
    const g = live();
    if (!g || ev.ctrlKey || ev.metaKey || ev.shiftKey) return;
    const pending = g.mode === "daily" && !!host.settle();
    const q = leaveAsk(g, "main", { dateKey, pending });
    if (!q) return;
    ev.preventDefault();
    ask(q, () => location.assign(href));
  }

  function guide() {
    const g = guideOf(window);
    if (!g) return;
    const begin = () => {
      if (g.replay()) return true;
      ask({ title: "No tutorial right now", say: "The tutorial can't start here. Every control is listed on the Controls screen.", yes: "Got it", danger: false }, () => {});
      return false;
    };
    if (live()) {
      if (begin()) host.close();
      return;
    }
    const st = state();
    const run = () => {
      if (!begin()) return;
      coming = { over: `Daily No. ${st.number}`, title: "Today's five", match: today() };
      host.daily({ fresh: false });
    };
    if (st.status === "other") return ask(discardAsk(st, host.book()), run);
    run();
  }
  const guideAct = () => {
    const g = guideOf(window);
    return g ? { label: g.label, go: guide } : null;
  };

  function pickBook(id) {
    const g = live();
    if (id === host.book() && (!g || g.options.playbook === id)) return shell.pop();
    if (g) {
      return askLeave("book", { book: id }, () => {
        host.setBook(id);
        if (g.mode === "situation") {
          const c = situationCard(g.situation.id);
          coming = c ? { over: c.event, title: c.name, match: matchup(app.theme, g.weather) } : null;
          host.situation(g.situation);
        } else {
          coming = { over: `Daily No. ${state().number}`, title: "Today's five", match: today() };
          host.daily({ fresh: true });
        }
      });
    }
    host.setBook(id);
    shell.pop();
    if (shell.top && shell.top.id === "home") {
      dress(today())(shell.root);
      shell.swap(home(), "playbook");
    }
  }

  // ---- screens

  const sound = {
    on: () => host.sound(),
    toggle() {
      host.setSound(!host.sound());
      settingChanged("sound");
      return host.sound();
    },
    watch: (fn) => onSettingChange(fn),
  };
  const common = () => ({ sound, href, toMain, open: (what) => api.open(what) });

  function home() {
    const st = state();
    const lead = host.lead();
    const all = situations();
    return homeScreen({
      ...common(),
      lead,
      state: st,
      match: today(),
      book: bookCard(host.book()),
      past: history(prefs, dateKey, 4),
      count: situationCount,
      featured: all[(st.number * 7) % all.length],
      share: st.result ? host.keptText({ options: { dateKey }, kept: prefs.daily[dateKey] }) : "",
      play: () => startDaily(),
      startOver: () => startDaily({ fresh: true }),
      resumeOther: () => {
        host.setBook(st.progress.book);
        startDaily();
      },
    });
  }

  function pause(g) {
    const gs = gameState(g, app.theme, dateKey);
    gs.done = over(g);
    const s = app.state;
    const st = gs.kind === "situation" ? state() : null;
    if (gs.kind === "daily" && s && s.phase !== "dead" && Number.isFinite(s.down) && Number.isFinite(s.los)) {
      gs.down = downWords(s.down, s.togo, s.los);
      gs.ball = spotWords(s.los);
      gs.los = s.los;
    }
    const lead = host.lead();
    // A book changed under a running game (only from outside these menus) restarts it.
    const changed = !gs.done && g.options.playbook !== host.book();
    const resume = changed ? () => lead.go() : () => host.close();
    return pauseScreen({
      ...common(),
      game: gs,
      lead: changed ? lead : null,
      count: situationCount,
      resume,
      restart,
      quit,
      result: () => host.result(),
      daily: () => startDaily(),
      dailyNote: !st ? "" : st.progress ? `Snap ${st.progress.snap} of ${st.progress.total}` : st.result ? `Graded ${st.result.text}` : "",
      guide: guideAct(),
      back: () => host.close(),
    });
  }

  const screens = {
    settings: (group) => settingsScreen({ ctx: ctx(), back, kicker: kicker(), group }),
    controls: () =>
      controlsScreen({
        keys: host.keys,
        touch: host.thumbs,
        onTouch: !!app.touch,
        back,
        kicker: kicker(),
        guide: held() && !live() ? null : guideAct(),
        tune: settingGroups(ctx()).some((g) => g.name === "Controls") ? () => (shell.has("settings") ? shell.pop() : api.open("settings", "Controls")) : null,
      }),
    credits: () => creditsScreen({ lines: host.credits(), back, kicker: kicker(), name: host.name, about: host.about }),
    playbook: () => {
      const g = live();
      const p = state().progress;
      return playbookScreen({
        current: g ? g.options.playbook : host.book(),
        pick: pickBook,
        back,
        kicker: kicker(),
        note: g ? "Switching playbooks restarts this game." : "",
        saved: (id) => (!g && p && p.book === id ? `Snap ${p.snap} of ${p.total} saved` : ""),
      });
    },
    situations: (opts = {}) => {
      const g = live();
      return situationsScreen({
        play: (sit) => startSituation(sit),
        back: opts.back || back,
        kicker: kicker() || `${situationCount} real finishes`,
        preview: app.state ? null : (sit) => host.preview(sit),
        playing: g && g.mode === "situation" ? g.situation.id : null,
      });
    },
  };

  const api = {
    shell,
    picture: () => host.picture(),

    menu() {
      ready();
      coming = null;
      const g = held();
      if (g) return shell.show(pause(g), { kind: "pause", dress: dress(matchup(app.theme, g.weather)) });
      return shell.show(home(), { kind: "home", dress: dress(today()) });
    },

    open(what, arg) {
      if (!screens[what]) return null;
      if (what === "situations" && !arg) return host.picker();
      ready();
      if (shell.top) return shell.push(screens[what](arg));
      return shell.show(screens[what](arg), { kind: "alone", dress: dress(matchup(app.theme, app.game && app.game.weather)) });
    },

    // `?` opens the controls and puts them away again.
    help() {
      if (shell.top && shell.top.id === "controls") return shell.back();
      if (shell.top && shell.top.id === "unsupported") return;
      cue("open");
      api.open("controls");
    },

    // The picker, over the screen it was asked for on or by itself.
    situations(fallback) {
      if (shell.top) return api.open("situations", {});
      return api.open("situations", { back: () => (cue("back"), fallback()) });
    },

    dailyFinal(g, share) {
      coming = null;
      ended = g;
      shell.show(dailyFinalScreen(dailyFinal(g, dateKey), { again: () => startDaily({ fresh: true }), menu: leave, href, share }), { kind: "final", dress: dress(matchup(app.theme, g.weather)) });
    },

    situationFinal(g) {
      coming = null;
      ended = g;
      shell.show(
        situationFinalScreen(situationFinal(g), { again: () => startSituation(g.situation), another: () => api.open("situations"), daily: () => startDaily(), menu: leave }),
        { kind: "final", dress: dress(matchup(app.theme, g.weather)) }
      );
    },

    unsupported() {
      shell.show(unsupportedScreen(href), { kind: "fault" });
    },

    // The layer shown while the 3D picture is gone. Returns { el, go }.
    lost({ again, inGame, restore, reload }) {
      const go = button({ label: inGame ? "Resume" : "Try again", kind: "primary", nav: "restore", sound: "start", go: () => restore(go) });
      const s = faultScreen({
        id: "lost",
        glyph: "screen",
        title: "Graphics interrupted",
        say: again ? "The browser still isn't giving the game its 3D graphics. Wait a moment and try again, or reload the page." : `The browser interrupted the 3D graphics, which can happen after switching apps.${inGame ? " Your game is paused where you left it." : ""}`,
        acts: [go, again ? button({ label: "Reload", nav: "reload", glyph: "restart", go: reload }) : null, link({ label: "Play the main game", href })].filter(Boolean),
      });
      const el = h("div", { class: "tv qm", dataset: { kind: "fault", input: "keys" }, "data-audio-cue": "none" }, h("div", { class: "qm-shade", "aria-hidden": "true" }), s.el);
      sheetKeys(el);
      return { el, go };
    },

    // What the wait on screen is for.
    coming() {
      if (coming) return coming;
      const g = app.game;
      if (g && !g.over) {
        const c = g.mode === "situation" && g.situation ? situationCard(g.situation.id) : null;
        return { over: c ? c.event : `Daily No. ${state().number}`, title: c ? c.name : "Today's five", match: matchup(app.theme, g.weather) };
      }
      const c = host.deepLink && !app.game ? situationCard(host.deepLink) : null;
      if (c) return { over: c.event, title: c.name, match: { us: c.us, them: c.them, joiner: "vs", kickoff: "", sky: "" } };
      return host.autoStart && !app.game ? { over: `Daily No. ${state().number}`, title: "Today's five", match: today() } : null;
    },

    // The backdrop's camera. Once it has drawn, the stand-in behind the menu goes.
    backdrop(cam, s, aim, aspect) {
      if (!drawnOnce) {
        drawnOnce = true;
        requestAnimationFrame(() => drawnOnce && shell.root && shell.root.setAttribute("data-drawn", ""));
      }
      return backdropCam(cam, s, aim, aspect, SHOT, zoom);
    },
  };
  menus = api;
  return api;
}
