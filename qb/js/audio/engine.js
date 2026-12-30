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
import { BARK_CLIPS, HARD_COUNT_IDS, callParts, qbIds } from "./lexicon.js";
import { crowdReaction, crowdTarget, estimateCallDuration, estimateRelayDuration, HUDDLE, intensityTier, planCall, RADIO, relayId, TIER, tierClip } from "./plan.js";

const SPRITE_ORDER = ["sfx", "coach", "qb", "crowd"];
const LATE_SPRITES = ["relay", "coach-hot", "qb-hot"];
const BED_LAYERS = ["murmur", "roar", "chant"];
const LEVELS = { master: 0.9, radio: 1.0, voice: 0.95, crowd: 0.72, sfx: 0.8 };
// How long a call asked for while its clips are still downloading waits for them.
const PENDING_CALL_MS = 2500;
// How long a line waits for clips decoded one at a time.
const DECODE_CALL_MS = 1500;
const DECODE_LINE_MS = 500;
const HUT_IDS = ["q.hut", "q.hut.2", "q.hut.3"];
// Seconds of each cadence clip before its "hut" (or "set"): the lead-in alone,
// cut in the gap between the words. (q.cadence.blue80 runs together, so it has none.)
const CADENCE_LEAD = { "q.cadence.green19": 0.78, "q.cadence.green19@1": 0.94, "q.cadence.green19@2": 0.82, "q.cadence.blue80@1": 0.66, "q.cadence.blue80@2": 0.62 };
// Per-sound trims, so the whistle sits with the rest and the ball reads over the crowd.
const SFX_TRIM = { whistle: 0.4, whistleShort: 0.45, snap: 1.6, catch: 1.9, bounce: 1.3, throw: 1.25 };
// The ball sounds are mostly low end: a short noise transient (Hz, level) carries them on small speakers.
const SFX_SNAPPY = { snap: [2200, 0.35], catch: [1600, 0.5], bounce: [1300, 0.3] };
const IMPACTS = new Set(["snap", "catch", "hit", "sack"]);
const norm = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, "");
const BARKS = new Map(Object.entries(BARK_CLIPS).map(([text, id]) => [norm(text), id]));

// The sample rate in an MP3's first frame header, or 0.
export function mp3Rate(arrayBuffer) {
  if (!(arrayBuffer instanceof ArrayBuffer)) return 0;
  const b = new Uint8Array(arrayBuffer, 0, Math.min(arrayBuffer.byteLength, 65536));
  let i = 0;
  if (b[0] === 0x49 && b[1] === 0x44 && b[2] === 0x33) i = 10 + ((b[6] << 21) | (b[7] << 14) | (b[8] << 7) | b[9]);
  for (; i + 3 < b.length; i++) {
    if (b[i] !== 0xff || (b[i + 1] & 0xe0) !== 0xe0) continue;
    const version = (b[i + 1] >> 3) & 3;
    const rate = [44100, 48000, 32000][(b[i + 2] >> 2) & 3];
    if (version === 1 || !rate) continue;
    return rate / (version === 3 ? 1 : version === 2 ? 2 : 4);
  }
  return 0;
}

