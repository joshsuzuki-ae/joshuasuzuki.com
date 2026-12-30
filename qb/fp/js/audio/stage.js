// The recorded field, crowd and weather, joined to the game. Until a sprite
// has arrived, or if it never does, the shared engine's sounds stand in.
import { createBank } from "./bank.js";
import { createField } from "./field.js";
import { createCrowd } from "./crowd.js";
import { createAmbience } from "./ambience.js";
import { createDirector } from "./director.js";
import { sideOf } from "./space.js";
import { openSprite } from "./voice-cache.js";
import { createLightBank, KEEP as LIGHT_KEEP } from "./light-bank.js";
import { PACKS, filled, merged } from "./packs/index.js";
import { spikeBounces } from "./bounces.js";
import { kickSound, playKick } from "./kicks.js";
import { BEAT, FIRST_BEAT, MOVES, moveGain } from "./moves.js";

export { MOVES };

// The shared engine's names for field sounds, as the bank has them.
const NAMED = { whistle: "whistleLong", whistleShort: "whistle", snap: "snap", throw: "throw", catch: "catch", hit: "hit", sack: "sack", lineClash: "clash", bounce: "bounce", teamClap: "clap" };
// And back, for when only the field sprite is in.
const OLD_REACT = { stop: "incomplete" };
const OLD_KINDS = new Set(["td", "bigPlay", "firstDown", "complete", "incomplete", "sack", "int", "fumble", "penaltyOffense", "penaltyDefense"]);
const KEEP = 45; // seconds of reactions held decoded
const FIELD_TRIES = 3;

const r2 = (v) => Math.round(v * 100) / 100;

