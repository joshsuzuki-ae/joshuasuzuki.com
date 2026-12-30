// The voice sprites hold over twenty minutes of speech, about 80 MB decoded.
// Here each stays compressed and only the clips about to be said are decoded,
// from the few MP3 frames that hold them. The least recently used go first.
// A sprite this browser can't decode in pieces is decoded whole, as before.
import { feedCall } from "./voice-stream.js";

const KBPS = {
  1: [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320],
  2: [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
};
const RATES = [44100, 48000, 32000];
// An MP3 frame may borrow up to 511 bytes from the frames before it.
const RESERVOIR = 511;
const SETTLE = 3; // frames for the decoder's filters to settle
const EDGE = 0.02; // seconds kept on each side of a clip
const HEAD = 9; // seconds of the file decoded to line the pieces up
const REACH = 0.2; // how far apart decoders may put the start of a file
const FIT = 0.95;

function frameAt(b, i) {
  if (i + 4 > b.length || b[i] !== 0xff || (b[i + 1] & 0xe0) !== 0xe0) return null;
  const version = (b[i + 1] >> 3) & 3;
  const layer = (b[i + 1] >> 1) & 3;
  const kbps = KBPS[version === 3 ? 1 : 2][b[i + 2] >> 4];
  const base = RATES[(b[i + 2] >> 2) & 3];
  if (version === 1 || layer !== 1 || !kbps || !base) return null;
  const rate = base / (version === 3 ? 1 : version === 2 ? 2 : 4);
  const samples = version === 3 ? 1152 : 576;
  const size = Math.floor(((samples / 8) * kbps * 1000) / rate) + ((b[i + 2] >> 1) & 1);
  return { rate, samples, size };
}

// Where each audio frame of an MP3 starts, or null when it isn't one plain stream.
export function indexMp3(arrayBuffer) {
  if (!(arrayBuffer instanceof ArrayBuffer)) return null;
  const b = new Uint8Array(arrayBuffer);
  let i = 0;
  if (b[0] === 0x49 && b[1] === 0x44 && b[2] === 0x33) i = 10 + ((b[6] << 21) | (b[7] << 14) | (b[8] << 7) | b[9]);
  let f = frameAt(b, i);
  if (!f) return null;
  const { rate, samples } = f;
  // An encoder's info frame carries no sound.
  if (/Xing|Info|VBRI/.test(String.fromCharCode(...b.subarray(i, i + Math.min(f.size, 48))))) i += f.size;
  const starts = [];
  while ((f = frameAt(b, i)) && i + f.size <= b.length) {
    if (f.rate !== rate) return null;
    starts.push(i);
    i += f.size;
  }
  if (starts.length < 20 || b.length - i > 1024) return null;
  starts.push(i);
  return { bytes: b, starts, rate, per: samples / rate, count: starts.length - 1 };
}

// The frames around [from, to] seconds of the raw stream.
function frames(ix, from, to) {
  let a = Math.min(ix.count - 1, Math.max(0, Math.floor(from / ix.per)));
  const end = ix.starts[a];
  while (a > 0 && end - ix.starts[a] < RESERVOIR * 1.4) a--;
  a = Math.max(0, a - SETTLE);
  const z = Math.min(ix.count, Math.ceil(to / ix.per) + 3);
  return { a, z };
}
function slice(ix, from, to) {
  const { a, z } = frames(ix, from, to);
  if (!ix.kept) return { at: a * ix.per, data: ix.bytes.slice(ix.starts[a], ix.starts[z]).buffer };
  const k = ix.kept.find((r) => r.a <= a && r.z >= z);
  if (!k) throw new Error("frames let go");
  const o = ix.starts[k.a];
  return { at: a * ix.per, data: k.bytes.slice(ix.starts[a] - o, ix.starts[z] - o).buffer };
}

// Normalized correlation of part[from..from+len] with whole[from+lag..].
function fit(whole, part, from, len, lag, stride = 1) {
  let xy = 0;
  let xx = 0;
  let yy = 0;
  for (let i = from; i < from + len; i += stride) {
    const x = whole[i + lag] || 0;
    const y = part[i] || 0;
    xy += x * y;
    xx += x * x;
    yy += y * y;
  }
  return xy / (Math.sqrt(xx * yy) || 1);
}

// The start of the loudest stretch of `len` samples in [from, to].
function loudest(d, from, to, len) {
  let best = 0;
  let at = -1;
  for (let i = from; i + len <= to; i += len >> 1) {
    let e = 0;
    for (let j = i; j < i + len; j += 4) e += d[j] * d[j];
    if (e > best) {
      best = e;
      at = i;
    }
  }
  return best * 4 > len * 1e-4 ? at : -1;
}

function shrink(d, k) {
  const o = new Float32Array(Math.floor(d.length / k));
  for (let i = 0; i < o.length; i++) {
    let s = 0;
    for (let j = 0; j < k; j++) s += d[i * k + j];
    o[i] = s;
  }
  return o;
}

// How far `part` sits inside `whole`, in samples, searching around `guess`.
export function align(whole, part, from, len, guess, reach) {
  const k = 4;
  const w = shrink(whole, k);
  const p = shrink(part, k);
  const g = Math.round(guess / k);
  const r = Math.ceil(reach / k);
  const top = [];
  for (let lag = g - r; lag <= g + r; lag++) {
    if ((from >> 2) + lag < 0) continue;
    const s = fit(w, p, from >> 2, len >> 2, lag);
    if (top.length < 4 || s > top[3][0]) {
      top.push([s, lag * k]);
      top.sort((x, y) => y[0] - x[0]);
      if (top.length > 4) top.pop();
    }
  }
  let best = { lag: guess, fit: -1 };
  for (const [, near] of top) {
    for (let lag = near - k - 1; lag <= near + k + 1; lag++) {
      const s = fit(whole, part, from, len, lag);
      if (s > best.fit) best = { lag, fit: s };
    }
  }
  return best;
}

// Opens one sprite for decoding by the clip. Resolves null when this
// browser's decoder doesn't handle pieces the expected way.
//   decode(arrayBuffer), markerShift(buf, marker), make(channels, length, rate)
export async function openSprite(arrayBuffer, { marker, decode, markerShift, make, hint = null }) {
  const ix = indexMp3(arrayBuffer);
  if (!ix) return null;
  try {
    const headEnd = Math.min(ix.count, Math.ceil(HEAD / ix.per));
    const head = await decode(ix.bytes.slice(0, ix.starts[headEnd]).buffer);
    const sr = head.sampleRate;
    const shift = markerShift(head, marker);
    const whole = head.getChannelData(0);
    const len = Math.floor(0.15 * sr);

    // A piece from inside the head, laid against it, says where pieces land.
    const probe = async (from, to) => {
      const cut = slice(ix, from, to);
      if (!cut.at) return null;
      const piece = (await decode(cut.data)).getChannelData(0);
      const a = Math.floor((from - cut.at) * sr);
      const at = loudest(piece, a, Math.min(piece.length, Math.floor((to - cut.at) * sr)), len);
      return at < 0 ? null : { piece, at, guess: Math.round(cut.at * sr) };
    };
    const one = await probe(1.5, 4.5);
    if (!one) return null;
    let lag = hint === null ? null : Math.round(hint * sr);
    if (lag === null || fit(whole, one.piece, one.at, len, one.guess + lag) < FIT) {
      const found = align(whole, one.piece, one.at, len, one.guess, Math.round(REACH * sr));
      if (found.fit < FIT) return null;
      lag = found.lag - one.guess;
    }
    // A second piece has to agree.
    const two = await probe(5, 8);
    if (!two || fit(whole, two.piece, two.at, len, two.guess + lag) < FIT) return null;

    const edge = Math.round(EDGE * sr);
    const sprite = {
      bytes: ix.bytes.length,
      lag: lag / sr,
      // Lets go of every frame but those these clips ({ s, d }) need.
      only(clips) {
        if (ix.kept) return sprite.bytes;
        const spans = clips
          .map((c) => {
            const raw = c.s + shift - lag / sr;
            return frames(ix, raw - EDGE, raw + c.d + EDGE);
          })
          .sort((x, y) => x.a - y.a);
        const kept = [];
        for (const r of spans) {
          const last = kept[kept.length - 1];
          if (last && r.a <= last.z) last.z = Math.max(last.z, r.z);
          else kept.push({ ...r });
        }
        sprite.bytes = 0;
        for (const k of kept) {
          k.bytes = ix.bytes.slice(ix.starts[k.a], ix.starts[k.z]);
          sprite.bytes += k.bytes.length;
        }
        ix.kept = kept;
        ix.bytes = null;
        return sprite.bytes;
      },
      // { buf, s }: the clip starts `s` seconds into `buf`.
      async clip(c) {
        const raw = c.s + shift - lag / sr;
        const cut = slice(ix, raw - EDGE, raw + c.d + EDGE);
        const buf = await decode(cut.data);
        const start = Math.round((raw - cut.at) * sr);
        const n = Math.ceil(c.d * sr);
        if (buf.sampleRate !== sr || start < 0 || start + n > buf.length + edge) throw new Error("short slice");
        const a = Math.max(0, start - edge);
        const z = Math.min(buf.length, start + n + edge);
        const out = make(buf.numberOfChannels, z - a, sr);
        for (let ch = 0; ch < buf.numberOfChannels; ch++) out.getChannelData(ch).set(buf.getChannelData(ch).subarray(a, z));
        return { buf: out, s: (start - a) / sr };
      },
    };
    return sprite;
  } catch {
    return null;
  }
}

const VOICES = new Set(["coach", "coach-hot", "qb", "qb-hot", "relay"]);
// Said the instant something happens, so they stay decoded.
const ALWAYS = /^q\.(hut|slide|spike)(\.|@|$)/;

// The engine's `host.voices`: decoded clips across the voice sprites, held to
// `seconds` of sound. `always`: which clips stay decoded. `spare`: seconds
// left free beside the clips prepared, and never fewer than `least` in all.
export function createVoiceCache({ seconds = 60, open = openSprite, always = ALWAYS, spare = null, least = 0 } = {}) {
  const sprites = new Map(); // name -> { clip(c), bytes }
  const held = new Map(); // id -> { buf, s, len }, oldest first
  const coming = new Map();
  const queue = [];
  let busy = 0;
  let total = 0;
  let hint = null;
  let api = null;
  let kept = new Set();
  let feeding = 0; // calls taking their words as they play
  let tell = () => {};
  const fed = new Set(); // loads for those calls, until their words are placed

  const meta = (id) => api.manifest.clips[id];
  const size = (buf) => buf.length / buf.sampleRate;
  const stays = (id) => always.test(id) || kept.has(id);

  function trim() {
    let cap = seconds;
    if (spare !== null) {
      cap = spare;
      for (const [id, c] of held) if (stays(id)) cap += c.len;
      cap = Math.min(Math.max(cap, least), seconds);
    }
    if (total <= cap) return;
    for (const [id, c] of held) {
      if (total <= cap) break;
      if (stays(id)) continue;
      held.delete(id);
      total -= c.len;
    }
  }
  function touch(id) {
    const c = held.get(id);
    if (!c) return null;
    held.delete(id);
    held.set(id, c);
    return c;
  }
  function fetchClip(id) {
    const have = touch(id);
    if (have) return have;
    let p = coming.get(id);
    if (p) return p;
    const c = meta(id);
    const sp = c && sprites.get(c.sprite);
    if (!sp) return null;
    p = sp.clip(c).then(
      (got) => {
        coming.delete(id);
        const e = { buf: got.buf, s: got.s, len: got.whole ? 0 : size(got.buf) };
        held.set(id, e);
        total += e.len;
        return e;
      },
      (err) => {
        coming.delete(id);
        console.warn("QB1 audio:", err);
        return null;
      }
    );
    coming.set(id, p);
    return p;
  }
  // Clips wanted ahead of time decode a few at a time, behind the urgent ones.
  function pump() {
    while (busy < 2 && !feeding && queue.length) {
      const id = queue.shift();
      if (touch(id)) continue;
      const p = fetchClip(id);
      if (!p) continue;
      busy++;
      p.then(() => {
        busy--;
        trim();
        pump();
      });
    }
  }

  return {
    // Takes over a downloaded sprite. False: decode it whole.
    async open(name, ab, info, engine) {
      if (!VOICES.has(name)) return false;
      api = engine;
      const make = (ch, n, sr) => api.make(ch, n, sr);
      const sp = await open(ab, { marker: info.marker, decode: api.decode, markerShift: api.markerShift, make, hint });
      if (!sp) return false;
      hint = sp.lag;
      let whole = null;
      sprites.set(name, {
        bytes: sp.bytes,
        clip: (c) =>
          (whole ? Promise.reject(null) : sp.clip(c)).catch(() => {
            whole ||= api.decode(ab.slice(0)).then((buf) => ({ buf, shift: api.markerShift(buf, info.marker) }));
            return whole.then(({ buf, shift }) => ({ buf, s: c.s + shift, whole: true }));
          }),
      });
      const first = Object.keys(api.manifest.clips).filter((id) => always.test(id) && meta(id).sprite === name);
      await Promise.all(first.map(fetchClip));
      return true;
    },
    has: (name) => sprites.has(name),
    get: touch,
    // Resolves a Map of id -> { buf, s } for those that decoded.
    want(ids) {
      const got = new Map();
      return Promise.all(
        ids.map((id) =>
          Promise.resolve(fetchClip(id)).then((c) => {
            if (c) got.set(id, c);
          })
        )
      ).then(() => {
        for (const id of ids) touch(id);
        trim();
        return got;
      });
    },
    // Plays a call whose words aren't all in (voice-stream.js). Returns a
    // function that stops it.
    feed(line) {
      feeding++;
      let open = true;
      const cache = {
        get: touch,
        load(id) {
          const p = Promise.resolve(fetchClip(id)).then((c) => {
            trim();
            return c;
          });
          // (Settles after whoever asked has placed the word.)
          const q = p.then(() => null).then(() => fed.delete(q));
          fed.add(q);
          return p;
        },
        done() {
          if (!open) return;
          open = false;
          feeding--;
          pump();
        },
      };
      return feedCall(line, cache, (detail) => tell(detail));
    },
    // fn(detail) hears how each fed call went.
    watch(fn) {
      tell = fn;
    },
    // Seconds of speech these clips take once decoded.
    cost: (ids) => (api ? ids.reduce((n, id) => n + (meta(id) && !always.test(id) ? meta(id).d + 2 * EDGE : 0), 0) : 0),
    // Seconds of speech left for prepare() beside what always stays.
    room() {
      let fixed = 0;
      for (const [id, c] of held) if (always.test(id)) fixed += c.len;
      return seconds - fixed;
    },
    // Decodes these in the background and holds them until the next set.
    prepare(ids) {
      if (!api) return;
      const list = ids.filter((id) => meta(id) && sprites.has(meta(id).sprite));
      kept = new Set(list);
      queue.length = 0;
      for (const id of list) if (!touch(id)) queue.push(id);
      trim();
      pump();
    },
    // For offline renders: until nothing is decoding.
    async idle() {
      while (coming.size || fed.size || (queue.length && !feeding) || busy) {
        await Promise.all([...coming.values(), ...fed]);
        await null;
      }
    },
    get busy() {
      return coming.size > 0 || fed.size > 0 || (queue.length > 0 && !feeding) || busy > 0;
    },
    // Megabytes held: decoded clips and the compressed sprites.
    memory() {
      let decoded = 0;
      let packed = 0;
      for (const c of held.values()) if (c.len) decoded += c.buf.length * 4 * c.buf.numberOfChannels;
      for (const s of sprites.values()) packed += s.bytes;
      return { clips: held.size, decoded, packed };
    },
  };
}
