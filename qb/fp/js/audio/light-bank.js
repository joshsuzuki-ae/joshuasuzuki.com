// Holds less of the recorded bank decoded, without changing what is heard.
//
// - Field sounds stay compressed. The takes each sound will deal next are
//   decoded ahead, and those a play used stay until the next down, so its
//   replay sounds the same.
// - Crowd and weather loops are read a few seconds at a time (loop-stream.js).
// - Only the likeliest reactions wait decoded. Which takes a larger cache
//   would have held is remembered, so a reaction pairs the same two takes.
// - At the menu, before a game, next to nothing is decoded.
import { createLoopStream, createPulse, PIECE } from "./loop-stream.js";

// Takes decoded ahead of sounds that can come in quick succession.
const DEPTH = { hitLight: 3, gear: 2, plant: 2, scuffle: 3, bodyfall: 2, bounce: 3, bounceSoft: 3, catch: 2 };
const STEPS = new Set(["step", "stepWet", "stepSnow"]);
const AT_MENU = { clap: 1, catch: 1 }; // the huddle's clap and the volume preview
// Heard once a down at most: the next take can wait for the next down.
const ONCE = new Set(["clash", "throw", "lob", "sack", "slide", "hitHeavy", "clap"]);
// No replay sounds these again: their takes go first.
const UNKEPT = new Set(["clap", "breath", "whistle", "whistleLong", "heartbeat", "slowIn", "slowOut", "whoosh"]);
const USED = 6; // seconds of this down's takes kept for its replay
const FLYING = 3; // background decodes at once
const SHORT = 10; // a sprite shorter than this many seconds is kept whole
export const REMEMBERED = 45; // seconds of reactions the full cache held
export const KEEP = 12; // seconds of reactions held decoded
export const WARM = 3; // reactions decoded ahead