// raw: the shared engine's { sfx, react }. live(): sound is on and running.
// light: options for light-bank.js, to hold less decoded.
export function createStage(mixer, hosted, raw, { log = () => {}, live = () => true, dice = Math.random, bank: bankOpts = {}, light: lightOpts = null } = {}) {
  const ctx = mixer.ctx;
  let game = null;
  const packs = filled(bankOpts.packs || PACKS);
  const light = lightOpts && createLightBank({ open: bankOpts.open || openSprite, ...lightOpts });
  const bank = createBank(hosted, {
    dice,
    packs,
    open: openSprite,
    lazy: (name) => name === "stadium",
    resident: (c) => !light && c.group.startsWith("bed."),
    keep: light ? LIGHT_KEEP : KEEP,
    light,
    ...bankOpts,
  });
  // (The shared engine builds its crowd bus after this.)
  const toCrowd = ctx.createGain();
  const crowd = createCrowd(ctx, toCrowd, bank, { dice, log, game: () => game, light });
  const field = createField(mixer, bank, { dice, onImpact: (dip, at) => crowd.on && crowd.dip(dip, at), light });
  const ambience = createAmbience(mixer, bank, { dice, log, light });
  const ear = field.ear;
  const before = { ...ear }; // the ear on the play's last live frame

  let loading = null;
  let crowdLost = false;
  let skipped = false; // the shared engine left its crowd out for ours
  let tries = 0;
  let fieldLost = false;
  let whistleAt = -9;
  let heartAt = 0;
  let steps = 0;
  let clap = null;
  let kicked = { kind: null, at: -9 };
  let fedAt = 0;
  let aside = false; // on the sideline, where the last play's replay is out of sight
  const frame = { s: null, frames: null, film: null, tape: null, dt: 0, tempo: 1, ready: false };
  const tape = { t: 0, holding: false, paused: false, key: null, duration: 0 };

  const hasField = () => bank.has("field");
  const next = () => !!(game && game.nextRenderer && game.nextRenderer());
  const choosers = packs.map((p) => p.choose).filter(Boolean);
  const chosen = (c) => {
    for (const f of choosers) {
      const name = f(c.name, c, { s: director.owned, game });
      if (name) return name;
    }
    return c.name;
  };
  const levels = merged("levels", packs);
  if (mixer.useRecorded && packs.length) {
    mixer.useRecorded((name) => {
      const c = bank.pick(`ui.${name}`);
      return c && c.buf ? { buf: c.buf, s: c.s, d: c.d, pack: c.sprite, gain: (c.gain || 1) * 10 ** ((levels[name] ?? (name.startsWith("end.") ? 0 : -18)) / 20) } : null;
    });
  }
  const canDirect = () => hasField() && live();

  function oldCrowd() {
    if (skipped && !hosted.has("crowd")) {
      skipped = false;
      hosted.fetchSprite("crowd");
    }
  }

  function loadField() {
    fieldLost = false;
    return bank.load("field").then((ok) => {
      fieldLost = !ok;
      if (!ok) return light && lightOpts.lost ? lightOpts.lost() : undefined;
      const got = packs.filter((p) => p.kind === "field" && bank.has(p.name)).map((p) => p.name);
      log("loaded", got.length ? { sprite: "field", packs: got.join("+") } : { sprite: "field" });
    });
  }

  // `after`: what should come down first.
  function load(after = null) {
    if (loading) return loading;
    if (after) {
      loading = Promise.resolve(after).then(begin, begin);
      return loading;
    }
    return (loading = begin());
  }

  function begin() {
    const f = loadField();
    const c = bank.load("stadium").then((ok) => {
      if (ok && bank.knows("bed.murmur")) {
        toCrowd.connect(hosted.bus.crowd);
        crowd.setSituation(hosted.situation || {});
        crowd.start();
        crowd.prepare();
        const got = packs.filter((p) => p.kind === "stadium" && bank.has(p.name)).map((p) => p.name);
        log("loaded", got.length ? { sprite: "stadium", packs: got.join("+") } : { sprite: "stadium" });
        return;
      }
      crowdLost = true;
      oldCrowd();
    });
    const u = packs.some((p) => p.kind === "ui") ? bank.load("ui").then((ok) => ok && log("loaded", { sprite: "ui" })) : null;
    return Promise.all([f, c, u]).then(() => true);
  }

  function sound(name, o, again = false) {
    if (!live()) return null;
    const got = field.play(name, o);
    if (!got) return null;
    if (name === "whistle" || name === "whistleLong") whistleAt = got.at;
    if (o.foot) steps++;
    else if (!o.minor) log(`${again ? "replay" : "sfx"}.${o.as || name}`, { take: got.clip.id, pan: r2(got.pan), yd: Math.round(got.dist), ...(got.clip.sprite && got.clip.sprite !== "field" ? { pack: got.clip.sprite } : null), ...(o.as && o.as !== name ? { as: name } : null), ...o.note });
    return got;
  }

  function react(kind, o = {}) {
    if (!live()) return false;
    if (crowd.on) return crowd.react(kind, o);
    const old = OLD_REACT[kind] || kind;
    if (o.scale != null || !OLD_KINDS.has(old)) return false;
    log(`crowd.${old}`);
    raw.react(old, { offenseHome: o.offenseHome ?? home() });
    return true;
  }

  const home = () => {
    const g = game && game.app.game;
    return g && "road" in g ? !g.road : !!crowd.situation.offenseHome;
  };

  const director = createDirector(
    {
      ear,
      home,
      next,
      game: () => game,
      step: () => ambience.weather.step,
      lift: (v) => crowd.setLift(v),
      drop: () => crowd.drop(),
      cut: () => field.hush(0.12, false, true),
      cutReplay: () => field.hushReplay(),
      react: (kind, facts) => react(kind, { ...facts, offenseHome: home() }),
      foresee: light ? (clip) => light.soon(clip) : null,
      expect: light ? (kind, facts) => live() && crowd.expect(kind, { ...facts, offenseHome: home() }) : null,
      play(c, delay, scale, again) {
        const from = c.held && !again ? before : ear;
        let pan = c.pan || 0;
        // A sack comes from the side the rusher did.
        if (c.from && from.inside) pan += sideOf(from, c.from.x, c.from.y);
        const got = sound(choosers.length ? chosen(c) : c.name, { as: c.name, x: c.x, y: c.y, self: c.self, pan, gain: (c.gain ?? 1) * scale, delay, carry: c.carry, speed: c.speed, clip: c.clip, ear: from, note: c.note, minor: c.minor, foot: c.foot, again }, again);
        return got && got.clip;
      },
    },
    { dice }
  );

  const framesNow = () => (game && game.app.frames ? game.app.frames.length : null);
  function owns() {
    if (!game) return false;
    const { app } = game;
    if (app.sitSnap) return false;
    return director.owns(app.state, canDirect() && !app.replay && !app.loopReplay, framesNow());
  }

  function listen() {
    const { app, view } = game;
    const ss = app.sitSnap;
    if (ss) {
      Object.assign(ear, { x: ss.ballX, y: ss.los - 2, z: 1.9, yaw: Math.PI / 2, inside: true });
      return;
    }
    if (!view || !Number.isFinite(view.x) || !Number.isFinite(view.y) || !Number.isFinite(view.yaw)) return;
    ear.x = view.x;
    ear.y = view.y;
    ear.z = view.z || 1.9;
    ear.yaw = view.yaw;
    ear.inside = view.mode === "helmet" && !app.sideline;
  }

  function tapeNow() {
    const { app, flow } = game;
    const key = app.replay || app.loopReplay;
    const t = key && (app.replay ? flow.tape : flow.loopTape);
    if (!t) return null;
    tape.t = t.t;
    tape.holding = !!t.holding;
    // (The teach tape is held without end while it is paused or dragged.)
    tape.paused = !!t.paused || key.holdUntil === Infinity;
    tape.key = key;
    tape.duration = t.duration || 0;
    return tape;
  }

  // ------------------------------------------------------------ asked for by name

  function plain(name, o = {}) {
    const ss = game && game.app.sitSnap;
    const gain = o.gainValue ?? 1;
    const at = { delay: o.delay || 0, pan: o.pan || 0, gain };
    if (name === "clash") at.gain = Math.min(1.2, gain * 2);
    if (ss) {
      if (name === "snap") {
        const got = sound("snapUnder", { ...at, gain: 1.2 });
        if (ss.kind === "kneel") sound("bodyfall", { delay: 0.36, gain: 0.45 });
        return got;
      }
      if (name === "bounce") {
        let got = null;
        for (const b of spikeBounces(ss, at, { next: next(), game })) {
          const one = sound("bounce", { ...at, ...b });
          if (!b.minor) got = one;
        }
        return got;
      }
    } else if (kicked.at >= 0) {
      const got = kickSound(name, kicked.kind, ctx.currentTime - kicked.at, { ...at }, { sound, bank, game });
      if (got !== undefined) return got;
    }
    return sound(name, at);
  }

  // Decodes what a game needs, or lets it go at the menu.
  function setActive(on) {
    if (!light || light.active === on) return;
    light.setActive(on);
    if (on && crowd.on) crowd.prepare();
  }

  // Returns the length sounded, 0 when it was left out, or null to leave it
  // to the shared engine.
  function sfx(name, o = {}) {
    if (!hasField()) return null;
    if (light && !light.active && game && game.app.game) setActive(true);
    if (!live()) return 0;
    if (name === "tick") {
      field.beat(!!o.accent);
      return 0.1;
    }
    const mine = NAMED[name];
    if (!mine || !bank.knows(mine)) return null;
    const len = (got) => (got ? got.len : 0);
    const s = game && game.app.state;
    const own = !!s && !game.app.sitSnap && director.owned === s;
    if (own && (name === "catch" || name === "hit")) return 0;
    if (mine === "whistle" || mine === "whistleLong") {
      const at = ctx.currentTime + (o.delay || 0);
      if (Math.abs(at - whistleAt) < 1 || (own && director.whistling && !game.app.sideline)) return 0;
    }
    return len(plain(mine, o));
  }

  function cheer(kind, extra = {}) {
    if (!crowd.on) return null;
    if (!live()) return false;
    const s = game && game.app.state;
    // A drive that died on downs: the director has already called the stop.
    if (kind === "incomplete" && s && director.owned === s && director.over) {
      if (director.verdict === "stop" || director.verdict === "incomplete") return false;
      if (director.verdict === "complete") kind = "stop";
    }
    return crowd.react(kind, extra);
  }

  return {
    bank,
    light,
    setActive,
    // Whether the crowd is heard, or will be once it has loaded.
    get hasCrowd() {
      return crowd.on || !crowdLost || hosted.has("crowd");
    },
    // Whether a one-off sound is playing or about to.
    get sounding() {
      return crowd.sounding || field.count > 0;
    },
    field,
    crowd,
    ambience,
    director,
    load,
    owns,
    sfx,
    cheer,
    // Kicks often follow a finished play, so they are asked for by name.
    kick(kind) {
      if (!hasField() || !playKick(kind, { sound: (name, o) => sound(name, { as: "kick", ...o }), bank, game })) return false;
      kicked = { kind, at: ctx.currentTime };
      return true;
    },
    attach(g) {
      game = g;
    },
    // For the shared engine's host.crowd.
    get ownCrowd() {
      if (!crowdLost) skipped = true;
      return !crowdLost;
    },
    get busy() {
      return bank.busy || crowd.busy;
    },
    async idle() {
      await bank.idle();
      await null;
    },
    get steps() {
      return steps;
    },
    setSituation(s) {
      crowd.setSituation(s);
    },
    setRate(r) {
      field.setRate(r);
      crowd.setRate(r);
    },
    move(name) {
      const mine = MOVES[name];
      if (!mine || !hasField()) return false;
      if (name === "slow.in") heartAt = ctx.currentTime + FIRST_BEAT;
      const busy = name === "replay.in" && (director.sounding || ctx.currentTime - whistleAt < 0.6);
      return !!field.play(mine, { gain: moveGain(name, busy) });
    },
    clap(when) {
      if (!hasField() || !live()) return 0;
      if (clap && clap.end > ctx.currentTime) field.stop(clap);
      const got = sound("clap", { delay: Math.max(0, when - ctx.currentTime) });
      clap = got && got.voice;
      return got ? got.len : 0;
    },
    dropClap() {
      if (clap && clap.at > ctx.currentTime) field.stop(clap);
      clap = null;
    },
    preview() {
      return hasField() && !!field.play("catch", { gain: 1 });
    },
    // A new down.
    down() {
      if (light) {
        setActive(true);
        light.down();
      }
      if (steps) log("steps", { n: steps });
      kicked = { kind: null, at: -9 };
      steps = 0;
      director.reset();
      field.hush(0.1, true);
      crowd.drop();
      crowd.setLift(0);
      if (crowd.on) crowd.prepare();
      if (fieldLost && tries < FIELD_TRIES) {
        tries++;
        loadField();
      }
    },
    leave() {
      director.reset();
      field.hush(0.2);
      crowd.hush();
    },
    tick(dt, { paused = false, slow = false } = {}) {
      if (!game) return;
      const { app } = game;
      listen();
      ambience.follow(app.game && app.state ? app.game : null, app.theme);
      if (light) {
        light.steps(ambience.weather.step);
        if (ctx.currentTime >= fedAt) {
          fedAt = ctx.currentTime + 0.25;
          light.feed();
        }
      }
      if (crowd.on) {
        ambience.tick(ear);
        crowd.tick(ear);
      }
      if (paused) return;
      if (slow && hasField() && ctx.currentTime >= heartAt) {
        heartAt = ctx.currentTime + BEAT;
        field.play("heartbeat");
      }
      if (app.sitSnap) return;
      const off = !!app.sideline && !app.replay;
      if (off && !aside) director.leaveReplay();
      aside = off;
      const s = app.state;
      frame.s = s;
      frame.frames = framesNow();
      frame.film = app.runFilm || null;
      frame.tape = aside ? null : tapeNow();
      frame.dt = dt;
      frame.tempo = s && s.phase === "live" && app.pocket && app.pocket.scale > 0 ? app.pocket.scale : 1;
      frame.ready = canDirect();
      if (s && s.phase !== "dead" && !frame.tape) Object.assign(before, ear);
      director.tick(frame);
    },
  };
}
