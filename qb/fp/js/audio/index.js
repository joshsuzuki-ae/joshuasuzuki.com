// First Person's sound. It wraps the shared audio engine: main.js and
// sound-wiring.js keep calling `audio` as before, and what they ask for is
// mixed, timed and placed here.
import { createAudio } from "../../../js/ui/audio.js";
import { EV } from "../../../js/app/game-events.js";
import { RADIO_CUT } from "../../../js/app/call-flow.js";
import { createMixer } from "./mixer.js";
import { createCallGate } from "./call-gate.js";
import { wireMenuCues } from "./menu-cues.js";
import { createVoiceCache } from "./voice-cache.js";
import { linesAhead } from "./ahead.js";
import { createStage } from "./stage.js";
import { fpAudio, guardMenuSliders, uiInner } from "./ui.js";

const GESTURES = ["pointerdown", "pointerup", "mousedown", "touchend", "click", "keydown", "keyup"];
const RETRY_MS = [3000, 8000, 20000];
export const CREDIT = "Crowd, field and weather sounds: public-domain (CC0) recordings from Freesound contributors.";

export function createSoundLog(limit = 300, echo = false) {
  const entries = [];
  const t0 = performance.now();
  return {
    entries,
    add(cue, detail) {
      const e = { t: +((performance.now() - t0) / 1000).toFixed(2), cue, ...detail };
      entries.push(e);
      if (entries.length > limit) entries.splice(0, limit / 3);
      if (echo) console.info(`[audio] ${e.t.toFixed(2)} ${cue}${detail ? " " + JSON.stringify(detail) : ""}`);
    },
  };
}

