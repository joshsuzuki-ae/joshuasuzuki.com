// First Person's recorded field and stadium sounds (qb/fp/audio/, sources in
// CREDITS.md there): two MP3 sprites and the clips in them. Clips named
// "catch.1", "catch.2" ... are takes of one sound, dealt so none repeats.

const FILES = {
  index: () => new URL("../../audio/bank.json", import.meta.url).href,
  field: () => new URL("../../audio/field.mp3", import.meta.url).href,
  stadium: () => new URL("../../audio/stadium.mp3", import.meta.url).href,
};

export const groupOf = (id) => id.replace(/\.\d+$/, "");

async function get(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url.split("/").pop()}: ${res.status}`);
  return res;
}

// engine: { decode, markerShift, make } from the shared engine's `hosted`.
// `open` (optional) keeps a sprite compressed and decodes it by the clip.
// `keep`: seconds of clips decoded on demand that stay held.
export function createBank(engine, { dice = Math.random, files = FILES, open = null, lazy = () => false, resident = () => true, keep = Infinity } = {}) {
  let index = null;
  const groups = new Map(); // group -> [clip]
  const clips = new Map(); // id -> clip
  const sprites = {};
  const decks = new Map();
  const last = new Map();
  const coming = new Map();
  let loading = null;
  const held = new Map(); // clip -> seconds, oldest first
  const fetching = new Map();
  let queue = [];
  let warming = null;

  const meta = () => (loading ||= get(files.index()).then((r) => r.json()).then((m) => (index = m)).catch((e) => {
    loading = null;
    throw e;
  }));

  function add(name, sp) {
    for (const [id, c] of Object.entries(index.clips)) {
      if (c.sprite !== name) continue;
      const clip = { id, group: groupOf(id), d: c.d, hit: c.hit || 0, loop: !!c.loop, at: c.s, buf: sp.buf || null, s: c.s + (sp.shift || 0), sprite: name };
      clips.set(id, clip);
      if (!groups.has(clip.group)) groups.set(clip.group, []);
      groups.get(clip.group).push(clip);
    }
  }

  function hold(clip) {
    if (!sprites[clip.sprite].cut || resident(clip)) return;
    held.delete(clip);
    held.set(clip, clip.d);
    let total = 0;
    for (const d of held.values()) total += d;
    for (const [c, d] of held) {
      if (total <= keep || c === clip) break;
      held.delete(c);
      total -= d;
      c.buf = null;
    }
  }

  function cut(clip) {
    if (clip.buf) {
      if (held.has(clip)) hold(clip);
      return clip;
    }
    let p = coming.get(clip.id);
    if (!p) {
      p = sprites[clip.sprite].cut({ s: clip.at, d: clip.d }).then(
        (got) => {
          coming.delete(clip.id);
          clip.buf = got.buf;
          clip.s = got.s;
          hold(clip);
          return clip;
        },
        (e) => {
          coming.delete(clip.id);
          console.warn("QB1 audio:", e);
          return null;
        }
      );
      coming.set(clip.id, p);
    }
    return p;
  }

  function deal(group) {
    const all = groups.get(group);
    let deck = decks.get(group);
    if (!deck || !deck.length) {
      deck = all.slice();
      for (let i = deck.length - 1; i > 0; i--) {
        const j = Math.floor(dice() * (i + 1));
        [deck[i], deck[j]] = [deck[j], deck[i]];
      }
      // (Dealt off the end.)
      if (deck[deck.length - 1] === last.get(group)) [deck[0], deck[deck.length - 1]] = [deck[deck.length - 1], deck[0]];
      decks.set(group, deck);
    }
    return deck;
  }

  function warmNext() {
    if (warming) return;
    while (queue.length) {
      const c = queue.shift();
      if (c.buf) {
        hold(c);
        continue;
      }
      warming = Promise.resolve(cut(c)).then(() => {
        warming = null;
        warmNext();
      });
      return;
    }
  }

  async function fetchSprite(name) {
    try {
      const m = await meta();
      const info = m.sprites[name];
      if (!info || !files[name]) return false;
      const ab = await (await get(files[name]())).arrayBuffer();
      const pieces = open && lazy(name) ? await open(ab, { marker: info.marker, decode: engine.decode, markerShift: engine.markerShift, make: engine.make }) : null;
      if (pieces) {
        let whole = null;
        sprites[name] = {
          bytes: ab.byteLength,
          cut: (c) =>
            pieces.clip(c).catch(() => {
              whole ||= engine.decode(ab.slice(0)).then((buf) => ({ buf, shift: engine.markerShift(buf, info.marker) }));
              return whole.then(({ buf, shift }) => ({ buf, s: c.s + shift }));
            }),
        };
        add(name, {});
        const first = await Promise.all([...clips.values()].filter((c) => c.sprite === name && resident(c)).map(cut));
        if (first.some((c) => !c)) throw new Error(`${name}: clips would not decode`);
      } else {
        const buf = await engine.decode(ab);
        sprites[name] = { buf, shift: engine.markerShift(buf, info.marker) };
        add(name, sprites[name]);
      }
      return true;
    } catch (e) {
      console.warn("QB1 audio:", e);
      delete sprites[name];
      for (const c of [...clips.values()]) {
        if (c.sprite !== name) continue;
        clips.delete(c.id);
        groups.delete(c.group);
        decks.delete(c.group);
      }
      return false;
    }
  }

  return {
    // Resolves true once the sprite can be played.
    load(name) {
      if (sprites[name] && !fetching.has(name)) return Promise.resolve(true);
      if (!fetching.has(name)) fetching.set(name, fetchSprite(name).finally(() => fetching.delete(name)));
      return fetching.get(name);
    },
    has: (name) => !!sprites[name],
    knows: (group) => groups.has(group),
    takes: (group) => groups.get(group) || [],
    // The next take of a sound.
    pick(group) {
      const all = groups.get(group);
      if (!all) return null;
      if (all.length === 1) return all[0];
      const c = deal(group).pop();
      last.set(group, c);
      return c;
    },
    // The take pick() deals next.
    peek(group) {
      const all = groups.get(group);
      if (!all) return null;
      if (all.length === 1) return all[0];
      const deck = deal(group);
      return deck[deck.length - 1];
    },
    // Decodes the next take of each group in the background, one at a time.
    warm(names) {
      queue = names.map((g) => this.peek(g)).filter(Boolean);
      warmNext();
    },
    // The clip with its sound, now or as a Promise.
    cut,
    async idle() {
      while (coming.size || warming) await Promise.all([...coming.values(), warming]);
    },
    get busy() {
      return coming.size > 0 || !!warming;
    },
    memory() {
      let n = 0;
      const seen = new Set();
      for (const sp of Object.values(sprites)) n += sp.bytes || 0;
      for (const c of clips.values()) {
        if (!c.buf || seen.has(c.buf)) continue;
        seen.add(c.buf);
        n += c.buf.length * 4 * c.buf.numberOfChannels;
      }
      return n;
    },
  };
}
