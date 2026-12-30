// Holds less of the recorded bank decoded, without adding work in play.
//
// - A field sprite is decoded once for a game, and only the clips that game
//   can play are kept: none that a pack replaced, and footsteps for one
//   surface. At the menu only the clap and the volume preview are kept.
//   Sounds with next to nothing above 10 kHz are kept at half their rate.
// - Crowd and weather loops stay whole.
// - Fewer reactions wait decoded. Which takes a larger cache would have held
//   is remembered, so a reaction pairs the same two takes.

const STEPS = new Set(["step", "stepWet", "stepSnow"]);
const AT_MENU = new Set(["clap", "catch"]); // the huddle's clap and the volume preview
const EDGE = 0.01; // seconds kept on each side of a clip
export const REMEMBERED = 45; // seconds of reactions the full cache held
export const KEEP = 16; // seconds of reactions held decoded
export const WARM = 4; // reactions decoded ahead
export const RETRY_MS = [1000, 4000, 15000]; // waits before decoding a field sprite again

// Under -40 dB of what is heard of these lies above 10 kHz.
export const DULL = new Set(["breath", "heartbeat", "sack", "lob", "whoosh", "slowIn", "slowOut", "bounce", "bounceSoft", "punt", "snapUnder"]);
const FULL = 40000; // rates from here up may be halved

// A half-band low-pass: every other tap is zero.
const TAPS = (() => {
  const n = 15;
  const taps = [];
  for (let k = 1; k <= n; k += 2) {
    const w = 0.42 + 0.5 * Math.cos((Math.PI * k) / (n + 1)) + 0.08 * Math.cos((2 * Math.PI * k) / (n + 1));
    taps.push([k, (Math.sin((Math.PI * k) / 2) / (Math.PI * k)) * w]);
  }
  const sum = 0.5 + 2 * taps.reduce((s, t) => s + t[1], 0);
  return { mid: 0.5 / sum, side: taps.map(([k, v]) => [k, v / sum]) };
})();
function halve(from, a, z, into, to) {
  const n = (z - a) >> 1;
  const { mid, side } = TAPS;
  for (let i = 0; i < n; i++) {
    const j = a + 2 * i;
    let v = from[j] * mid;
    for (let t = 0; t < side.length; t++) {
      const k = side[t][0];
      v += ((j - k >= a ? from[j - k] : 0) + (j + k < z ? from[j + k] : 0)) * side[t][1];
    }
    into[to + i] = v;
  }
}

// Copies clips side by side into one buffer. Each part: { c, buf, start }.
function pack(make, parts, by = 1) {
  if (!parts.length) return;
  const { sampleRate: sr, numberOfChannels } = parts[0].buf;
  const edge = Math.round(EDGE * sr);
  let total = 0;
  for (const p of parts) {
    p.a = Math.max(0, p.start - edge);
    p.z = Math.min(p.buf.length, p.start + Math.ceil(p.c.d * sr) + edge);
    if (p.z <= p.a) throw new Error(`${p.c.id}: short slice`);
    if (by > 1) p.a = p.start - ((p.start - p.a) & ~1);
    p.to = total;
    total += Math.floor((p.z - p.a) / by);
  }
  const out = make(numberOfChannels, Math.max(1, total), sr / by);
  for (let ch = 0; ch < numberOfChannels; ch++) {
    const into = out.getChannelData(ch);
    for (const p of parts) {
      const from = p.buf.getChannelData(ch);
      if (by > 1) halve(from, p.a, p.z, into, p.to);
      else into.set(from.subarray(p.a, p.z), p.to);
    }
  }
  for (const p of parts) {
    p.c.buf = out;
    p.c.s = (p.to * by + p.start - p.a) / sr;
  }
}

