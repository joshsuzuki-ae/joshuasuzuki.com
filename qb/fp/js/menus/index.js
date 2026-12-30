// First Person's menus. main.js hands over what they need to know and do
// (createMenus), and this file decides what each screen shows and where
// every press leads.
export { wear } from "../broadcast.js";
export { tellSnap } from "./model.js";
import { h, wear } from "./kit.js";
import { createShell, firstInput } from "./shell.js";
import { DIRS, move, focusOn, trapTab } from "./nav.js";
import { registerSetting, settingChanged, exposeMenus, settingGroups, onSettingChange } from "./settings.js";
import { cue, joinOthers, registerGuide, watchGuide, guideOf } from "./bridge.js";
import { mainGameHref, matchup, dailyState, history, bookCard, poolFor, situationCard, situationCount, featuredFor, gameState, leaveAsk, pastDay, isReplay, discardAsk, dailyFinal, situationFinal, downWords, spotWords } from "./model.js";
import { situations } from "./parts.js";
import { createBackdrop } from "./backdrop-view.js";
import { integrate } from "./integration.js";
import { homeScreen } from "./home.js";
import { pauseScreen } from "./pause.js";
import { playbookScreen } from "./pickers.js";
import { situationsScreen } from "./situations.js";
import { settingsScreen } from "./options.js";
import { controlsScreen } from "./controls.js";
import { creditsScreen } from "./credits.js";
import { dailyFinalScreen } from "./finals.js";
import { situationFinalScreen } from "./situation-final.js";
import { askView, unsupportedScreen, lostLayer } from "./dialogs.js";
import { loadingView, slowSheet, knowFor } from "./loading.js";

let menus = null;

// ------------------------------------------------------------ what main.js called `tv`

// The page a wait or a sheet is put on.
export function page(...kids) {
  const wait = kids.some((k) => k && k.classList && k.classList.contains("tv-loading"));
  const el = h("div", { class: "tv qm", dataset: { kind: wait ? "loading" : "slow", input: firstInput() } }, h("div", { class: "qm-shade", "aria-hidden": "true" }), ...kids);
  if (!wait) sheetKeys(el);
  return el;
}

export function loading({ text }) {
  return loadingView({ text, about: menus ? menus.coming() : null, picture: menus ? menus.picture : null, info: menus ? menus.info() : null });
}

export const sheet = (title, close, ...body) => slowSheet(title, close, ...body);