// `open`: openSprite. `active`: whether a game is on from the start.
export function createLightBank({ open, active = true, warm: warmCount = WARM } = {}) {
  let bank = null;
  let inner = null;
  const field = new Set(); // sprites whose takes are dealt this way
  const whole = new Map(); // of those, the ones held whole
  const used = new Map(); // clip -> seconds, oldest first
  const minor = new Set(); // of those, takes only background sounds used
  const spent = new Set(); // groups of ONCE heard on this down
  let usedFor = 0;
  let step = "step";
  let queue = [];
  const flying = new Set();
  const streams = new Set();
  const watchers = new Set();
  const remembered = new Map(); // clip -> seconds, as the full cache held them
  let resting = false;
  let made = 0;

  const isField = (c) => field.has(c.sprite);
  const dealt = (c) => field.has(c.sprite) && !whole.has(c.sprite);

  function depth(group) {
    if (!active) return AT_MENU[group] || 0;
    if (STEPS.has(group)) return group === step ? Infinity : 0;
    if (spent.has(group)) return 0;
    return DEPTH[group] || 1;
  }
  function wanted(group) {
    const n = depth(group);
    if (!n) return [];
    const all = bank.takes(group);
    return n >= all.length ? all : inner.upcoming(group, n);
  }

  function pump() {
    while (flying.size < FLYING && queue.length) {
      const c = queue.shift();
      if (c.buf) continue;
      const p = Promise.resolve(bank.cut(c)).then((got) => {
        flying.delete(p);
        // No longer wanted by the time it came.
        if (got && !used.has(c) && !wanted(c.group).includes(c)) c.buf = null;
        pump();
      });
      flying.add(p);
    }
  }

  // Brings one group's decoded takes in line with what is wanted.
  function tend(group, soon = false) {
    const all = bank.takes(group);
    if (!all.length || !dealt(all[0])) return [];
    const want = wanted(group);
    for (const c of all) if (c.buf && !used.has(c) && !want.includes(c)) c.buf = null;
    const need = want.filter((c) => !c.buf && !queue.includes(c));
    if (soon) queue.unshift(...need);
    else queue.push(...need);
    return need;
  }
  const tendAll = () => {
    queue = [];
    for (const g of inner.groups()) tend(g);
    pump();
  };

  function remember(c) {
    if (!c || isField(c) || !inner.cuttable(c)) return;
    remembered.delete(c);
    remembered.set(c, c.d);
    let total = 0;
    for (const d of remembered.values()) total += d;
    for (const [o, d] of remembered) {
      if (total <= REMEMBERED || o === c) break;
      remembered.delete(o);
      total -= d;
    }
  }
  const partnerOf = (c) => bank.takes(c.group).find((o) => o !== c && (remembered.has(o) || !inner.cuttable(o))) || null;

  // A sprite too short to cut is decoded once and kept by the clip.
  async function compact(ab, how) {
    let buf = await how.decode(ab.slice(0));
    const shift = how.markerShift(buf, how.marker);
    const sr = buf.sampleRate;
    const edge = Math.round(0.01 * sr);
    return {
      bytes: 0,
      whole: true,
      // Every clip is cut: the whole decode can go.
      done() {
        buf = null;
      },
      async clip(c) {
        buf ||= await how.decode(ab.slice(0));
        const start = Math.max(0, Math.round((c.s + shift) * sr));
        const a = Math.max(0, start - edge);
        const z = Math.min(buf.length, start + Math.ceil(c.d * sr) + edge);
        if (z <= a) throw new Error("short slice");
        const out = how.make(buf.numberOfChannels, z - a, sr);
        for (let ch = 0; ch < buf.numberOfChannels; ch++) out.getChannelData(ch).set(buf.getChannelData(ch).subarray(a, z));
        return { buf: out, s: (start - a) / sr };
      },
    };
  }

  // Keeps every stream fed, whether or not frames are drawn.
  function feed() {
    for (const fn of watchers) fn();
    let any = false;
    for (const s of streams) {
      if (!s.on) continue;
      any = true;
      s.pump();
    }
    if (!any && !watchers.size) pulse.stop();
  }
  const pulse = createPulse(feed);
  const stir = () => {
    if (!resting && (streams.size || watchers.size)) pulse.start();
  };

  const api = {
    join(b, i) {
      bank = b;
      inner = i;
    },
    async open(ab, how, { name, kind, sliced, clips }) {
      if (kind !== "field") return sliced ? open(ab, how) : null;
      let end = 0;
      for (const c of Object.values(clips)) if (c.sprite === name) end = Math.max(end, c.s + c.d);
      let pieces = end > SHORT ? await open(ab, how) : null;
      if (!pieces) {
        if (!(ab instanceof ArrayBuffer)) return null;
        pieces = await compact(ab, how);
        whole.set(name, pieces);
      }
      field.add(name);
      return pieces;
    },
    // What a sprite just opened needs decoded before it counts as loaded.
    async fill(list) {
      if (!list.length) return [];
      const name = list[0].sprite;
      if (whole.has(name)) {
        const got = await Promise.all(list.map((c) => bank.cut(c)));
        whole.get(name).done();
        return got;
      }
      if (field.has(name)) {
        const need = [...new Set(list.map((c) => c.group))].flatMap((g) => tend(g));
        queue = queue.filter((c) => !need.includes(c));
        // One read proves the sprite can be cut, even with nothing wanted yet.
        const probe = need.length ? need : [list[0]];
        const got = await Promise.all(probe.map((c) => bank.cut(c)));
        if (!need.length && got[0]) got[0].buf = null;
        return got;
      }
      const loop = list.find((c) => c.loop);
      if (!loop) return [];
      try {
        await inner.read(loop, 0, 0.1);
        return [];
      } catch {
        return [null];
      }
    },
    owns: isField,
    // Deals the next take, or the nearest one after it that is decoded.
    deal(deck) {
      let i = deck.length - 1;
      if (!deck[i].buf) {
        for (let j = i - 1; j >= 0; j--) {
          if (deck[j].buf) {
            i = j;
            break;
          }
        }
      }
      return deck.splice(i, 1)[0];
    },
    took(c) {
      if (whole.has(c.sprite) || STEPS.has(c.group)) return;
      if (active) {
        if (ONCE.has(c.group)) spent.add(c.group);
        api.keep(c, true);
      }
      tend(c.group, true);
      pump();
    },
    // Keeps a take until the next down. Over the limit, takes of background
    // sounds (`lesser`) go first.
    keep(c, lesser = false) {
      if (!active || !dealt(c) || STEPS.has(c.group)) return;
      if (UNKEPT.has(c.group)) lesser = true;
      if (used.has(c)) used.delete(c);
      else {
        usedFor += c.d;
        if (lesser) minor.add(c);
      }
      if (!lesser) minor.delete(c);
      used.set(c, c.d);
      while (usedFor > USED && used.size > 1) {
        let o = null;
        for (const m of used.keys()) {
          if (m === c) continue;
          o ||= m;
          if (minor.has(m)) {
            o = m;
            break;
          }
        }
        usedFor -= used.get(o);
        used.delete(o);
        minor.delete(o);
        spent.delete(o.group);
        tend(o.group);
      }
    },
    // This take will be asked for in a moment.
    soon(c) {
      if (!c || c.buf || !active || !dealt(c)) return;
      api.keep(c, !used.has(c) || minor.has(c));
      if (!queue.includes(c)) queue.unshift(c);
      pump();
    },
    // A decoded take of the same sound to stand in for one that isn't.
    instead(c) {
      return bank.takes(c.group).find((o) => o.buf) || null;
    },
    // A new down: the last play's takes may go.
    down() {
      if (!used.size && !spent.size) return;
      const gone = new Set([...[...used.keys()].map((c) => c.group), ...spent]);
      used.clear();
      minor.clear();
      spent.clear();
      usedFor = 0;
      for (const g of gone) tend(g);
      pump();
    },
    // The footsteps this weather calls for.
    steps(name) {
      if (name === step) return;
      const was = step;
      step = name;
      tend(was);
      tend(name, true);
      pump();
    },
    get active() {
      return active;
    },
    // A game is on, or the player is back at the menu.
    setActive(on) {
      if (on === active) return Promise.resolve();
      active = on;
      if (!on) {
        used.clear();
        minor.clear();
        spent.clear();
        usedFor = 0;
        inner.release();
      }
      tendAll();
      return api.idle();
    },

    // Of the reactions likely next, those worth decoding now.
    warm(names) {
      if (!active) return [];
      for (const g of names) remember(bank.peek(g));
      return names.slice(0, warmCount);
    },
    // Decodes a reaction about to be played, and the take paired with it.
    expect(group) {
      const c = bank.peek(group);
      if (!c) return;
      bank.cut(c);
      const o = group === "horn" ? null : partnerOf(c);
      if (o) bank.cut(o);
    },
    // { got, other }: the take and its partner, each now or as a Promise.
    // `other` is the take the full cache would have had beside it.
    pair(c) {
      remember(c);
      const o = c.group === "horn" ? null : partnerOf(c);
      const got = bank.cut(c);
      return { got, other: o ? bank.cut(o) : null };
    },

    streams: (c) => !!c && c.loop && !c.buf && inner.cuttable(c),
    // A loop played into `dest` a few seconds at a time.
    stream(context, dest, c, opts = {}) {
      if (c.group.startsWith("amb.")) remember(c);
      const lead = PIECE * (1 - 0.6 * ((made++ * 0.618) % 1));
      const s = createLoopStream(context, dest, { read: (from, d) => inner.read(c, from, d), length: c.d, lead, ...opts });
      const start = s.start;
      s.start = () => {
        streams.add(s);
        stir();
        return start();
      };
      const stop = s.stop;
      s.stop = () => {
        stop();
        streams.delete(s);
      };
      return s;
    },
    // fn() runs with each look at the streams until the returned function is called.
    watch(fn) {
      watchers.add(fn);
      stir();
      return () => watchers.delete(fn);
    },
    feed,
    // The audio clock stands still, or moves again.
    rest(on) {
      resting = on;
      if (on) pulse.stop();
      else {
        feed();
        stir();
      }
    },
    get busy() {
      if (flying.size) return true;
      for (const s of streams) if (s.busy) return true;
      return false;
    },
    async idle() {
      while (flying.size) await Promise.all([...flying]);
      await Promise.all([...streams].map((s) => s.idle()));
    },
    memory() {
      let n = 0;
      for (const s of streams) n += s.memory();
      return n;
    },
  };
  return api;
}
