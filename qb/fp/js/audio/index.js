// First Person's sound. It wraps the shared audio engine: main.js and
// sound-wiring.js keep calling `audio` as before, and what they ask for is
// mixed, timed and placed here.
import { createAudio } from "../../../js/ui/audio.js";
import { EV } from "../../../js/app/game-events.js";
import { RADIO_CUT } from "../../../js/app/call-flow.js";
import { momentMood } from "../../../js/ui/daily-moment.js";
import { createMixer } from "./mixer.js";
import { createCallGate } from "./call-gate.js";
import { wireMenuCues } from "./menu-cues.js";
import { createHudCues } from "./hud-cues.js";
import { packCredits } from "./packs/index.js";
import { createVoiceCache } from "./voice-cache.js";
import { createVoiceAhead } from "./voice-ahead.js";
import { createStage } from "./stage.js";
import { fpAudio, gainOf, guardMenuSliders, uiInner } from "./ui.js";
import { createRest } from "./idle-rest.js";
import { withLightSfx } from "./light-sfx.js";
import { ALWAYS_LIGHT, VOICE_SECONDS, VOICE_SPARE } from "./voice-stages.js";

const GESTURES = ["pointerdown", "pointerup", "mousedown", "touchend", "click", "keydown", "keyup"];
const PRESSES = ["pointerdown", "keydown", "wheel", "touchstart"];
// Under the lighter default the context asks for a 20 ms buffer: a little
// later sound for noticeably less work. A number keeps it near 20 ms
// everywhere, where "playback" may mean far more.
export const LEAN_LATENCY = 0.02;
const RETRY_MS = [3000, 8000, 20000];
export const CREDIT = "Crowd, field and weather sounds: public-domain (CC0) recordings from Freesound contributors.";
// Lines the licenses of recorded sounds ask to be shown in the game.
export const CREDITS = packCredits();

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
// `light`: hold less decoded and let an idle context sleep. On unless a
// context is supplied. `weight`: { lean, on } (js/gameday/weight.js), here or
// in what attach() is given.
export function createFpSound({ params = new URLSearchParams(), context = null, ui = { api: fpAudio, inner: uiInner }, light = !context, voices = light ? withLightSfx(createVoiceCache({ seconds: VOICE_SECONDS, always: ALWAYS_LIGHT, spare: VOICE_SPARE })) : createVoiceCache(), bank = {}, weight = null } = {}) {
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
  let rest = null;
  const lean = () => !!(weight && weight.lean);
  const hidden = () => typeof document !== "undefined" && !!document.hidden;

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
    light,
    context() {
      if (context) return context;
      const AC = typeof window !== "undefined" && (window.AudioContext || window.webkitAudioContext);
      if (!AC) return null;
      try {
        return new AC({ latencyHint: light && lean() ? LEAN_LATENCY : "interactive" });
      } catch {
        if (!light || !lean()) return null;
      }
      try {
        return new AC({ latencyHint: "interactive" });
      } catch {
        return null;
      }
    },
    wire(ctx, api) {
      mixer = createMixer(ctx, { light });
      mixer.setVolumes(volumes, true);
      mixer.setScene(sceneNow(), 0.01);
      stage = createStage(mixer, api, raw, { log: log.add, live: () => audio.enabled && running(), bank, light: light ? { active: inGame(), lost: () => voices.standIn && voices.standIn() } : null });
      stage.setRate(mixer.rate);
      if (game) stage.attach(game);
      if (light) {
        rest = createRest({
          ctx,
          mixer,
          lean,
          log: log.add,
          able: () => audio.enabled && !hidden(),
          silent: () => {
            const heard = (id) => gainOf(volumes[id] ?? 1) > 0;
            return !heard("master") || !((heard("crowd") && stage.hasCrowd) || (heard("effects") && stage.ambience.on));
          },
          // (Paused, the field is muted and the voices held; a reaction fades with the crowd.)
          busy: () => !paused && (stage.sounding || gate.calling || audio.relaying || audio.voiceLeft > 0),
          onRest: (on) => stage.light.rest(on),
        });
        rest.scene(mixer.scene);
      }
      if (!context) mixer.warm((fn) => (window.requestIdleCallback ? window.requestIdleCallback(fn, { timeout: 2000 }) : setTimeout(fn, 200)));
      return { radio: mixer.voice, voice: mixer.voice, sfx: mixer.legacy, crowd: mixer.crowd };
    },
    hold(on, hidden) {
      if (hidden) {
        if (rest) rest.reset();
        mixer.fade(false, 0.05);
        sleep(90);
      } else wake();
      applyScene();
      if (rest && !hidden) rest.resume();
    },
    enable(on) {
      if (on) {
        wake();
        if (rest) rest.resume();
      } else {
        if (rest) rest.reset();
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
  for (const k of ["load", "unlock", "setEnabled", "setPaused", "setFocus", "playCall", "stopCall", "cutRadio", "stopPlayCall", "sfx", "react", "setSituation"]) raw[k] = audio[k].bind(audio);
  const rawCalling = Object.getOwnPropertyDescriptor(audio, "calling").get;
  const hosted = audio.hosted;

  const ahead = createVoiceAhead({ voices, audio, hosted, game: () => game, log: log.add, staged: light });
  const prepare = () => ahead.prepare();

  // ------------------------------------------------------------ starting up

  // (A context waking from rest plays what is scheduled on it now.)
  const running = () => !!mixer && (rest && rest.resting ? rest.waking : mixer.ctx.state === "running" || !!context);
  const inGame = () => !game || !!(game.app && game.app.game) || !!(game.loadingScreen && game.loadingScreen());
  const need = () => {
    if (rest && rest.resting) rest.need();
  };
  const covered = () => !!game && game.covered();
  const gate = createCallGate(
    { playCall: ahead.wrap ? ahead.wrap(raw.playCall) : raw.playCall, stopCall: raw.stopCall, cutRadio: raw.cutRadio, callDuration: audio.callDuration, calling: () => rawCalling.call(audio) },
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
    if (rest) {
      rest.scene(next);
      stage.setActive(inGame());
    }
  }

  // ------------------------------------------------------------ interface

  function playCue(name, opts) {
    if (!mixer || !audio.enabled) return false;
    if (rest) rest.cue();
    if (!running()) {
      // The press that unlocked sound: its cue follows as soon as it runs.
      const asked = performance.now();
      mixer.ctx.resume().then(() => performance.now() - asked < 250 && audio.enabled && (mixer.cue(name, opts), log.add(`ui.${name}`)), () => {});
      return true;
    }
    const src = mixer.cue(name, opts);
    log.add(`ui.${name}`, src && src.pack ? { pack: src.pack } : undefined);
    return true;
  }

  function transition(name, opts) {
    if (rest && audio.enabled) rest.cue();
    if (!mixer || !audio.enabled || !running()) return;
    const src = stage.move(name) ? null : mixer.cue(name, { game: true, ...opts });
    log.add(name, src && src.pack ? { pack: src.pack } : undefined);
  }

  let previewAt = 0;
  function preview(id) {
    if (rest && !paused && audio.enabled && (id === "effects" || id === "voice")) rest.cue();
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
      if (rest) rest.reweigh();
    },
    enabled: () => audio.enabled,
    setEnabled: (on) => (game && game.setSound ? game.setSound(on) : audio.setEnabled(on)),
    play: playCue,
    preview,
    status() {
      if (!audio.enabled) return "off";
      if (hosted.failed) return "failed";
      if (!running() && !(rest && rest.resting)) return "locked";
      return hosted.has("coach") && hosted.has("sfx") ? "ready" : "loading";
    },
  });

  // ------------------------------------------------------------ interception

  Object.defineProperty(audio, "calling", { get: () => gate.calling, configurable: true });
  Object.assign(audio, {
    load,
    // (The menus call this on each key they take.)
    unlock() {
      if (rest && audio.enabled) {
        rest.input();
        if (rest.resting) return;
      }
      raw.unlock();
    },
    playCall: (c, o) => {
      need();
      return gate.playCall(c, o);
    },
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
        if (!on && stage) stage.leave();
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
      need();
      const own = stage ? stage.sfx(name, opts || {}) : null;
      if (own !== null) return own;
      if (audio.enabled && running()) log.add(`sfx.${name}`);
      return raw.sfx(name, opts);
    },
    // Without the bank a kick is a dull thump, not shoulder pads.
    kick(kind) {
      need();
      if (stage && stage.kick(kind)) return;
      audio.sfx("bounce");
      audio.sfx("catch", { gainValue: 0.8 });
    },
    react(kind, extra) {
      need();
      if (stage && stage.cheer(kind, extra || {}) !== null) return;
      if (audio.enabled && running()) log.add(`crowd.${kind}`);
      return raw.react(kind, extra);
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
      need();
      if (CUTS_CALL.has(k) && gate.holding) gate.stopCall("stopped");
      const r = say(...a);
      if (audio.enabled && (k === "relayCall" ? r && r.duration : r > 0)) log.add(`qb.${k}`);
      return r;
    };
  }

  // ------------------------------------------------------------ the game

  let hud = null;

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
        const mood = g && g.mode === "daily" && momentMood(game.app.scenario);
        if (mood) return mood;
        return { twoMinute: !!ser && (ser.quarter === 2 || ser.quarter === 4) && ser.clock <= 120, hurryUp: !!ser && !!g.tempo };
      },
    },
    // g: { app, view, flow, events, overlay, covered, menuOpen, loadingScreen, lobArmed, setSound }
    attach(g) {
      game = g;
      if (stage) stage.attach(g);
      if (g.weight) weight = g.weight;
      if (light && weight && weight.on) weight.on(() => rest && rest.reweigh());
      hud = createHudCues({ game: g, inner: ui.inner, api: ui.api, transition, stage: () => stage, log: log.add, doc: !context && typeof document !== "undefined" ? document : null });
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
          ui.api.cueMemory = () => (mixer ? mixer.memory() : 0);
        }
        const credit = (m) => m && typeof m.credits === "function" && m.credits(CREDITS.length ? CREDIT.replace("public-domain (CC0) recordings", "also public-domain (CC0) recordings") : CREDIT);
        if (window.fpMenus) credit(window.fpMenus);
        else window.addEventListener("fp-menus-ready", (e) => credit(e.detail || window.fpMenus), { once: true });
        const unlock = (ev) => {
          if (!audio.enabled) return;
          if (rest && rest.resting) return;
          const act = navigator.userActivation;
          // A touch or a bare modifier grants nothing yet: the next event will.
          if (!running() && act && !act.isActive && !act.hasBeenActive && ev.type !== "click" && ev.type !== "touchend") return;
          if (running() && ev.type !== "pointerdown" && ev.type !== "keydown") return;
          audio.unlock();
        };
        for (const type of GESTURES) window.addEventListener(type, unlock, { capture: true, passive: true });
        if (light) {
          const press = () => rest && rest.input();
          for (const type of PRESSES) window.addEventListener(type, press, { capture: true, passive: true });
          window.addEventListener("pointermove", () => rest && rest.input(true), { capture: true, passive: true });
        }
        window.addEventListener("online", () => {
          retries = 0;
          retryNow();
        });
        if (g.overlay) {
          wireMenuCues({ api: ui.api, inner: ui.inner, overlay: g.overlay, game: g });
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
      if (!mixer || !audio.enabled) return;
      // Resumed with slow motion over.
      if (slowed && !slow && !paused && !game.app.paused) slowed = false;
      if (game.atEnd && game.app.game && ended !== game.app.game && game.atEnd()) sound.finish();
      applyScene();
      stage.tick(dt, { paused: paused || !!game.app.paused, slow });
      hud.tick(dt);
      ahead.tick(dt);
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