// `host` (optional; First Person's mixer, fp/js/audio/mixer.js) takes over the
// output and the pause. Without it everything below runs as it always has.
//   host.context()        an AudioContext to use in place of a new one
//   host.wire(ctx, api)   -> { radio, voice, sfx, crowd }: where each bus goes
//   host.hold(on, hidden) the game paused or resumed; the context keeps running
//   host.enable(on)       sound switched; the host handles suspending
//   host.sprite(name)     a sprite decoded
//   host.crowd            true: the host plays the crowd itself
//   host.clap(when)       the huddle's clap; returns its length or 0
//   host.pendingMs        how long a first call waits for its clips
//                         (playCall's opts.from joins a call that far in, and
//                         opts.slack bounds how far decoding may delay it)
//   host.voices           decodes voice clips one at a time (fp/js/audio/voice-cache.js)
//                         and feeds a call its words as they arrive
//   host.light            true: the host never calls setFocus, finished
//                         lines are let go, and glides end once they arrive
export function createGameAudio({ base = new URL("../../audio/", import.meta.url).href, host = null } = {}) {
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
  let paused = false;
  let hidden = false;
  let focus = 0;
  let pendingCall = null; // a call asked for before its clips decoded
  const settled = new Set(); // sprites whose download finished, either way
  let loadFailed = false;
  let noiseBuf = null;
  let voiceEnds = 0; // ctx time the QB's current line (and the clap after it) ends

  // Timers that stand still while the game is paused or the tab is hidden,
  // as the suspended audio clock does.
  const timers = new Set();
  const held = () => paused || hidden;
  function arm(t) {
    t.from = Date.now();
    t.id = setTimeout(() => {
      timers.delete(t);
      t.fn();
    }, t.left);
  }
  function later(fn, ms) {
    const t = { fn, left: ms, id: null, from: 0 };
    timers.add(t);
    if (!held()) arm(t);
    return t;
  }
  function cancel(t) {
    if (!t || !timers.delete(t)) return;
    clearTimeout(t.id);
  }
  function hold(change) {
    const was = held();
    change();
    if (was === held()) {
      // (Hiding the tab over a paused game still reaches the host.)
      if (host && ctx && was) host.hold(true, hidden);
      return;
    }
    for (const t of timers) {
      if (held()) {
        clearTimeout(t.id);
        t.left = Math.max(0, t.left - (Date.now() - t.from));
      } else arm(t);
    }
    if (host && ctx) {
      if (held()) freezeVoices();
      else thawVoices();
      host.hold(held(), hidden);
      return;
    }
    if (!ctx || !enabled) return;
    const r = held() ? ctx.suspend() : ctx.resume();
    if (r && r.catch) r.catch(() => {});
  }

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

  // ---------- hosted voices: faded stops, and a pause they survive ----------
  // Each tracked set plays through a gain of its own and remembers what it
  // scheduled, so a pause can fade it out and pick it up where it stopped.
  const groups = new Map();
  let frozenAt = null;
  const voiceNow = () => (frozenAt !== null ? frozenAt : ctx.currentTime);
  function groupOf(set) {
    let g = groups.get(set);
    if (!g) groups.set(set, (g = { outs: new Map(), items: [] }));
    return g;
  }
  function groupOut(set, dest) {
    const g = groupOf(set);
    let out = g.outs.get(dest);
    if (!out) {
      out = gain(1, dest);
      g.outs.set(dest, out);
    }
    return out;
  }
  function fadeGroup(g, seconds) {
    const now = ctx.currentTime;
    for (const out of g.outs.values()) {
      out.gain.cancelScheduledValues(now);
      out.gain.setValueAtTime(out.gain.value, now);
      out.gain.linearRampToValueAtTime(0, now + seconds);
    }
    g.outs.clear();
  }
  function dropSources(set, at) {
    for (const { node } of set) {
      node.onended = null;
      try { node.stop(at); } catch {}
    }
    set.clear();
  }
  function sayIn(set, id, opts, got = null) {
    if (!host) return track(set, play(id, opts));
    const at = Math.max(opts.when || 0, voiceNow());
    const item = { id, at, opts, rate: opts.rate || 1, len: opts.length || clipDur(id) };
    if (!enabled || !ready(id)) return null;
    if (lazy(id)) {
      // Held here, so a pause can't outlast the cache.
      const c = (got && got.get(id)) || voices.get(id);
      if (!c) return null;
      item.opts = { ...opts, cut: c };
    }
    const items = groupOf(set).items;
    if (host.light && items.length && frozenAt === null) {
      const g = groupOf(set);
      g.items = items.filter((it) => it.at + it.len / it.rate > ctx.currentTime);
      g.items.push(item);
    } else items.push(item);
    return frozenAt !== null ? { hosted: true } : startItem(set, item, at, 0);
  }
  function startItem(set, item, when, skip) {
    const dest = groupOut(set, item.opts.dest || bus.sfx);
    return track(set, play(item.id, { ...item.opts, when, dest, skip }));
  }
  function startStatic(set, when, until) {
    const st = staticLoop(when, groupOut(set, bus.radio));
    if (!st) return null;
    st.src.stop(until);
    track(set, st.src, st.g);
    return st;
  }
  function freezeVoices() {
    if (frozenAt !== null) return;
    frozenAt = ctx.currentTime;
    for (const [set, g] of groups) {
      fadeGroup(g, 0.08);
      dropSources(set, frozenAt + 0.1);
    }
    if (call) call.st = null;
  }
  function thawVoices() {
    if (frozenAt === null) return;
    const from = frozenAt;
    const now = ctx.currentTime + 0.02;
    const shift = now - from;
    frozenAt = null;
    for (const [set, g] of groups) {
      g.items = g.items.filter((it) => it.at + it.len / it.rate > from + 0.02);
      for (const it of g.items) {
        const to = it.loop ? bus.radio : it.opts.dest || bus.sfx;
        if (!g.outs.has(to)) {
          const dest = groupOut(set, to);
          dest.gain.setValueAtTime(0, now);
          dest.gain.linearRampToValueAtTime(1, now + 0.06);
        }
        const skip = Math.max(0, from - it.at);
        const when = now + Math.max(0, it.at - from);
        it.at += shift;
        if (it.loop) {
          const st = startStatic(set, when, it.at + it.len);
          if (call) call.st = st;
        } else startItem(set, it, when, skip * it.rate);
      }
    }
    if (voiceEnds) voiceEnds += shift;
    if (call) {
      call.t0 += shift;
      radioDuck(true, now);
      radioDuck(false, Math.max(now, call.end + shift), true);
      call.end += shift;
    } else if (relay) huddleDip(true, now);
    else if (voiceEnds > now) duckCrowd(now, voiceEnds - now, voiceDip());
  }

  function stopTracked(set, now) {
    if (host) {
      const g = groups.get(set);
      const had = !!g && g.items.some((it) => it.at + it.len / it.rate > voiceNow());
      if (g) {
        fadeGroup(g, 0.04);
        dropSources(set, now + 0.06);
        groups.delete(set);
      }
      return had;
    }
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
    if (host) {
      ctx = host.context();
      if (!ctx) return null;
      const to = host.wire(ctx, hosted);
      bus.master = gain(1);
      bus.radio = gain(LEVELS.radio, to.radio);
      bus.voice = gain(LEVELS.voice, to.voice);
      bus.sfx = gain(LEVELS.sfx, to.sfx);
      crowdChain(to.crowd);
      if (typeof document !== "undefined") {
        document.addEventListener("visibilitychange", () => hold(() => (hidden = !!document.hidden)));
      }
      if (held()) {
        freezeVoices();
        host.hold(true, hidden);
      }
      return ctx;
    }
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
    crowdChain(bus.master);
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", () => hold(() => (hidden = !!document.hidden)));
    }
    if (paused && ctx.suspend) ctx.suspend();
    return ctx;
  }

  function crowdChain(to) {
    // The crowd runs through the "helmet": muffled and ducked while the coach
    // is in the QB's ear.
    bus.helmet = ctx.createBiquadFilter();
    bus.helmet.type = "lowpass";
    bus.helmet.frequency.value = 18000;
    bus.helmet.connect(to);
    // The crowd sits under the QB's voice the way a mic'd-up mix does: a
    // short duck while he talks (separate from the radio's helmet duck).
    // Slow-motion focus (setFocus), a brief dip under impacts, and a cut in
    // the speech band while the QB talks: each on its own node.
    if (host && host.light) bus.impact = gain(1, bus.helmet);
    else {
      bus.focusCut = filter("lowpass", 18000, bus.helmet);
      bus.focus = gain(1, bus.focusCut);
      bus.impact = gain(1, bus.focus);
    }
    bus.speech = filter("peaking", 2000, bus.impact);
    if (bus.speech.Q) bus.speech.Q.value = 0.9;
    if (bus.speech.gain) bus.speech.gain.value = 0;
    bus.duck = gain(1, bus.speech);
    bus.crowd = gain(LEVELS.crowd, bus.duck);
    if (focus) applyFocus();
  }

  function filter(type, hz, to) {
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = hz;
    if (to) f.connect(to);
    return f;
  }

  function setPaused(on) {
    hold(() => (paused = !!on));
  }

  // 0 is the normal mix; 1 dips the crowd 6 dB behind a 1.2 kHz low-pass.
  function setFocus(amount) {
    const v = Math.max(0, Math.min(1, Number(amount) || 0));
    if (v === focus) return;
    focus = v;
    if (ctx) applyFocus();
  }
  function applyFocus() {
    if (!bus.focus) return;
    const now = ctx.currentTime;
    const g = bus.focus.gain;
    const f = bus.focusCut.frequency;
    g.cancelScheduledValues(now);
    f.cancelScheduledValues(now);
    g.setTargetAtTime(10 ** ((-6 * focus) / 20), now, 0.08);
    f.setTargetAtTime(18000 * (1200 / 18000) ** focus, now, 0.08);
  }

  function gain(v, to) {
    const g = ctx.createGain();
    g.gain.value = v;
    if (to) g.connect(to);
    return g;
  }

  // Sprites are kept at the rate they were recorded at: decoded at the
  // device's rate they take nearly three times the memory for the same sound.
  const decoders = {};
  function decoderFor(arrayBuffer) {
    const Off = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    const rate = Off && mp3Rate(arrayBuffer);
    if (!rate || !(rate < ctx.sampleRate)) return ctx;
    try {
      return (decoders[rate] ||= new Off(1, 1, rate));
    } catch {
      return ctx;
    }
  }
  function decode(arrayBuffer) {
    const by = decoderFor(arrayBuffer);
    return new Promise((resolve, reject) => {
      const p = by.decodeAudioData(arrayBuffer, resolve, reject);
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
      // (The coach comes down beside the field sounds: the first call needs both.)
      const pending = await Promise.all(SPRITE_ORDER.slice(0, 2).map(fetchAndDecode));
      for (const name of SPRITE_ORDER.slice(2)) if (!(host && name === "crowd" && (host.crowd || asked.has(name)))) pending.push(await fetchAndDecode(name));
      await Promise.all(pending);
      loadLate();
      return true;
    })().catch((err) => {
      console.warn("QB1 audio:", err);
      loadFailed = true;
      settlePending();
      return false;
    });
    return loading;
  }

  // Not awaited: the game is playable without them.
  async function loadLate() {
    for (const name of LATE_SPRITES) if (manifest.sprites[name]) await fetchAndDecode(name);
  }

  function settle(name) {
    settled.add(name);
    settlePending();
  }

  const asked = new Set(); // sprites fetched or on their way
  async function fetchAndDecode(name) {
    asked.add(name);
    try {
      const meta = manifest.sprites[name];
      const res = await fetch(base + meta.url);
      if (!res.ok) throw new Error(`${meta.url}: ${res.status}`);
      const ab = await res.arrayBuffer();
      if (voices && (await voices.open(name, ab, meta, hosted))) {
        buffers[name] = { lazy: true };
        if (host.sprite) host.sprite(name);
        settle(name);
        return null;
      }
      return decode(ab).then(
        (buf) => {
          buffers[name] = { buf, shift: markerShift(buf, meta.marker) };
          if (name === "crowd" && !(host && host.crowd)) startBeds();
          if (host && host.sprite) host.sprite(name);
          settle(name);
        },
        (err) => {
          settle(name);
          throw err;
        }
      );
    } catch (err) {
      console.warn("QB1 audio:", err);
      settle(name);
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

  // Clips a host decodes one at a time.
  const voices = (host && host.voices) || null;
  const lazy = (id) => !!voices && hasTake(id) && !!buffers[clip(id).sprite].lazy;
  const undecoded = (ids) => (voices ? ids.filter((id) => lazy(id) && !voices.get(id)) : []);
  // Runs `go(clips)` once `ids` are decoded, or after `ms` with what there is.
  function whenDecoded(ids, ms, go) {
    let done = false;
    const finish = (got) => {
      if (done) return;
      done = true;
      cancel(timer);
      go(got);
    };
    const timer = later(() => finish(null), ms);
    voices.want(ids).then(finish);
    return () => {
      done = true;
      cancel(timer);
    };
  }

  // Play one clip at `when` (ctx time) into `dest`. Returns the source node.
  function play(id, { when = 0, dest = bus.sfx, gainValue = 1, rate = 1, pan = 0, length = 0, cutoff = 0, skip = 0, cut = null } = {}) {
    if (!enabled || !ready(id)) return null;
    const c = clip(id);
    if (!cut && voices && buffers[c.sprite].lazy && !(cut = voices.get(id))) return null;
    const buf = cut ? cut.buf : buffers[c.sprite].buf;
    const from = cut ? cut.s : c.s + buffers[c.sprite].shift;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = rate;
    let out = src;
    const t = Math.max(when, ctx.currentTime);
    if (skip) {
      const left = Math.max(0.01, (length || c.d) - skip);
      const g = gain(gainValue);
      g.gain.setValueAtTime(gainValue, t + Math.max(0, left - 0.04));
      g.gain.linearRampToValueAtTime(0, t + left);
      out.connect(g).connect(dest);
      src.start(t, from + skip, left);
      return src;
    }
    if (length) {
      // Part of a clip, faded out where it is cut.
      const g = gain(gainValue);
      g.gain.setValueAtTime(gainValue, t + Math.max(0, length - 0.04));
      g.gain.setTargetAtTime(0, t + Math.max(0, length - 0.04), 0.012);
      out = out.connect(g);
    } else if (gainValue !== 1) out = out.connect(gain(gainValue));
    if (cutoff) out = out.connect(filter("lowpass", cutoff));
    if (pan && ctx.createStereoPanner) {
      const p = ctx.createStereoPanner();
      p.pan.value = pan;
      out = out.connect(p);
    }
    out.connect(dest);
    src.start(t, from, length || c.d);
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
    // The whistle's change of phase comes with the reaction: the swell holds,
    // and the crowd settles to the new situation when it ends.
    if (swellTimer) {
      if (situation.phase === "dead" || situation.phase === "live") return;
      cancel(swellTimer);
      swellTimer = null;
    }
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
      cancel(swellTimer);
      // Timer only schedules the settle-back ramp; no audio work runs in it.
      swellTimer = later(() => {
        swellTimer = null;
        applyCrowd(3);
      }, 1800 + r.swell * 1500);
    }
  }

  // ---------- coach on the radio ----------

  // An open-ended glide keeps costing the audio thread long after it arrives.
  const endGlide = (param, v, at, tau) => {
    if (host && host.light) param.setValueAtTime(v, at + tau * 12);
  };
  function radioDuck(on, at, keep) {
    if (!ctx) return;
    const f = bus.helmet.frequency;
    const g = bus.crowd.gain;
    if (!keep) {
      f.cancelScheduledValues(at);
      g.cancelScheduledValues(at);
    }
    f.setTargetAtTime(on ? 900 : 18000, at, on ? 0.05 : 0.15);
    g.setTargetAtTime(on ? LEVELS.crowd * 0.45 : LEVELS.crowd, at, on ? 0.05 : 0.2);
    if (!on) {
      endGlide(f, 18000, at, 0.15);
      endGlide(g, LEVELS.crowd, at, 0.2);
    }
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
    if (stillLoading()) return waitForCall(c, opts, gen);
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
    const ids = plan.segments.map((seg) => seg.id);
    if (undecoded(ids).length) handle.duration = decodeCall(plan, opts, resolve, 0);
    else startCall(plan, opts, resolve);
    return handle;
  }

  // A call whose clips are still decoding opens the radio at once, and the
  // host places each word as it arrives (fp/js/audio/voice-stream.js). The
  // call's end is set once its opening words are in: if they come late they
  // push the rest back, as far as opts.slack allows.
  function decodeCall(plan, opts, resolve, before) {
    return new Promise((sized) => {
      let stop = null;
      const end = (how) => {
        sized(before + plan.duration);
        if (stop) stop();
        resolve(how);
      };
      startCall(plan, opts, end, null, (c, segs, loop, close) => {
        const got = new Map();
        stop = voices.feed({
          segs,
          room: opts.from > 0 ? 0 : opts.slack != null ? opts.slack : Infinity,
          limit: DECODE_CALL_MS,
          rest: (at) => restOf(plan.segments, at),
          alive: () => call === c && enabled,
          now: () => voiceNow() - c.t0,
          whole: (id) => !lazy(id),
          after(fn, ms) {
            const t = later(fn, ms);
            return () => cancel(t);
          },
          // Fixes the timeline `by` seconds later than it opened.
          settle(by) {
            if (by > 0) {
              c.t0 += by;
              c.end += by;
              loop.len += by;
              if (c.st) try { c.st.src.stop(loop.at + loop.len); } catch {}
            }
            close(c.t0, voiceNow() - c.t0 + 0.03);
            sized(before + plan.duration + by);
          },
          say(seg, clip) {
            if (clip) got.set(seg.id, clip);
            c.sources.push(sayIn(activeCallSources, seg.id, { when: c.t0 + seg.at, dest: bus.radio }, got));
          },
        });
      });
    });
  }

  const callReady = () => !!(buffers.coach && buffers.sfx);
  const stillLoading = () => enabled && !!ctx && !!loading && !loadFailed && !callReady() && ["coach", "sfx"].every((n) => buffers[n] || !settled.has(n));

  // The first call of a visit is usually asked for in the same press that
  // starts the download. It waits a moment for its clips; its duration is a
  // Promise of the wait plus the call, which the flow paces the captions by.
  function waitForCall(c, opts, gen) {
    let resolve;
    let sized;
    const ended = new Promise((r) => (resolve = r));
    const duration = new Promise((r) => (sized = r));
    const guess = callDuration(c, opts);
    const asked = Date.now();
    const handle = {
      duration,
      missing: [],
      played: false,
      pending: true,
      ended,
      cut: () => (gen === callGen ? cutRadio() : false),
      stop: () => (gen === callGen ? stopCall("stopped") : false),
    };
    const drop = (how) => {
      cancel(pendingCall.timer);
      pendingCall = null;
      handle.pending = false;
      sized(guess);
      resolve(how);
    };
    pendingCall = {
      drop,
      go() {
        cancel(pendingCall.timer);
        pendingCall = null;
        handle.pending = false;
        const plan = planCall(c, { has: hasClip, hasTake, dur: clipDur }, withTier(opts), jitterFor(c, opts));
        handle.missing = plan.missing;
        handle.played = true;
        const ids = plan.segments.map((seg) => seg.id);
        if (undecoded(ids).length) return decodeCall(plan, opts, resolve, (Date.now() - asked) / 1000).then(sized);
        startCall(plan, opts, resolve);
        sized(plan.duration + (Date.now() - asked) / 1000);
      },
      timer: later(() => drop("skipped"), (host && host.pendingMs) || PENDING_CALL_MS),
    };
    return handle;
  }

  function settlePending() {
    if (!pendingCall) return;
    if (callReady() && enabled) pendingCall.go();
    else if (!stillLoading()) pendingCall.drop("skipped");
  }

  function startCall(plan, opts, resolve, got = null, feed = null) {
    const now = (host ? voiceNow() : ctx.currentTime) + 0.03;
    const from = host && opts.from > 0 ? Math.min(opts.from, plan.closeAt) : 0;
    const t0 = now - from;
    const sources = [];
    radioDuck(true, now);
    sources.push(sayIn(activeCallSources, "radio.open", { when: now, dest: bus.radio }));
    let st;
    if (host) {
      const item = { loop: true, at: now + 0.05, len: Math.max(0.05, plan.closeAt - from - 0.01), rate: 1, opts: {} };
      groupOf(activeCallSources).items.push(item);
      st = frozenAt === null ? startStatic(activeCallSources, item.at, item.at + item.len) : null;
      if (feed) {
        const c = (call = { sources, st, t0, end: t0 + plan.duration, resolve, timer: null, cutTimer: null });
        feed(c, from ? restOf(plan.segments, from) : plan.segments, item, (start, into) => {
          const gone = Math.max(from, into);
          sources.push(sayIn(activeCallSources, "radio.close", { when: start + plan.closeAt, dest: bus.radio }));
          radioDuck(false, start + plan.duration);
          c.timer = later(() => finishCall("done"), Math.max(0, plan.duration - gone) * 1000 + 30);
          if (opts.cutoffAfter != null && opts.cutoffAfter < plan.duration) {
            c.cutTimer = later(() => cutRadio(), Math.max(0, opts.cutoffAfter - (gone - from)) * 1000);
          }
        });
        return;
      }
    } else {
      st = staticLoop(t0 + 0.05);
      if (st) track(activeCallSources, st.src, st.g);
    }
    for (const seg of from ? restOf(plan.segments, from) : plan.segments) sources.push(sayIn(activeCallSources, seg.id, { when: t0 + seg.at, dest: bus.radio }, got));
    sources.push(sayIn(activeCallSources, "radio.close", { when: t0 + plan.closeAt, dest: bus.radio }));
    if (st && !host) st.src.stop(t0 + plan.closeAt + 0.04);
    radioDuck(false, t0 + plan.duration);
    call = { sources, st, t0, end: t0 + plan.duration, resolve, timer: null, cutTimer: null };
    call.timer = later(() => finishCall("done"), (plan.duration - from) * 1000 + 30);
    if (opts.cutoffAfter != null && opts.cutoffAfter < plan.duration) {
      call.cutTimer = later(() => cutRadio(), Math.max(0, opts.cutoffAfter) * 1000);
    }
  }

  // What is left of a call joined `from` seconds in: from the next part of
  // it, or the next word when that part is too far off.
  function restOf(segs, from) {
    const at = from > RADIO.openLead ? from + RADIO.openLead / 2 : from;
    let i = segs.findIndex((s) => s.at >= at);
    if (i < 0) return [];
    const opens = (k) => k === 0 || segs[k].at - (segs[k - 1].at + segs[k - 1].dur) >= RADIO.partGap - 0.005;
    for (let k = i; k < segs.length && segs[k].at - at < 0.8; k++) {
      if (opens(k)) {
        i = k;
        break;
      }
    }
    return segs.slice(i);
  }

  function staticLoop(when, dest = bus.radio) {
    const c = clip("radio.static");
    if (!c || !buffers.sfx) return null;
    const cut = buffers.sfx.lazy ? voices.get("radio.static") : null;
    if (buffers.sfx.lazy && !cut) return null;
    const buf = cut ? cut.buf : buffers.sfx.buf;
    const from = cut ? cut.s : c.s + buffers.sfx.shift;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    src.loopStart = from;
    src.loopEnd = from + c.d;
    // The NFL's radio is digital: a trace of hiss, not analog crackle.
    const g = gain(0.18);
    src.connect(g).connect(dest);
    src.start(when, from + Math.random() * c.d);
    return { src, g };
  }

  function finishCall(how) {
    if (!call) return;
    cancel(call.timer);
    cancel(call.cutTimer);
    const r = call.resolve;
    call = null;
    r(how);
  }

  function stopCall(how = "stopped") {
    if (pendingCall) {
      pendingCall.drop(how);
      return true;
    }
    const had = !!call || activeCallSources.size > 0;
    if (!had) return false;
    const now = ctx ? ctx.currentTime : 0;
    stopTracked(activeCallSources, now);
    if (host) {
      radioDuck(false, now);
      finishCall(how);
      return true;
    }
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
    if (pendingCall) return stopCall("cut");
    if (!call || !ctx) return false;
    const now = ctx.currentTime;
    if (host) {
      stopTracked(activeCallSources, now);
      sayIn(activeCallSources, "radio.cut", { when: now, dest: bus.radio });
      radioDuck(false, now + 0.3);
      finishCall("cut");
      return true;
    }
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
    const ids = voices ? plan.segments.map((seg) => seg.id) : [];
    let length = plan.duration;
    if (undecoded(ids).length) {
      const asked = voiceNow();
      length = new Promise((sized) => {
        const drop = whenDecoded(ids, DECODE_CALL_MS, (got) => {
          startRelay(plan, resolve, got);
          sized(plan.duration + Math.max(0, voiceNow() - asked));
        });
        relay = {
          sources: [],
          resolve(how) {
            drop();
            sized(plan.duration);
            resolve(how);
          },
          timer: null,
        };
      });
    } else startRelay(plan, resolve);
    return {
      duration: length,
      missing: plan.missing,
      played: true,
      ended,
      cut: () => (gen === relayGen ? cutRelay() : false),
      stop: () => (gen === relayGen ? stopRelay("stopped") : false),
    };
  }

  function startRelay(plan, resolve, got = null) {
    const t0 = (host ? voiceNow() : ctx.currentTime) + 0.03;
    const sources = plan.segments.map((seg) => sayIn(activeRelaySources, seg.id, { when: t0 + seg.at, dest: bus.voice, gainValue: RELAY_GAIN }, got));
    huddleDip(true, ctx.currentTime);
    relay = { sources, resolve, timer: later(() => finishRelay("done"), plan.duration * 1000 + 30) };
  }

  // How loud the crowd is now, 0 (a quiet home huddle) to 1 (a road third down).
  function loudness() {
    const t = crowdTarget(situation);
    return Math.max(0, Math.min(1, (t.roar + t.chant * 0.2 - 0.2) / 0.55));
  }
  // The louder the building, the deeper the dip, so his voice keeps its margin.
  const voiceDip = () => 3 + 4 * loudness();

  function speechCut(on, at) {
    const g = bus.speech && bus.speech.gain;
    if (!g) return;
    g.cancelScheduledValues(at);
    g.setTargetAtTime(on ? -4 : 0, at, on ? 0.04 : 0.2);
    if (!on) endGlide(g, 0, at, 0.2);
  }

  function huddleDip(on, at) {
    const g = bus.crowd.gain;
    g.cancelScheduledValues(at);
    const dip = Math.min(RELAY_CROWD_DIP, 10 ** (-voiceDip() / 20));
    g.setTargetAtTime(on ? LEVELS.crowd * dip : LEVELS.crowd, at, on ? 0.08 : 0.25);
    if (!on) endGlide(g, LEVELS.crowd, at, 0.25);
    speechCut(on, at);
    // A chant is speech too: it drops further while he talks.
    if (beds.chant && !swellTimer) rampLayer("chant", crowdTarget(situation).chant * (on ? 0.35 : 1), on ? 0.25 : 0.8);
  }

  function finishRelay(how) {
    if (!relay) return;
    cancel(relay.timer);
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
    endGlide(g, 1, at + seconds, 0.15);
    speechCut(true, at);
    if (bus.speech.gain) {
      bus.speech.gain.setTargetAtTime(0, at + seconds, 0.2);
      endGlide(bus.speech.gain, 0, at + seconds, 0.2);
    }
  }

  let lineWait = null; // a QB line still decoding
  function stopVoice() {
    const now = ctx ? ctx.currentTime : 0;
    const waited = !!lineWait;
    if (lineWait) lineWait();
    lineWait = null;
    const had = stopTracked(activeVoiceSources, now) || waited;
    voiceEnds = 0;
    if (had && ctx && bus.duck) {
      const g = bus.duck.gain;
      g.cancelScheduledValues(now);
      g.setTargetAtTime(1, now, 0.15);
      endGlide(g, 1, now, 0.15);
      speechCut(false, now);
    }
    return had;
  }

  function stopPlayCall() {
    const a = stopCall("stopped");
    const b = stopRelay("stopped");
    const c = stopVoice();
    return a || b || c;
  }

  // Says a QB line now, or as soon as its clip is decoded.
  function sayLine(id, opts, then = null) {
    const go = (got) => {
      const at = voiceNow();
      sayIn(activeVoiceSources, id, { ...opts, when: at, dest: bus.voice }, got);
      const len = opts.length || clipDur(id);
      duckCrowd(at, len, voiceDip());
      voiceEnds = Math.max(voiceEnds, at + len);
      if (then) then(at);
    };
    if (!undecoded([id]).length) return go(null);
    voiceEnds = Math.max(voiceEnds, voiceNow() + (opts.length || clipDur(id)));
    if (!enabled) return;
    lineWait = whenDecoded([id], DECODE_LINE_MS, (got) => {
      lineWait = null;
      if (got && got.has(id)) go(got);
      else voiceEnds = 0;
    });
  }

  function say(base, when, min = TIER.normal, rate = 1) {
    const id = tierClip(base, Math.max(min, intensityTier(situation)), hasTake);
    if (!ready(id)) return 0;
    if (voices && when === undefined) {
      stopVoice();
      sayLine(id, { rate });
      return clipDur(id);
    }
    const at = when ?? (host ? voiceNow() : ctx.currentTime);
    if (when === undefined) stopVoice();
    sayIn(activeVoiceSources, id, { when: at, dest: bus.voice, rate });
    duckCrowd(at, clipDur(id), voiceDip());
    voiceEnds = Math.max(voiceEnds, at + clipDur(id));
    return clipDur(id);
  }

  function sayChain(ids) {
    if (!ctx) return 0;
    stopVoice();
    let t = host ? voiceNow() : ctx.currentTime;
    let total = 0;
    for (const id of ids) {
      const d = say(id, t);
      t += d + 0.06;
      total += d + 0.06;
    }
    return total;
  }

  function clapAfter(at) {
    const own = host.clap && frozenAt === null ? host.clap(at) : 0;
    if (!own) sayIn(activeVoiceSources, "sfx.teamclap", { when: at });
    voiceEnds = at + (own || clipDur("sfx.teamclap"));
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
    // Each hut is the short word alone, so it lands with the snap. The
    // cadence's lead-in is said beforehand (leadIn).
    hut: () => {
      stopPlayCall();
      return say(pick(HUT_IDS), undefined, TIER.normal, 0.97 + rng() * 0.06);
    },
    // "Green nineteen" or "Blue eighty", without the hut that follows.
    leadIn: () => {
      if (!ctx) return 0;
      const tier = intensityTier(situation);
      const ids = ["q.cadence.green19", "q.cadence.blue80"].map((b) => tierClip(b, tier, hasTake)).filter((id) => CADENCE_LEAD[id] && ready(id));
      if (!ids.length) return 0;
      const id = pick(ids);
      const length = CADENCE_LEAD[id];
      const at = host ? voiceNow() : ctx.currentTime;
      stopVoice();
      if (voices) {
        sayLine(id, { length });
        return length;
      }
      sayIn(activeVoiceSources, id, { when: at, dest: bus.voice, length });
      duckCrowd(at, length, voiceDip());
      voiceEnds = at + length;
      return length;
    },
    set: () => say("q.set"),
    breakHuddle: (count) => {
      stopRelay("stopped");
      if (voices) {
        const id = tierClip(qbIds.breakHuddle(count), intensityTier(situation), hasTake);
        if (!ready(id)) return 0;
        stopVoice();
        sayLine(id, {}, (from) => clapAfter(from + clipDur(id) - 0.05));
        return clipDur(id);
      }
      const d = say(qbIds.breakHuddle(count));
      if (d && host) {
        clapAfter(voiceNow() + d - 0.05);
      } else if (d) {
        track(activeVoiceSources, play("sfx.teamclap", { when: ctx.currentTime + d - 0.05 }));
        voiceEnds = ctx.currentTime + d - 0.05 + clipDur("sfx.teamclap");
      }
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

  function sfx(name, { gainValue = 1, delay = 0, pan = 0, cutoff = 0, accent = false } = {}, chosen = null) {
    if (name === "tick") return tick(accent);
    const id = chosen || (typeof SFX[name] === "function" ? SFX[name]() : SFX[name]);
    if (!id || !ctx) return 0;
    if (!chosen && enabled && undecoded([id]).length) {
      const asked = ctx.currentTime;
      whenDecoded([id], DECODE_LINE_MS, (got) => got && got.has(id) && sfx(name, { gainValue, delay: Math.max(0, delay - (ctx.currentTime - asked)), pan, cutoff }, id));
      return clipDur(id);
    }
    const at = ctx.currentTime + delay;
    const src = play(id, { when: at, gainValue: gainValue * (SFX_TRIM[name] || 1), rate: name === "hit" ? 0.92 + rng() * 0.16 : 1, pan, cutoff });
    if (src && SFX_SNAPPY[name]) transient(at, SFX_SNAPPY[name][0], SFX_SNAPPY[name][1] * gainValue);
    if (src && IMPACTS.has(name)) {
      const g = bus.impact.gain;
      g.cancelScheduledValues(at);
      g.setTargetAtTime(0.75, at, 0.015);
      g.setTargetAtTime(1, at + 0.2, 0.1);
    }
    return clipDur(id);
  }

  function transient(at, hz, level) {
    if (!noiseBuf) {
      noiseBuf = ctx.createBuffer(1, 2205, 22050);
      const d = noiseBuf.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    }
    const src = ctx.createBufferSource();
    src.buffer = noiseBuf;
    const g = gain(0.0001, bus.sfx);
    g.gain.setValueAtTime(0.0001, at);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, level), at + 0.003);
    g.gain.exponentialRampToValueAtTime(0.0001, at + 0.06);
    src.connect(filter("bandpass", hz)).connect(g);
    src.start(at);
    src.stop(at + 0.08);
  }

  // The rhythm-bar beat: a dry woodblock, synthesized, a little higher and
  // firmer on the first beat.
  function tick(accent = false) {
    if (!enabled || !ctx || !ctx.createOscillator) return 0;
    const t = ctx.currentTime;
    const hz = accent ? 1560 : 1320;
    const level = accent ? 0.34 : 0.27;
    for (const [type, mult, share, len] of [["sine", 1, 1, 0.08], ["triangle", 2.4, 0.25, 0.035]]) {
      const o = ctx.createOscillator();
      o.type = type;
      o.frequency.value = hz * mult;
      const g = gain(0.0001, bus.sfx);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(level * share, t + 0.004);
      g.gain.exponentialRampToValueAtTime(level * share * 0.6, t + len * 0.45);
      g.gain.exponentialRampToValueAtTime(0.0001, t + len);
      o.connect(g);
      o.start(t);
      o.stop(t + len + 0.01);
    }
    return 0.08;
  }

  // What a host may use of the engine.
  const hosted = host && {
    decode,
    markerShift,
    make: (ch, n, sr) => ctx.createBuffer(ch, n, sr),
    // The takes these QB lines, coach calls and relays would use now.
    takes({ lines = [], calls = [], relays = [], callOpts = {} }) {
      if (!manifest) return [];
      const tier = intensityTier(situation);
      const out = lines.map((id) => tierClip(id, HARD_COUNT_IDS.includes(id) ? TIER.max : tier, hasTake));
      for (const c of calls) for (const seg of planCall(c, { has: hasClip, hasTake, dur: clipDur }, withTier(callOpts)).segments) out.push(seg.id);
      if (relayRendered()) for (const c of relays) for (const seg of planCall(callWordsOnly(c), relayLookup, relayOpts(callOpts), Math.random, HUDDLE).segments) out.push(seg.id);
      return [...new Set(out)].filter(hasTake);
    },
    // A clip of the shared sprites: { buf, s, d } once decoded.
    clip(id) {
      if (!ready(id)) return null;
      const c = clip(id);
      if (lazy(id)) {
        const got = voices.get(id);
        return got && { buf: got.buf, s: got.s, d: c.d };
      }
      const { buf, shift } = buffers[c.sprite];
      return { buf, s: c.s + shift, d: c.d };
    },
    get manifest() {
      return manifest;
    },
    get situation() {
      return situation;
    },
    has: (name) => !!buffers[name],
    waiting: () => stillLoading(),
    get failed() {
      return loadFailed || ["coach", "sfx"].some((n) => settled.has(n) && !buffers[n]);
    },
    fetchSprite: (name) => (manifest && manifest.sprites[name] && !asked.has(name) ? fetchAndDecode(name) : null),
    // Fetches again whatever failed to arrive.
    retry() {
      if (!ctx || !loading) return load();
      if (loadFailed) {
        loading = null;
        loadFailed = false;
        settled.clear();
        return load();
      }
      const again = [...SPRITE_ORDER, ...LATE_SPRITES].filter((n) => manifest && manifest.sprites[n] && settled.has(n) && !buffers[n]);
      for (const n of again) settled.delete(n);
      return (async () => {
        for (const n of again) await fetchAndDecode(n);
        return true;
      })();
    },
    bus,
  };

  return {
    load,
    ...(host ? { hosted } : null),
    get loaded() {
      return SPRITE_ORDER.filter((n) => buffers[n]);
    },
    get enabled() {
      return enabled;
    },
    unlock() {
      if (!enabled || !ensureCtx() || (paused && !host) || ctx.state === "running") return;
      const r = ctx.resume();
      if (host && r && r.catch) r.catch(() => {});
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
      if (host) {
        if (!enabled) stopPlayCall();
        host.enable(enabled);
        return;
      }
      if (!enabled) {
        stopPlayCall();
        ctx.suspend();
      } else if (!held()) ctx.resume();
    },
    setPaused,
    get paused() {
      return paused;
    },
    setFocus,
    // A timer on the same held clock as the voices (sound-wiring.js).
    after: (fn, ms) => later(fn, ms),
    cancelAfter: (t) => cancel(t),
    // Seconds until the QB's current line is over.
    get voiceLeft() {
      if (host) return ctx ? Math.max(0, voiceEnds - voiceNow()) : 0;
      return ctx && activeVoiceSources.size ? Math.max(0, voiceEnds - ctx.currentTime) : 0;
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
      return !!call || !!pendingCall;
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
