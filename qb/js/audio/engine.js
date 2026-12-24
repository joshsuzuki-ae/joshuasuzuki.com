// QB1 game audio: the coach on the helmet radio, the QB at the line, the
// crowd and the field. Clips are pre-rendered (scripts/qb-audio/) into MP3
// sprites described by qb/audio/manifest.json: four that load() waits for,
// then the voices' hotter intensity tiers, fetched afterwards in the
// background (until they decode, every line plays its normal take).
//
// Nothing here blocks the main thread during play: decoding happens off
// thread in decodeAudioData, and everything after that is scheduled on the
// Web Audio clock (crowd swells are gain automation, not timers).
//
// Call load() once the menu is up; until a sprite has decoded, the sounds in
// it are skipped (callDuration still answers, from the manifest or an
// estimate).
import { BARK_CLIPS, FIRST_HUT_IDS, HARD_COUNT_IDS, callParts, qbIds } from "./lexicon.js";
import { crowdReaction, crowdTarget, estimateCallDuration, estimateRelayDuration, HUDDLE, intensityTier, planCall, RADIO, relayId, TIER, tierClip } from "./plan.js";

const SPRITE_ORDER = ["sfx", "coach", "qb", "crowd"];
const LATE_SPRITES = ["relay", "coach-hot", "qb-hot"];
const BED_LAYERS = ["murmur", "roar", "chant"];
const LEVELS = { master: 0.9, radio: 1.0, voice: 0.95, crowd: 0.72, sfx: 0.8 };
const norm = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, "");
const BARKS = new Map(Object.entries(BARK_CLIPS).map(([text, id]) => [norm(text), id]));