// Arrows and Tab among a sheet's buttons. Escape, Enter and Space stay main.js's.
function sheetKeys(el) {
  el.addEventListener("keydown", (ev) => {
    if (ev.ctrlKey || ev.metaKey || ev.altKey) return;
    const code = ev.code || ev.key;
    if (code === "Tab" || DIRS[code]) el.dataset.input = "keys";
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

export { backdropCam, backdropSpot } from "./backdrop.js";

// ------------------------------------------------------------ the game's own settings

const SOUND_HINT = "All game sound on or off.";
const OWN = {
  Sound: { id: "sound", group: "Audio", order: 10, type: "toggle", calm: SOUND_HINT, hint: () => (window.fpAudio && window.fpAudio.status === "failed" ? "Sound couldn't load. The game will try again." : SOUND_HINT), about: "Turns every sound in the game on or off: the coordinator's call, the crowd, the hits and the menus." },
  Camera: { id: "camera", group: "Game", order: 10, hint: "Where each snap starts.", about: "Helmet puts you behind the quarterback's eyes. Film cam looks down from behind the offense. You can switch at any time during a game." },
  "Broadcast lines": { id: "lines", group: "Game", order: 20, hint: "The lines of scrimmage and to gain on the turf.", about: "Draws the line of scrimmage and the first-down line on the field. Film cam shows them by default." },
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
  const { app, prefs } = host;
  let dateKey = host.dateKey;
  const href = mainGameHref(location.search);
  let adopted = false;
  let coming = null; // what was just started, for the wait that follows
  let drawnOnce = false;
  let featured = null;
  let retry = 0;

  // Brings the menus' today up to the clock's.
  const roll = () => {
    if (host.rollDay) host.rollDay();
    const now = host.today ? host.today() : dateKey;
    if (now !== dateKey) {
      dateKey = now;
      featured = null;
    }
    return dateKey;
  };
  const dayOf = (g) => (g && g.options && g.options.dateKey) || dateKey;
  // Leaving a Daily whose day is over gives it up.
  const letGo = (g) => {
    if (g && host.forget && pastDay(g, roll())) host.forget(dayOf(g));
  };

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
    key: (ev, code, s) => !!beside && !!beside.key && beside.key(ev, code, s),
    onChange: (s) => {
      if (!s) {
        backdrop.shown(null, null);
        if (beside) beside.shown(null, null);
        return;
      }
      if (s.id === "home") host.preview(null);
      if (s.follow) s.follow();
      // Anything over the first screen is a sheet to the game's own keys.
      host.sheet(shell.depth > 1 || shell.root.dataset.kind === "alone" ? () => shell.back() : null);
      backdrop.shown(shell.root, s);
      if (beside) beside.shown(shell.root, s);
      if (aimAt(s)) host.aim();
    },
  });

  // What any screen may read about the game around it. Read only.
  const info = () => ({ app, game: app.game || null, prefs, dateKey: roll(), theme: app.theme || null, touch: !!app.touch, inGame: !!live(), book: host.book(), href, picture: host.picture() });
  const backdrop = createBackdrop({ redraw: () => host.aim(), rebuild: () => host.rebuild && host.rebuild(), info });
  let beside = null;
  const aimAt = (s) => backdrop.aim(shell.root, s);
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
      registerSetting({ id: "guide", group: "Game", order: 90, type: "action", label: "Tutorial", hint: (c) => guideHint(c.inGame), button: "Start", when: () => !!guideOf(window) && !(held() && !live()), run: () => guide() });
      // (The start menu has a place of its own for these.)
      registerSetting({ id: "credits", group: "Game", order: 95, type: "action", label: "Credits", hint: "Who made the assets this game is built with.", button: "View", when: () => !shell.has("home"), run: () => api.open("credits") });
    }
  }
  function guideHint(inGame) {
    const g = guideOf(window);
    const status = g && (g.status || (window.fpControls && window.fpControls.guide && window.fpControls.guide.status));
    const what = status === "new" ? "Walk through the basics" : status === "active" ? "Start the walk through the basics over" : "Walk through the basics again";
    return inGame ? `${what} on your next snap.` : `${what} in today's five.`;
  }
  const exposed = exposeMenus(window, { guide: registerGuide, open: (what, arg) => api.open(what, arg) });
  watchGuide(window);

  const dress = (m) => (root) => {
    if (m) {
      wear(root, m.us, "--us2");
      wear(root, m.them, "--them");
    }
    root.toggleAttribute("data-drawn", drawnOnce || !!app.state);
  };
  const ask = (q, yes) => shell.ask(q && { info: info(), ...q }, yes, askView);
  // Counts a snap just finished, for the question about leaving.
  function settle(g) {
    if (g.mode !== "daily") return { pending: false, filmed: false };
    const n = g.snaps.length;
    const r = host.settle(true);
    if (g.snaps.length !== n && live() && shell.has("pause")) shell.renew(pause(g));
    return { pending: r === true, filmed: r === "film" };
  }
  // Asks before `what` ends the game in progress. A snap just finished counts first.
  function askLeave(what, more, yes) {
    const was = live();
    const { pending, filmed } = was ? settle(was) : { pending: false, filmed: false };
    if (was && !live()) return host.result();
    const q = leaveAsk(was, what, { dateKey: roll(), pending, filmed, replay: isReplay(was, prefs), ...more });
    ask(q && { ...q, what, game: was, pending }, () => {
      if (!was || was.mode !== "daily") return yes();
      host.settle();
      if (filmed && !live()) return host.result();
      if (what === "switch") letGo(was);
      yes();
    });
  }
  const back = () => shell.back();
  const kicker = () => (shell.has("pause") ? "Paused" : shell.has("home") ? "Main menu" : "");

  const today = (day = dateKey) => {
    const g = host.previewGame(day);
    return matchup(host.themeFor(g), g.weather);
  };
  // A situation's matchup before its game exists, under that game's own sky.
  const ahead = (c) => {
    const m = host.situationTheme ? matchup(host.situationTheme(c.sit)) : null;
    return m ? { ...m, us: c.us, them: c.them } : { us: c.us, them: c.them, joiner: "vs", kickoff: "", sky: "" };
  };
  // The same for a situation already under way.
  const under = (c, g) => {
    const m = matchup(app.theme, g.weather);
    return m && { ...m, us: c.us, them: c.them };
  };
  const state = (day = roll()) => dailyState(prefs, day, host.book());

  // ---- starting things

  // `start` holds until the new game's first snap: the game left behind and
  // the saved run being picked up.
  const dailyComing = (st, fresh, day = dateKey) => ({ over: `Daily No. ${st.number}`, title: "Today's five", dateKey: day, match: today(day), kind: "daily", start: { after: app.game || null, resume: !fresh && st.status === "resume" ? st.progress : null } });

  // `dateKey`: the day to play. Left out, it is today as the press lands.
  function startDaily({ fresh = false, dateKey: asked = null } = {}) {
    const day = asked || roll();
    const st = state(day);
    const run = () => {
      // The day turned while he was being asked: what he agreed to was about the old one.
      if (!asked && roll() !== day) return startDaily();
      coming = dailyComing(state(day), fresh, day);
      host.daily({ fresh, dateKey: day });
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
      coming = c ? { over: c.event, title: c.name, match: ahead(c), kind: "situation", situation: c } : null;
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
    else startDaily({ fresh: true, dateKey: dayOf(g) });
  }

  function leave() {
    // The stand-in covers the window until the stadium behind the menu is drawn again.
    drawnOnce = false;
    host.quit();
    beside.left();
  }

  function quit() {
    if (!live()) return leave();
    askLeave("quit", {}, leave);
  }

  function toMain(ev) {
    const g = live();
    if (!g && ev.detail && shell.has("pause") && shell.fresh(600)) return ev.preventDefault();
    if (!g || ev.ctrlKey || ev.metaKey || ev.shiftKey) return;
    const { pending, filmed } = settle(g);
    const q = leaveAsk(g, "main", { dateKey: roll(), pending, filmed, replay: isReplay(g, prefs) });
    if (!q) return;
    ev.preventDefault();
    ask({ ...q, what: "main", game: g, pending }, () => {
      if (filmed) host.settle();
      letGo(g);
      location.assign(href);
    });
  }

  function guide() {
    const g = guideOf(window);
    if (!g) return;
    if (beside.start && beside.start(g, { inGame: !!live(), state: state(), ask, daily: (o = {}) => startDaily(o) })) return;
    const begin = () => {
      beside.guide(!!live());
      if (g.replay()) return true;
      ask({ title: "No tutorial right now", say: "The tutorial can't start here. Every control is listed on the Controls screen.", yes: "Got it", danger: false }, () => {});
      return false;
    };
    if (live()) {
      if (begin()) {
        if (host.clearPanels) host.clearPanels();
        host.close();
      }
      return;
    }
    const day = roll();
    const st = state(day);
    const run = () => {
      if (!begin()) return;
      const now = roll();
      coming = dailyComing(state(now), false, now);
      host.daily({ fresh: false, dateKey: now });
    };
    if (st.status === "other") return ask(discardAsk(st, host.book()), run);
    run();
  }
  const guideAct = () => {
    const g = guideOf(window);
    if (!g) return null;
    const act = { label: g.label, go: guide };
    return beside.offer ? beside.offer(act, g) : act;
  };

  function pickBook(id) {
    const g = live();
    if (id === host.book() && (!g || g.options.playbook === id)) return shell.pop();
    if (g) {
      return askLeave("book", { book: id }, () => {
        host.setBook(id);
        if (g.mode === "situation") {
          const c = situationCard(g.situation.id);
          coming = c ? { over: c.event, title: c.name, match: under(c, g), kind: "situation", situation: c } : null;
          host.situation(g.situation);
        } else {
          const day = dayOf(g);
          coming = dailyComing(state(day), true, day);
          host.daily({ fresh: true, dateKey: day });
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
  const common = () => ({ sound, href, toMain, open: (what, arg) => api.open(what, arg), info: info() });

  const savedNow = () => JSON.stringify([state(), history(prefs, dateKey, 4)]);

  function home() {
    const day = roll();
    shownSaved = savedNow();
    const st = state(day);
    // A press meant for the day on screen, landing just after it turned, starts the new one.
    const press = (o) => () => startDaily(roll() === day ? o : {});
    const lead = host.lead();
    const all = situations();
    const past = history(prefs, dateKey, 4);
    // (Whoever has finished no Daily, as the start menu reckons it.)
    const pick = featuredFor(all, st.number, !past.played);
    featured = pick.id;
    const screen = homeScreen({
      ...common(),
      pinned: !!host.pinned,
      turned: () => shell.top === screen && follow(),
      lead,
      state: st,
      match: today(),
      book: bookCard(host.book(), poolFor(day)),
      past,
      count: situationCount,
      featured: pick,
      situations: all,
      guide: guideAct(),
      ask,
      playSituation: (id) => {
        const c = all.find((x) => x.id === id);
        if (c) startSituation(c.sit);
      },
      share: st.result ? host.keptText({ options: { dateKey }, kept: prefs.daily[dateKey] }) : "",
      play: press({}),
      startOver: press({ fresh: true }),
      resumeOther: () => {
        if (roll() === day) host.setBook(st.progress.book);
        startDaily();
      },
    });
    shownDay = day;
    return screen;
  }

  // Brings whatever is open up to today. A game under it is left alone.
  function follow() {
    clearTimeout(retry);
    const s = shell.top;
    const day = roll();
    if (!s) return;
    if (shell.asking || host.blocked()) {
      retry = setTimeout(follow, 1000);
      return;
    }
    if (s.follow) return s.follow();
    if (shell.has("home") && (shownDay !== day || shownSaved !== savedNow())) {
      dress(today())(shell.root);
      shell.root.removeAttribute("data-bd-light");
      shell.renew(home());
    } else if (shell.has("pause") && held() && shownDay !== day) shell.renew(pause(held()));
  }
  let shownDay = dateKey;
  let shownSaved = "";

  // The newer day's Daily to offer after `g`, unless that one is played too.
  function nextDaily(g) {
    const day = roll();
    if (!pastDay(g, day)) return null;
    const st = state(day);
    return st.status === "done" ? null : { number: st.number, go: () => startDaily() };
  }

  function pause(g) {
    shownDay = roll();
    const gs = gameState(g, app.theme, dateKey, host.elapsed ? host.elapsed() : null);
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
      ask,
      back: () => host.close(),
    });
  }

  const screens = {
    settings: (group) => settingsScreen({ ctx: ctx(), back, kicker: kicker(), group, info: info(), ask }),
    controls: () =>
      controlsScreen({
        info: info(),
        open: (what, arg) => api.open(what, arg),
        keys: host.keys,
        touch: host.thumbs,
        onTouch: !!app.touch,
        back,
        kicker: kicker(),
        guide: held() && !live() ? null : guideAct(),
        tune: settingGroups(ctx()).some((g) => g.name === "Controls") ? () => {
          if (!shell.has("settings")) return api.open("settings", "Controls");
          shell.pop();
          if (shell.top && shell.top.turnTo) shell.top.turnTo("Controls");
        } : null,
      }),
    credits: () => creditsScreen({ lines: host.credits(), back, kicker: kicker(), name: host.name, about: host.about }),
    playbook: () => {
      const g = live();
      const p = state().progress;
      return playbookScreen({
        info: info(),
        open: (what, arg) => api.open(what, arg),
        current: g ? g.options.playbook : host.book(),
        // The plays of the game this was opened over, as its pause menu counts them.
        pool: poolFor(dateKey, held()),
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
        info: info(),
        open: (what, arg) => api.open(what, arg),
        featured: opts.at || featured,
        at: opts.at || null,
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
    info,
    // Whether a menu over the game holds it, and whether its end screen is next.
    holds: () => !!held(),
    ends: (g) => (ended = g),

    // The day turned, or another tab saved something.
    follow,

    menu() {
      ready();
      coming = null;
      roll();
      // A play that is over counts before the menu sums the game up.
      if (host.count && app.game && app.game.mode === "daily") host.count();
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
      let next = nextDaily(g);
      const screen = dailyFinalScreen(dailyFinal(g, dateKey), { next, again: () => startDaily({ fresh: true, dateKey: dayOf(g) }), menu: leave, href, share, info: info(), situations: () => api.open("situations"), open: (what, arg) => api.open(what, arg) });
      screen.follow = () => {
        const now = nextDaily(g);
        if ((now && now.number) === (next && next.number)) return;
        next = now;
        screen.offer(next);
      };
      shell.show(screen, { kind: "final", dress: dress(matchup(app.theme, g.weather)) });
    },

    situationFinal(g) {
      coming = null;
      ended = g;
      shell.show(
        situationFinalScreen(situationFinal(g), { again: () => startSituation(g.situation), another: () => api.open("situations"), daily: () => startDaily(), menu: leave, href, info: info(), open: (what, arg) => api.open(what, arg), next: (id) => {
            const c = situationCard(id);
            if (c) startSituation(c.sit);
          } }),
        { kind: "final", dress: dress(matchup(app.theme, g.weather)) }
      );
    },

    unsupported() {
      shell.show(unsupportedScreen(href), { kind: "fault" });
    },

    // The layer shown while the 3D picture is gone. Returns { el, go }.
    lost({ again, inGame, restore, reload }) {
      const { el, go } = lostLayer({ again, inGame, restore, reload, href, info: info() });
      sheetKeys(el);
      return { el, go };
    },

    // What the wait on screen is for.
    coming() {
      if (coming) return coming;
      const g = app.game;
      if (g && !g.over) {
        const c = g.mode === "situation" && g.situation ? situationCard(g.situation.id) : null;
        return { over: c ? c.event : `Daily No. ${state(dayOf(g)).number}`, title: c ? c.name : "Today's five", match: c ? under(c, g) : matchup(app.theme, g.weather), kind: c ? "situation" : "daily", situation: c };
      }
      const c = host.deepLink && !app.game ? situationCard(host.deepLink) : null;
      if (c) return { over: c.event, title: c.name, match: ahead(c), kind: "situation", situation: c };
      return host.autoStart && !app.game ? { over: `Daily No. ${state().number}`, title: "Today's five", match: today(), kind: "daily" } : null;
    },

    // The backdrop's camera. Once it has drawn, the stand-in behind the menu goes.
    backdrop(cam, s, aim, aspect) {
      if (!drawnOnce) {
        drawnOnce = true;
        requestAnimationFrame(() => drawnOnce && shell.root && shell.root.setAttribute("data-drawn", ""));
      }
      return backdrop.cam(cam, s, aim, aspect);
    },
  };
  beside = integrate({ shell, host, info, open: (what, arg) => api.open(what, arg), guide, ask, ready, exposed, refresh: () => shell.top && shell.top.id === "home" && shell.swap(home()) });
  knowFor(info);
  menus = api;
  return api;
}