// `context` lets an offline render supply its own AudioContext.
export function createFpSound({ params = new URLSearchParams(), context = null, ui = { api: fpAudio, inner: uiInner }, voices = createVoiceCache(), bank = {} } = {}) {
  const log = createSoundLog(300, params.has("audiolog"));
  let mixer = null;
  let stage = null;
  let game = null; // what main.js lends: app, view, flow, ...
  let volumes = {};
  let loading = null;
  let retries = 0;
  let retryTimer = 0;
  let sleepTimer = 0;
  let paused = false;
  let slow = false;
  let slowed = false; // slow motion as last heard: a pause inside it doesn't end it
  let ended = null;
  let lastTick = 0;
  let firstIn = null; // lets the bank's download go once the first call's clips are in

  const sleep = (ms) => {
    clearTimeout(sleepTimer);
    sleepTimer = setTimeout(() => {
      if (mixer && (!audio.enabled || (typeof document !== "undefined" && document.hidden))) mixer.ctx.suspend().catch(() => {});
    }, ms);
  };
  const wake = () => {
    clearTimeout(sleepTimer);
    if (!mixer || !audio.enabled) return;
    mixer.fade(true, 0.08);
    if (mixer.ctx.state !== "running" && !(typeof document !== "undefined" && document.hidden)) mixer.ctx.resume().catch(() => {});
  };

  const host = {
    pendingMs: 4000,
    voices,
    context() {
      if (context) return context;
      const AC = typeof window !== "undefined" && (window.AudioContext || window.webkitAudioContext);
      if (!AC) return null;
      try {
        return new AC({ latencyHint: "interactive" });
      } catch {
        return null;
      }
    },
    wire(ctx, api) {
      mixer = createMixer(ctx);
      mixer.setVolumes(volumes, true);
      mixer.setScene(sceneNow(), 0.01);
      stage = createStage(mixer, api, raw, { log: log.add, live: () => audio.enabled && running(), muted: () => !audio.enabled, bank });
      stage.setRate(mixer.rate);
      if (game) stage.attach(game);
      if (!context) mixer.warm((fn) => (window.requestIdleCallback ? window.requestIdleCallback(fn, { timeout: 2000 }) : setTimeout(fn, 200)));
      return { radio: mixer.voice, voice: mixer.voice, sfx: mixer.legacy, crowd: mixer.crowd };
    },
    hold(on, hidden) {
      if (hidden) {
        mixer.fade(false, 0.05);
        sleep(90);
      } else wake();
      applyScene();
    },
    enable(on) {
      if (on) wake();
      else {
        mixer.fade(false, 0.05);
        sleep(90);
      }
    },
    get crowd() {
      return !!stage && stage.ownCrowd;
    },
    clap: (when) => stage.clap(when),
    sprite(name) {
      log.add("loaded", { sprite: name });
      if (firstIn && hosted.has("coach") && hosted.has("sfx")) firstIn();
      if (game) {
        gate.tick(0);
        prepare();
      }
    },
  };

  const audio = createAudio({ host });
  const raw = {};
  for (const k of ["load", "unlock", "setEnabled", "setPaused", "setFocus", "playCall", "stopCall", "cutRadio", "stopPlayCall", "sfx", "react", "setSituation", "after"]) raw[k] = audio[k].bind(audio);
  const rawCalling = Object.getOwnPropertyDescriptor(audio, "calling").get;
  const hosted = audio.hosted;

  // Decodes ahead what this down is likely to need.
  function prepare() {
    const s = game && game.app.state;
    if (!s || s.phase !== "presnap" || !audio.enabled || !hosted.manifest) return;
    voices.prepare(hosted.takes(linesAhead(s, game.app.flow, audio.hasClip)));
  }

  // ------------------------------------------------------------ starting up

  const running = () => !!mixer && (mixer.ctx.state === "running" || !!context);
  const covered = () => !!game && game.covered();
  const gate = createCallGate(
    { playCall: raw.playCall, stopCall: raw.stopCall, cutRadio: raw.cutRadio, callDuration: audio.callDuration, calling: () => rawCalling.call(audio) },
    {
      possible: () => audio.enabled && !hosted.failed && (!!context || (typeof window !== "undefined" && !!(window.AudioContext || window.webkitAudioContext))),
      ready: () => running() && !covered() && (hosted.has("coach") && hosted.has("sfx")),
      grace: 1,
      phase() {
        const f = game && game.app.flow;
        const s = game && game.app.state;
        if (!f || !s) return { t: 0, room: Infinity };
        if (f.stage !== "call") return null;
        const p = f.plan || {};
        const cuts = !f.replaying && !f.lineReplay && !p.noCut && !(p.holdAt > RADIO_CUT) && Number.isFinite(s.playClock);
        return { t: f.t || 0, room: cuts ? (f.t || 0) + s.playClock - RADIO_CUT - 0.1 : Infinity };
      },
      log: log.add,
    }
  );

  function load() {
    if (loading) return loading;
    const shared = raw.load();
    if (stage) stage.load(new Promise((r) => (firstIn = r)));
    loading = Promise.resolve(shared).then((ok) => {
      if (firstIn) firstIn();
      if (hosted.failed) retryLater();
      else retries = 0;
      gate.tick(0);
      return ok;
    });
    return loading;
  }
  function retryLater() {
    if (retryTimer || retries >= RETRY_MS.length) return;
    retryTimer = setTimeout(() => {
      retryTimer = 0;
      retryNow();
    }, RETRY_MS[retries++]);
  }
  function retryNow() {
    clearTimeout(retryTimer);
    retryTimer = 0;
    if (!hosted.failed || !audio.enabled) return;
    log.add("retry");
    loading = Promise.resolve(hosted.retry()).then((ok) => {
      if (hosted.failed) retryLater();
      else retries = 0;
      return ok;
    });
  }

  // ------------------------------------------------------------ the mix

  function sceneNow() {
    if (paused) return "pause";
    if (!game) return "play";
    const { app, flow } = game;
    if (ended && app.game === ended && game.menuOpen() && (!game.atEnd || game.atEnd())) return "end";
    if (!app.state || !app.game) return game.loadingScreen() ? "loading" : "menu";
    if (game.loadingScreen()) return "loading";
    if (game.menuOpen()) return "menu";
    if (slow) return "slow";
    if (app.replay) return "replay";
    const lp = app.loopReplay;
    if (lp && flow.loopTape && !app.sideline) {
      if (lp.paused) return "replayHeld";
      // The end of the play itself is heard in full over the cut.
      if (stage && stage.director.sounding) return "play";
      return lp.speed < 1 ? "replaySlow" : "replay";
    }
    return "play";
  }
  function applyScene() {
    if (!mixer) return;
    const next = sceneNow();
    if (mixer.setScene(next)) {
      stage.setRate(mixer.rate);
      log.add("mix", { scene: next });
    }
  }

  // ------------------------------------------------------------ interface

  function playCue(name, opts) {
    if (!mixer || !audio.enabled) return false;
    if (!running()) {
      // The press that unlocked sound: its cue follows as soon as it runs.
      const asked = performance.now();
      mixer.ctx.resume().then(() => performance.now() - asked < 250 && audio.enabled && (mixer.cue(name, opts), log.add(`ui.${name}`)), () => {});
      return true;
    }
    mixer.cue(name, opts);
    log.add(`ui.${name}`);
    return true;
  }

  function transition(name, opts) {
    if (!mixer || !audio.enabled || !running()) return;
    if (!stage.move(name)) mixer.cue(name, { game: true, ...opts });
    log.add(name);
  }

  let previewAt = 0;
  function preview(id) {
    if (!mixer || !running() || paused) return false;
    const now = performance.now();
    if (now - previewAt < 700) return true;
    if (id === "effects" && hosted.has("sfx")) {
      previewAt = now;
      if (!stage.preview()) raw.sfx("catch");
      return true;
    }
    if (id === "voice" && hosted.has("qb") && !gate.calling) {
      previewAt = now;
      audio.qb.hut({ first: false });
      return true;
    }
    return false;
  }

  ui.inner.attach({
    apply(v) {
      volumes = { ...v };
      if (mixer) mixer.setVolumes(volumes);
    },
    enabled: () => audio.enabled,
    setEnabled: (on) => (game && game.setSound ? game.setSound(on) : audio.setEnabled(on)),
    play: playCue,
    preview,
    status() {
      if (!audio.enabled) return "off";
      if (hosted.failed) return "failed";
      if (!running()) return "locked";
      return hosted.has("coach") && hosted.has("sfx") ? "ready" : "loading";
    },
  });

  // ------------------------------------------------------------ interception

  Object.defineProperty(audio, "calling", { get: () => gate.calling, configurable: true });
  Object.assign(audio, {
    load,
    playCall: gate.playCall,
    stopCall: gate.stopCall,
    cutRadio: gate.cutRadio,
    stopPlayCall() {
      const a = gate.holding && gate.stopCall("stopped");
      if (stage) stage.dropClap();
      return raw.stopPlayCall() || a;
    },
    setEnabled(on) {
      const was = audio.enabled;
      raw.setEnabled(on);
      if (was !== audio.enabled) {
        if (mixer) log.add(on ? "sound.on" : "sound.off");
        if (!on) gate.stopCall("stopped");
        if (!on && stage) stage.mute();
        if (!on) slowed = false;
        else if (hosted.failed) retryNow();
        ui.inner.changed();
      }
    },
    setPaused(on) {
      on = !!on;
      if (on === paused) return;
      paused = on;
      raw.setPaused(on);
      applyScene();
      log.add(on ? "pause" : "resume");
      // (The pause is seen a frame after the press that caused it, which may have spoken already.)
      if (game && !game.loadingScreen() && ui.inner.recent > 400) ui.inner.auto(on ? "open" : "close", 0.5);
    },
    setFocus(amount) {
      slow = amount > 0.5;
      applyScene();
      // (The game lets go of slow motion while paused and takes it up again.)
      if (paused || (game && game.app.paused)) return;
      if (slow !== slowed) transition(slow ? "slow.in" : "slow.out");
      slowed = slow;
    },
    sfx(name, opts) {
      const own = stage ? stage.sfx(name, opts || {}) : null;
      if (own !== null) return own;
      if (audio.enabled && running()) log.add(`sfx.${name}`);
      return raw.sfx(name, opts);
    },
    // Without the bank a kick is a dull thump, not shoulder pads.
    kick() {
      if (stage && stage.kick()) return;
      audio.sfx("bounce");
      audio.sfx("catch", { gainValue: 0.8 });
    },
    react(kind, extra) {
      if (stage && stage.cheer(kind, extra || {}) !== null) return;
      if (audio.enabled && running()) log.add(`crowd.${kind}`);
      return raw.react(kind, extra);
    },
    // What the wiring queues belongs to the down it was queued on: quitting,
    // or a restart still building its first down, leaves it behind.
    after(fn, ms) {
      const app = game && game.app;
      if (!app) return raw.after(fn, ms);
      const { state, game: g } = app;
      return raw.after(() => {
        if (app.state && app.state === state && app.game === g) fn();
      }, ms);
    },
    setSituation(s) {
      raw.setSituation(s);
      if (stage) stage.setSituation(s);
    },
  });
  const CUTS_CALL = new Set(["killWord", "code", "hardCount", "hut", "spike"]);
  for (const k of Object.keys(audio.qb)) {
    const say = audio.qb[k];
    audio.qb[k] = (...a) => {
      if (CUTS_CALL.has(k) && gate.holding) gate.stopCall("stopped");
      const r = say(...a);
      if (audio.enabled && (k === "relayCall" ? r && r.duration : r > 0)) log.add(`qb.${k}`);
      return r;
    };
  }

  // ------------------------------------------------------------ the game

  const seen = { choice: false, lob: false, replay: false, drawer: false, spoke: 0, scrub: null };

  function watch() {
    const { app, flow } = game;
    const s = app.state;
    const choice = !!s && s.phase === "live" && app.pocket.mode === "choose";
    if (choice && !seen.choice && !app.pocket.slow) ui.inner.play("open");
    seen.choice = choice;
    const lob = !!game.lobArmed();
    if (lob && !seen.lob) ui.inner.play("arm");
    seen.lob = lob;
    const drawer = !!(app.drawer || app.menu);
    // A drawer that cued itself since the last frame has been heard, however late this frame is.
    const spoke = ui.inner.toggled !== seen.spoke;
    if (drawer !== seen.drawer && !spoke && s && s.phase === "presnap" && !app.paused) ui.inner.auto(drawer ? "open" : "close", 0);
    seen.drawer = drawer;
    seen.spoke = ui.inner.toggled;
    const lp = app.loopReplay;
    const tape = lp && flow.loopTape;
    const replay = !!(tape || app.replay);
    if (replay && !seen.replay) transition("replay.in");
    seen.replay = replay;
    if (tape && lp.paused) {
      if (seen.scrub !== null && Math.abs(tape.t - seen.scrub) > 0.01) ui.inner.auto("scrub", 0);
      seen.scrub = tape.t;
    } else seen.scrub = null;
  }

  const sound = {
    audio,
    log: log.entries,
    get mixer() {
      return mixer;
    },
    voices,
    get stage() {
      return stage;
    },
    // For offline renders: until the recorded sounds are in, and decoded.
    ready: () => (stage ? stage.load() : Promise.resolve(false)),
    get busy() {
      return !!(voices.busy || (stage && stage.busy));
    },
    async idle() {
      await voices.idle();
      if (stage) await stage.idle();
    },
    // Options for wireSound.
    wiring: {
      ownsPlay: () => !!stage && stage.owns(),
      getState: () => (game ? game.app.state : null),
      getMood() {
        const g = game && game.app.game;
        const ser = g && g.mode === "situation" && g.sitGame && g.sitGame.series;
        return { twoMinute: !!ser && (ser.quarter === 2 || ser.quarter === 4) && ser.clock <= 120, hurryUp: !!ser && !!g.tempo };
      },
    },
    // g: { app, view, flow, events, overlay, covered, menuOpen, loadingScreen, lobArmed, setSound }
    attach(g) {
      game = g;
      if (stage) stage.attach(g);
      g.events.on(EV.DOWN_START, () => {
        ended = null;
        // The flow for this down is made right after it starts.
        queueMicrotask(() => {
          prepare();
          if (stage) stage.down();
        });
        if (hosted.failed && !retryTimer) {
          retries = Math.min(retries, RETRY_MS.length - 1);
          retryNow();
        }
      });
      if (typeof window !== "undefined" && !context) {
        window.fpAudio = ui.api;
        ui.api.log = log.entries;
        if (params.has("audiolog")) {
          ui.api.voiceMemory = () => voices.memory();
          ui.api.bankMemory = () => (stage ? stage.bank.memory() : 0);
        }
        const credit = (m) => m && typeof m.credits === "function" && m.credits(CREDIT);
        if (window.fpMenus) credit(window.fpMenus);
        else window.addEventListener("fp-menus-ready", (e) => credit(e.detail || window.fpMenus), { once: true });
        const unlock = (ev) => {
          if (!audio.enabled) return;
          const act = navigator.userActivation;
          // A touch or a bare modifier grants nothing yet: the next event will.
          if (!running() && act && !act.isActive && !act.hasBeenActive && ev.type !== "click" && ev.type !== "touchend") return;
          if (running() && ev.type !== "pointerdown" && ev.type !== "keydown") return;
          audio.unlock();
        };
        for (const type of GESTURES) window.addEventListener(type, unlock, { capture: true, passive: true });
        window.addEventListener("online", () => {
          retries = 0;
          retryNow();
        });
        if (g.overlay) {
          wireMenuCues({ api: ui.api, inner: ui.inner, overlay: g.overlay });
          guardMenuSliders(g.overlay);
        }
        const css = document.createElement("link");
        css.rel = "stylesheet";
        css.href = new URL("../../audio.css", import.meta.url).href;
        document.head.append(css);
      }
      return sound;
    },
    // Each frame, after the game has moved.
    tick() {
      if (!game) return;
      const now = performance.now();
      const dt = lastTick ? Math.min(0.1, (now - lastTick) / 1000) : 0;
      lastTick = now;
      if (gate.holding) gate.tick(game.app.paused || covered() ? 0 : dt);
      if (!mixer) return;
      if (!audio.enabled) {
        // Followed unheard, so this play's replay has sound once it is back on.
        stage.tick(dt, { paused: paused || !!game.app.paused });
        return;
      }
      // Resumed with slow motion over.
      if (slowed && !slow && !paused && !game.app.paused) slowed = false;
      if (game.atEnd && game.app.game && ended !== game.app.game && game.atEnd()) sound.finish();
      applyScene();
      stage.tick(dt, { paused: paused || !!game.app.paused, slow });
      watch();
    },
    // The end screen is up. tone: "good" | "even" | "bad", or read off the game.
    finish(tone) {
      const g = game && game.app.game;
      if (!g || ended === g) return;
      ended = g;
      if (!tone) {
        if (g.mode === "situation") tone = g.sitGame && g.sitGame.over && g.sitGame.over.achieved ? "good" : "bad";
        else {
          const grade = game.grade ? game.grade(g) : null;
          tone = grade === null || grade === undefined ? "even" : grade >= 70 ? "good" : grade >= 60 ? "even" : "bad";
        }
      }
      applyScene();
      transition(`end.${tone}`, { delay: 0.15 });
    },
    // Until the menus place their own: the volume rows under the Sound choice.
    settingsRows(rows) {
      if (ui.api.ownSettings || !rows.length) return rows;
      return [rows[0], ui.api.createControls({ compact: true }), ...rows.slice(1)];
    },
  };
  return sound;
}