export function createGameAudio({ base = new URL("../../audio/", import.meta.url).href } = {}) {
  let ctx = null;
  let manifest = null;
  let loading = null;
  let enabled = true;
  const buffers = {}; // sprite -> { buf, shift }
  const bus = {};
  const beds = {}; // layer -> gain node
  let situation = {};
  let swellTimer = 0;
  let call = null; // the radio call in progress
  let relay = null; // the QB relaying it in the huddle
  let callGen = 0;
  let relayGen = 0;
  const activeCallSources = new Set();
  const activeRelaySources = new Set();
  const activeVoiceSources = new Set();
  let rng = Math.random;

  function track(set, node, extra) {
    if (!node) return null;
    const entry = { node, extra };
    set.add(entry);
    const prev = node.onended;
    node.onended = () => {
      set.delete(entry);
      if (typeof prev === "function") prev();
    };
    return node;
  }

  function stopTracked(set, now) {
    if (!set.size) return false;
    const items = [...set];
    set.clear();
    for (const { node, extra } of items) {
      node.onended = null;
      try { node.stop(now); } catch {}
      try { node.disconnect(); } catch {}
      if (extra) try { extra.disconnect(); } catch {}
    }
    return true;
  }

  function ensureCtx() {
    if (ctx) return ctx;
    const AC = typeof window !== "undefined" && (window.AudioContext || window.webkitAudioContext);
    if (!AC) return null;
    ctx = new AC();
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -6;
    limiter.knee.value = 6;
    limiter.ratio.value = 12;
    limiter.attack.value = 0.003;
    limiter.release.value = 0.15;
    limiter.connect(ctx.destination);
    bus.master = gain(LEVELS.master, limiter);
    bus.radio = gain(LEVELS.radio, bus.master);
    bus.voice = gain(LEVELS.voice, bus.master);
    bus.sfx = gain(LEVELS.sfx, bus.master);
    // The crowd runs through the "helmet": muffled and ducked while the coach
    // is in the QB's ear.
    bus.helmet = ctx.createBiquadFilter();
    bus.helmet.type = "lowpass";
    bus.helmet.frequency.value = 18000;
    bus.helmet.connect(bus.master);
    // The crowd sits under the QB's voice the way a mic'd-up mix does: a
    // short duck while he talks (separate from the radio's helmet duck).
    bus.duck = gain(1, bus.helmet);
    bus.crowd = gain(LEVELS.crowd, bus.duck);
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", () => {
        if (!ctx || !enabled) return;
        if (document.hidden) ctx.suspend();
        else ctx.resume();
      });
    }
    return ctx;
  }

  function gain(v, to) {
    const g = ctx.createGain();
    g.gain.value = v;
    if (to) g.connect(to);
    return g;
  }

  function decode(arrayBuffer) {
    return new Promise((resolve, reject) => {
      const p = ctx.decodeAudioData(arrayBuffer, resolve, reject);
      if (p && p.then) p.then(resolve, reject);
    });
  }

  // Some MP3 decoders trim the encoder delay and some don't: find the marker
  // burst and shift every offset by the difference.
  function markerShift(buf, marker) {
    const d = buf.getChannelData(0);
    const end = Math.min(d.length, Math.floor(buf.sampleRate * 0.6));
    for (let i = 0; i < end; i++) if (Math.abs(d[i]) > 0.25) return i / buf.sampleRate - marker;
    return 0;
  }

  function load() {
    if (loading) return loading;
    if (!ensureCtx()) return (loading = Promise.resolve(false));
    loading = (async () => {
      const res = await fetch(base + "manifest.json");
      manifest = await res.json();
      // Fetch in priority order; decodes overlap the next download.
      const pending = [];
      for (const name of SPRITE_ORDER) pending.push(await fetchAndDecode(name));
      await Promise.all(pending);
      loadLate();
      return true;
    })().catch((err) => {
      console.warn("QB1 audio:", err);
      return false;
    });
    return loading;
  }

  // Not awaited: the game is playable without them.
  async function loadLate() {
    for (const name of LATE_SPRITES) if (manifest.sprites[name]) await fetchAndDecode(name);
  }

  async function fetchAndDecode(name) {
    try {
      const meta = manifest.sprites[name];
      const res = await fetch(base + meta.url);
      if (!res.ok) throw new Error(`${meta.url}: ${res.status}`);
      const ab = await res.arrayBuffer();
      return decode(ab).then((buf) => {
        buffers[name] = { buf, shift: markerShift(buf, meta.marker) };
        if (name === "crowd") startBeds();
      });
    } catch (err) {
      console.warn("QB1 audio:", err);
      return null;
    }
  }

  const clip = (id) => manifest && manifest.clips[id];
  const hasClip = (id) => !!clip(id);
  const clipDur = (id) => (clip(id) ? clip(id).d : 0);
  const ready = (id) => {
    const c = clip(id);
    return !!(c && buffers[c.sprite] && ctx);
  };
  // A tier take counts once its sprite has decoded.
  const hasTake = (id) => !!(clip(id) && buffers[clip(id).sprite]);

  // Play one clip at `when` (ctx time) into `dest`. Returns the source node.
  function play(id, { when = 0, dest = bus.sfx, gainValue = 1, rate = 1, pan = 0 } = {}) {
    if (!enabled || !ready(id)) return null;
    const c = clip(id);
    const { buf, shift } = buffers[c.sprite];
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = rate;
    let out = src;
    if (gainValue !== 1) out = out.connect(gain(gainValue));
    if (pan && ctx.createStereoPanner) {
      const p = ctx.createStereoPanner();
      p.pan.value = pan;
      out = out.connect(p);
    }
    out.connect(dest);
    const t = Math.max(when, ctx.currentTime);
    src.start(t, c.s + shift, c.d);
    return src;
  }

  // ---------- crowd ----------

  function startBeds() {
    if (beds.murmur || !buffers.crowd) return;
    const { buf, shift } = buffers.crowd;
    for (const layer of BED_LAYERS) {
      const c = clip(`bed.${layer}`);
      const g = gain(0, bus.crowd);
      beds[layer] = g;
      // Two copies, offset in time and panned apart: a wide bowl from mono.
      for (const [pan, frac] of [[-0.65, 0], [0.65, 0.5]]) {
        const src = ctx.createBufferSource();
        src.buffer = buf;
        src.loop = true;
        src.loopStart = c.s + shift;
        src.loopEnd = c.s + shift + c.d;
        let out = src;
        if (ctx.createStereoPanner) {
          const p = ctx.createStereoPanner();
          p.pan.value = pan;
          out = src.connect(p);
        }
        out.connect(g);
        src.start(ctx.currentTime, c.s + shift + c.d * frac);
      }
    }
    applyCrowd(2);
  }

  function rampLayer(layer, v, seconds) {
    const g = beds[layer];
    if (!g) return;
    const now = ctx.currentTime;
    g.gain.cancelScheduledValues(now);
    g.gain.setValueAtTime(g.gain.value, now);
    g.gain.setTargetAtTime(v, now, Math.max(0.02, seconds / 3));
  }

  function applyCrowd(seconds = 1.2, override) {
    if (!ctx || !beds.murmur) return;
    const t = override || crowdTarget(situation);
    rampLayer("murmur", t.murmur, seconds);
    rampLayer("roar", t.roar, seconds);
    rampLayer("chant", t.chant, seconds);
  }

  function setSituation(s) {
    situation = { ...situation, ...s };
    applyCrowd(situation.phase === "line" ? 0.8 : 1.5);
  }

  function react(kind, extra = {}) {
    if (!ctx) return;
    const s = { ...situation, ...extra };
    const r = crowdReaction(kind, s);
    const now = ctx.currentTime;
    for (const shot of r.shots) play(shot.clip, { when: now + shot.delay, dest: bus.crowd, gainValue: shot.gain });
    if (r.swell) {
      const base = crowdTarget({ ...s, phase: "dead" });
      applyCrowd(0.25, { murmur: base.murmur, roar: Math.max(base.roar, r.swell), chant: 0 });
      clearTimeout(swellTimer);
      // Timer only schedules the settle-back ramp; no audio work runs in it.
      swellTimer = setTimeout(() => applyCrowd(3), 1800 + r.swell * 1500);
    }
  }

  // ---------- coach on the radio ----------

  function radioDuck(on, at) {
    if (!ctx) return;
    const f = bus.helmet.frequency;
    const g = bus.crowd.gain;
    f.cancelScheduledValues(at);
    g.cancelScheduledValues(at);
    f.setTargetAtTime(on ? 900 : 18000, at, on ? 0.05 : 0.15);
    g.setTargetAtTime(on ? LEVELS.crowd * 0.45 : LEVELS.crowd, at, on ? 0.05 : 0.2);
  }

  // The pause jitter is a hash of the call, so callDuration() and playCall()
  // always agree for the same call and situation.
  function jitterFor(c, opts) {
    const key = `${callParts(c).join("|")}|${opts.down || ""}|${opts.togo || ""}`;
    let h = 2166136261;
    for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 16777619);
    return () => {
      h = Math.imul(h ^ (h >>> 15), 2246822507) >>> 0;
      return h / 4294967296;
    };
  }

  // The situation (setSituation) plus the call's own opts pick the tier
  // unless opts.tier is given.
  const withTier = (opts) => ({ ...opts, tier: opts.tier ?? intensityTier({ ...situation, ...opts }) });

  function callDuration(c, opts = {}) {
    if (!manifest) return estimateCallDuration(c, opts);
    return planCall(c, { has: hasClip, hasTake, dur: clipDur }, withTier(opts), jitterFor(c, opts)).duration;
  }

  // Reads the call over the helmet radio. Returns { duration, missing, ended,
  // cut(), stop() } right away; `ended` resolves "done", "cut" or "stopped".
  //   opts: { down, togo, goal, cutoffAfter, tier } (cutoffAfter: seconds into
  //   the call when the radio cuts out, e.g. when the play clock hits 15)
  function playCall(c, opts = {}) {
    stopCall("stopped");
    stopVoice();
    const gen = ++callGen;
    if (!manifest) {
      const duration = estimateCallDuration(c, opts);
      return { duration, missing: [], played: false, ended: Promise.resolve("skipped"), cut() {}, stop() {} };
    }
    const plan = planCall(c, { has: hasClip, hasTake, dur: clipDur }, withTier(opts), jitterFor(c, opts));
    const playing = enabled && ctx && buffers.coach && buffers.sfx;
    let resolve;
    const ended = new Promise((r) => (resolve = r));
    const handle = {
      duration: plan.duration,
      missing: plan.missing,
      played: !!playing,
      ended,
      cut: () => (gen === callGen ? cutRadio() : false),
      stop: () => (gen === callGen ? stopCall("stopped") : false),
    };
    if (!playing) {
      resolve("skipped");
      return handle;
    }
    const t0 = ctx.currentTime + 0.03;
    const sources = [];
    radioDuck(true, t0);
    sources.push(track(activeCallSources, play("radio.open", { when: t0, dest: bus.radio })));
    const st = staticLoop(t0 + 0.05);
    if (st) track(activeCallSources, st.src, st.g);
    for (const seg of plan.segments) sources.push(track(activeCallSources, play(seg.id, { when: t0 + seg.at, dest: bus.radio })));
    sources.push(track(activeCallSources, play("radio.close", { when: t0 + plan.closeAt, dest: bus.radio })));
    if (st) st.src.stop(t0 + plan.closeAt + 0.04);
    radioDuck(false, t0 + plan.duration);
    call = { sources, st, t0, resolve, timer: null, cutTimer: null };
    call.timer = setTimeout(() => finishCall("done"), plan.duration * 1000 + 30);
    if (opts.cutoffAfter != null && opts.cutoffAfter < plan.duration) {
      call.cutTimer = setTimeout(() => cutRadio(), Math.max(0, opts.cutoffAfter) * 1000);
    }
    return handle;
  }

  function staticLoop(when) {
    const c = clip("radio.static");
    if (!c || !buffers.sfx) return null;
    const { buf, shift } = buffers.sfx;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    src.loopStart = c.s + shift;
    src.loopEnd = c.s + shift + c.d;
    // The NFL's radio is digital: a trace of hiss, not analog crackle.
    const g = gain(0.18);
    src.connect(g).connect(bus.radio);
    src.start(when, c.s + shift + Math.random() * c.d);
    return { src, g };
  }

  function finishCall(how) {
    if (!call) return;
    clearTimeout(call.timer);
    clearTimeout(call.cutTimer);
    const r = call.resolve;
    call = null;
    r(how);
  }

  function stopCall(how = "stopped") {
    const had = !!call || activeCallSources.size > 0;
    if (!had) return false;
    const now = ctx ? ctx.currentTime : 0;
    stopTracked(activeCallSources, now);
    if (call) {
      for (const s of call.sources) if (s) try { s.stop(now); s.disconnect(); } catch {}
      if (call.st) try { call.st.src.stop(now); call.st.src.disconnect(); call.st.g.disconnect(); } catch {}
    }
    radioDuck(false, now);
    finishCall(how);
    return true;
  }

  // The 15-second cutoff: the coach drops out mid-word with a squelch.
  function cutRadio() {
    if (!call || !ctx) return false;
    const now = ctx.currentTime;
    for (const s of call.sources) if (s) try { s.stop(now + 0.005); } catch {}
    if (call.st) try { call.st.src.stop(now + 0.32); } catch {}
    track(activeCallSources, play("radio.cut", { when: now, dest: bus.radio }));
    radioDuck(false, now + 0.3);
    finishCall("cut");
    return true;
  }

  // ---------- QB in the huddle ----------

  // The QB relays the coach's call to the huddle in his own voice: close and
  // dry on the voice bus, with the crowd still around him (no radio duck).
  // Same vocabulary as the coach, as "r.*" clips in the relay sprite, which
  // loads after the first load. The huddle leans in while he talks: his voice
  // up and the crowd down a little (no helmet muffle), so he stays clear over
  // a road crowd at 0.8 noise.
  const RELAY_GAIN = 1.4;
  const RELAY_CROWD_DIP = 0.7;
  const relayLookup = { has: hasClip, hasTake, dur: clipDur, clipId: relayId };
  const relayRendered = () => !!(manifest && manifest.sprites.relay);
  // He doesn't repeat down and distance; the situation only picks the tier.
  const relayOpts = (opts) => ({ tier: withTier(opts).tier });
  // The count and "Ready, break!" are qb.breakHuddle's clip, not the relay's.
  const callWordsOnly = (c) => (Array.isArray(c) ? c.filter((t) => t.kind !== "count" && t.kind !== "break") : c);

  function relayDuration(c, opts = {}) {
    if (!relayRendered()) return estimateRelayDuration(callWordsOnly(c));
    return planCall(callWordsOnly(c), relayLookup, relayOpts(opts), jitterFor(callWordsOnly(c), {}), HUDDLE).duration;
  }

  // Returns { duration, missing, played, ended, cut(), stop() } right away; `ended`
  // resolves "done", "cut", "stopped" or "skipped" (relay sprite not decoded
  // yet: nothing plays, and duration is still the plan's).
  function playRelay(c, opts = {}) {
    stopRelay("stopped");
    stopVoice();
    const gen = ++relayGen;
    const duration = relayDuration(c, opts);
    if (!relayRendered() || !enabled || !ctx || !buffers.relay) {
      return { duration, missing: [], played: false, ended: Promise.resolve("skipped"), cut() {}, stop() {} };
    }
    const words = callWordsOnly(c);
    const plan = planCall(words, relayLookup, relayOpts(opts), jitterFor(words, {}), HUDDLE);
    let resolve;
    const ended = new Promise((r) => (resolve = r));
    const t0 = ctx.currentTime + 0.03;
    const sources = plan.segments.map((seg) => track(activeRelaySources, play(seg.id, { when: t0 + seg.at, dest: bus.voice, gainValue: RELAY_GAIN })));
    huddleDip(true, ctx.currentTime);
    relay = { sources, resolve, timer: setTimeout(() => finishRelay("done"), plan.duration * 1000 + 30) };
    return {
      duration: plan.duration,
      missing: plan.missing,
      played: true,
      ended,
      cut: () => (gen === relayGen ? cutRelay() : false),
      stop: () => (gen === relayGen ? stopRelay("stopped") : false),
    };
  }

  function huddleDip(on, at) {
    const g = bus.crowd.gain;
    g.cancelScheduledValues(at);
    g.setTargetAtTime(on ? LEVELS.crowd * RELAY_CROWD_DIP : LEVELS.crowd, at, on ? 0.08 : 0.25);
  }

  function finishRelay(how) {
    if (!relay) return;
    clearTimeout(relay.timer);
    // A replay's radio duck takes over from here; otherwise the crowd comes back.
    if (!call) huddleDip(false, ctx.currentTime);
    const r = relay.resolve;
    relay = null;
    r(how);
  }

  function stopRelay(how = "stopped") {
    const had = !!relay || activeRelaySources.size > 0;
    if (!had) return false;
    const now = ctx ? ctx.currentTime : 0;
    stopTracked(activeRelaySources, now);
    if (relay) {
      for (const s of relay.sources) if (s) try { s.stop(now); s.disconnect(); } catch {}
      finishRelay(how);
    } else if (ctx && !call) {
      huddleDip(false, now);
    }
    return true;
  }

  // Break the huddle early (a hurry, a timeout): he stops mid-word.
  function cutRelay() {
    if (!relay && !activeRelaySources.size) return false;
    stopRelay("cut");
    return true;
  }

  // ---------- QB at the line ----------

  // QB lines take the situation's tier (down, redZone, twoMinute, hurryUp,
  // lastSecond, playClock from setSituation); `min` raises it (the hard count).
  function duckCrowd(at, seconds, db) {
    const g = bus.duck.gain;
    g.cancelScheduledValues(at);
    g.setTargetAtTime(10 ** (-db / 20), at, 0.03);
    g.setTargetAtTime(1, at + seconds, 0.15);
  }

  function stopVoice() {
    const now = ctx ? ctx.currentTime : 0;
    const had = stopTracked(activeVoiceSources, now);
    if (had && ctx && bus.duck) {
      const g = bus.duck.gain;
      g.cancelScheduledValues(now);
      g.setTargetAtTime(1, now, 0.15);
    }
    return had;
  }

  function stopPlayCall() {
    const a = stopCall("stopped");
    const b = stopRelay("stopped");
    const c = stopVoice();
    return a || b || c;
  }

  function say(base, when, min = TIER.normal) {
    const id = tierClip(base, Math.max(min, intensityTier(situation)), hasTake);
    if (!ready(id)) return 0;
    const at = when ?? ctx.currentTime;
    if (when === undefined) stopVoice();
    track(activeVoiceSources, play(id, { when: at, dest: bus.voice }));
    duckCrowd(at, clipDur(id), 3);
    return clipDur(id);
  }

  function sayChain(ids) {
    if (!ctx) return 0;
    stopVoice();
    let t = ctx.currentTime;
    let total = 0;
    for (const id of ids) {
      const d = say(id, t);
      t += d + 0.06;
      total += d + 0.06;
    }
    return total;
  }

  const pick = (list) => list[Math.floor(rng() * list.length)];

  const qb = {
    mike: (num) => say(hasClip(qbIds.mike(num)) ? qbIds.mike(num) : qbIds.mike(54)),
    slide: (dir) => say(qbIds.slide(dir)),
    maxProtect: (on) => say(qbIds.maxProtect(on)),
    // The hook qb/js/app/sound-wiring.js registers: relays the call words of
    // relayTokens (count and break left to breakHuddle). duration is 0 when
    // nothing plays (relay sprite not decoded yet), so the captions keep their
    // own pace.
    relayCall: (tokens, opts = {}) => {
      const r = playRelay(tokens, opts);
      return { duration: r.played ? r.duration : 0, stop: () => r.stop() };
    },
    // Audibles in the playbook's code (qb/js/sim/audible-codes.js): the kill
    // word twice ("Can, can!") and a code twice ("Denver! Denver!"). Each
    // returns the clip's length, 0 when there's no clip (show the caption).
    killWord: (word) => {
      stopPlayCall();
      return say(qbIds.killWord(word));
    },
    code: (word) => {
      stopPlayCall();
      return say(qbIds.code(word));
    },
    hardCount: (text) => {
      stopPlayCall();
      return say((text && BARKS.get(norm(text))) || pick(HARD_COUNT_IDS), undefined, TIER.max);
    },
    // Each hut. The first one on the count gets the full cadence.
    hut: ({ first = false } = {}) => {
      stopPlayCall();
      return say(first ? pick(FIRST_HUT_IDS) : pick(["q.hut", "q.hut.2", "q.hut.3"]));
    },
    set: () => say("q.set"),
    breakHuddle: (count) => {
      stopRelay("stopped");
      const d = say(qbIds.breakHuddle(count));
      if (d) track(activeVoiceSources, play("sfx.teamclap", { when: ctx.currentTime + d - 0.05 }));
      return d;
    },
    spike: () => {
      stopPlayCall();
      return say("q.spike");
    },
    // Any engine bark string; returns 0 when it isn't something he says.
    bark: (text) => {
      const id = BARKS.get(norm(text));
      if (id) return say(id, undefined, HARD_COUNT_IDS.includes(id) ? TIER.max : TIER.normal);
      const m = /(\d+)\s*(?:is|'s) the mike/i.exec(String(text));
      return m ? qb.mike(+m[1]) : 0;
    },
  };

  // ---------- field ----------

  const SFX = {
    whistle: "sfx.whistle",
    whistleShort: "sfx.whistle.short",
    snap: "sfx.snap",
    throw: "sfx.throw",
    catch: "sfx.catch",
    hit: () => pick(["sfx.pads.1", "sfx.pads.2", "sfx.pads.3"]),
    sack: "sfx.sack",
    lineClash: "sfx.lineclash",
    bounce: "sfx.bounce",
    teamClap: "sfx.teamclap",
  };

  function sfx(name, { gainValue = 1, delay = 0 } = {}) {
    if (name === "tick") return tick();
    const id = typeof SFX[name] === "function" ? SFX[name]() : SFX[name];
    if (!id || !ctx) return 0;
    play(id, { when: ctx.currentTime + delay, gainValue, rate: name === "hit" ? 0.92 + rng() * 0.16 : 1 });
    return clipDur(id);
  }

  // The rhythm-bar beat: a UI cue, synthesized.
  function tick() {
    if (!enabled || !ctx) return 0;
    const o = ctx.createOscillator();
    o.type = "square";
    o.frequency.value = 900;
    const g = gain(0.0001, bus.sfx);
    const t = ctx.currentTime;
    g.gain.exponentialRampToValueAtTime(0.05, t + 0.005);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.05);
    o.connect(g);
    o.start(t);
    o.stop(t + 0.07);
    return 0.05;
  }

  return {
    load,
    get loaded() {
      return SPRITE_ORDER.filter((n) => buffers[n]);
    },
    get enabled() {
      return enabled;
    },
    unlock() {
      if (!enabled || !ensureCtx() || ctx.state === "running") return;
      ctx.resume();
      // Older iOS only unlocks after a sound starts inside the gesture.
      const b = ctx.createBuffer(1, 1, 22050);
      const s = ctx.createBufferSource();
      s.buffer = b;
      s.connect(ctx.destination);
      s.start(0);
    },
    setEnabled(on) {
      enabled = !!on;
      if (!ctx) return;
      if (!enabled) {
        stopPlayCall();
        ctx.suspend();
      } else ctx.resume();
    },
    setVolume(levels) {
      for (const [k, v] of Object.entries(levels)) {
        if (!(k in LEVELS)) continue;
        LEVELS[k] = v;
        if (bus[k]) bus[k].gain.value = v;
      }
    },
    // Coach
    callDuration,
    playCall,
    stopCall,
    cutRadio,
    // QB relaying the call in the huddle
    relayDuration,
    playRelay,
    stopRelay,
    cutRelay,
    stopVoice,
    stopPlayCall,
    get relaying() {
      return !!relay;
    },
    get calling() {
      return !!call;
    },
    RADIO,
    // The delivery tier the current situation gets (0 normal, 1 hot, 2 max).
    get tier() {
      return intensityTier(situation);
    },
    // QB
    qb,
    // Crowd
    setSituation,
    react,
    // Field
    sfx,
    // For tests and the demo page.
    _seed(fn) {
      rng = fn;
    },
    get context() {
      return ctx;
    },
    get bus() {
      return bus;
    },
    hasClip,
    clipDuration: clipDur,
  };
}