// `active`: whether a game is on from the start.
export function createLightBank({ active = true, warm: warmCount = WARM } = {}) {
  let bank = null;
  let inner = null;
  const field = []; // { list, decode, make }
  const opened = new Map(); // sprite name -> { sp, buf }
  const remembered = new Map(); // clip -> seconds, as the full cache held them
  let step = "step";
  let tending = null;
  let again = false;
  let retry = 0;
  let tries = 0;

  const wanted = (c) => inner.has(c) && (active ? !STEPS.has(c.group) || c.group === step : AT_MENU.has(c.group));

  // Leaves `sp` holding just the clips wanted now.
  function arrange(sp, buf) {
    const parts = sp.list.filter(wanted).map((c) => {
      if (buf) return { c, buf, start: Math.max(0, Math.round((c.at + sp.shift) * buf.sampleRate)) };
      return { c, buf: c.buf, start: Math.round(c.s * c.buf.sampleRate) };
    });
    const dull = (p) => DULL.has(p.c.group);
    pack(sp.make, parts.filter((p) => !dull(p)));
    pack(sp.make, parts.filter(dull), buf && buf.sampleRate >= FULL ? 2 : 1);
    for (const c of sp.list) if (!wanted(c)) c.buf = null;
  }
  async function tend(sp) {
    if (sp.list.every((c) => !!c.buf === wanted(c))) return;
    arrange(sp, sp.list.some((c) => !c.buf && wanted(c)) ? await sp.decode() : null);
  }
  function tendAll() {
    clearTimeout(retry);
    retry = 0;
    if (tending) {
      again = true;
      return tending;
    }
    tending = (async () => {
      let failed;
      do {
        again = failed = false;
        await Promise.all(field.map((sp) => tend(sp).catch((e) => {
          failed = true;
          console.warn("QB1 audio:", e);
        })));
      } while (again);
      if (!failed) tries = 0;
      else if (tries < RETRY_MS.length) {
        retry = setTimeout(tendAll, RETRY_MS[tries++]);
        if (retry && retry.unref) retry.unref();
      }
    })().finally(() => (tending = null));
    return tending;
  }
  // What is wanted has changed: failures get their retries afresh.
  function retend() {
    tries = 0;
    return tendAll();
  }

  function remember(c) {
    if (!c || !inner.cuttable(c)) return;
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
  const partnerOf = (c) => (c.group === "horn" ? null : bank.takes(c.group).find((o) => o !== c && (remembered.has(o) || !inner.cuttable(o))) || null);

  return {
    join(b, i) {
      bank = b;
      inner = i;
    },
    // Takes over a field sprite. False: leave it to the bank.
    async open(name, ab, how) {
      if (!(ab instanceof ArrayBuffer)) return false;
      const sp = {
        list: [],
        shift: 0,
        make: how.make,
        async decode() {
          const buf = await how.decode(ab.slice(0));
          sp.shift = how.markerShift(buf, how.marker);
          return buf;
        },
      };
      opened.set(name, { sp, buf: await sp.decode() });
      return true;
    },
    // Fills a sprite just opened, once its clips are known.
    fill(name, list) {
      const { sp, buf } = opened.get(name);
      opened.delete(name);
      sp.list = list;
      arrange(sp, buf);
      field.push(sp);
    },
    // Once a family of sprites is in, clips that packs replaced go.
    settle: tendAll,

    // The footsteps this weather calls for.
    steps(name) {
      if (name === step) return;
      step = name;
      if (active) retend();
    },
    get active() {
      return active;
    },
    // A game is on, or the player is back at the menu.
    setActive(on) {
      if (on === active) return tending || Promise.resolve();
      active = on;
      if (!on) inner.release();
      return retend();
    },

    // A weather loop stays out of the cache of reactions, where it would
    // crowd the rest out. The full cache counted it.
    pins(c) {
      if (c.loop) remember(c);
      return c.loop;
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
      const o = partnerOf(c);
      if (o) bank.cut(o);
    },
    // { got, other }: the take and its partner, each now or as a Promise.
    // `other` is the take the full cache would have had beside it.
    pair(c) {
      remember(c);
      const o = partnerOf(c);
      const got = bank.cut(c);
      return { got, other: o ? bank.cut(o) : null };
    },
    get busy() {
      return !!tending;
    },
    async idle() {
      while (tending) await tending;
    },
  };
}
