// First Person's recorded field and stadium sounds (qb/fp/audio/, sources in
// CREDITS.md there): two MP3 sprites and the clips in them. Clips named
// "catch.1", "catch.2" ... are takes of one sound, dealt so none repeats.
// Packs (packs/index.js) may take the place of whole groups.

const FILES = {
  index: () => new URL("../../audio/bank.json", import.meta.url).href,
  field: () => new URL("../../audio/field.mp3", import.meta.url).href,
  stadium: () => new URL("../../audio/stadium.mp3", import.meta.url).href,
};

export const groupOf = (id) => id.replace(/\.\d+$/, "");

// `ms` (optional): give up on a download that takes longer.
async function get(url, as = "json", ms = 0) {
  const stop = ms && typeof AbortController !== "undefined" ? new AbortController() : null;
  let timer = 0;
  const work = (async () => {
    const res = await (stop ? fetch(url, { signal: stop.signal }) : fetch(url));
    if (!res.ok) throw new Error(`${url.split("/").pop()}: ${res.status}`);
    return res[as]();
  })();
  if (!ms) return work;
  try {
    return await Promise.race([
      work,
      new Promise((_, no) => {
        timer = setTimeout(() => {
          no(new Error(`${url.split("/").pop()}: too slow`));
          if (stop) stop.abort();
        }, ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

// engine: { decode, markerShift, make } from the shared engine's `hosted`.
// `open` (optional) keeps a sprite compressed and decodes it by the clip.
// `keep`: seconds of clips decoded on demand that stay held.
// `packs`: see packs/index.js. load("field") and load("stadium") bring the
// packs of that kind along. A download that takes over `patience` ms fails.
// `light` (optional, light-bank.js) holds less of it decoded.
export function createBank(engine, { dice = Math.random, files = FILES, open = null, lazy = () => false, resident = () => true, keep = Infinity, packs = [], patience = 30000, light = null } = {}) {
  let index = null;
  const packed = new Map(packs.filter((p) => p.index && p.sprite).map((p) => [p.name, p]));
  const indexes = new Map(); // pack -> Promise of its index, or null
  const under = new Map(); // group -> the old takes a pack replaced
  const stays = (c) => {
    if (light && (light.owns(c) || c.loop)) return false;
    const p = packed.get(c.sprite);
    return p && p.resident ? p.resident(c) : resident(c);
  };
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

  const meta = () => (loading ||= get(files.index(), "json", patience).then((m) => (index = m)).catch((e) => {
    loading = null;
    throw e;
  }));

  function indexOf(name) {
    if (!indexes.has(name)) {
      indexes.set(name, get(packed.get(name).index(), "json", patience).catch((e) => {
        console.warn("QB1 audio:", e);
        indexes.delete(name);
        return null;
      }));
    }
    return indexes.get(name);
  }

  function add(name, sp, from = index) {
    const mine = packed.has(name);
    const fresh = new Map();
    for (const [id, c] of Object.entries(from.clips)) {
      if (c.sprite !== name) continue;
      const clip = { id, group: groupOf(id), d: c.d, hit: c.hit || 0, loop: !!c.loop, at: c.s, buf: sp.buf || null, s: c.s + (sp.shift || 0), sprite: name, gain: c.gain ? 10 ** (c.gain / 20) : 1, meta: c };
      if (!fresh.has(clip.group)) fresh.set(clip.group, []);
      fresh.get(clip.group).push(clip);
    }
    for (const [group, list] of fresh) {
      const had = groups.get(group);
      const taken = !!had && packed.has(had[0].sprite);
      if (!mine && taken) {
        under.set(group, list);
        continue;
      }
      if (mine && had && !taken) {
        under.set(group, had);
        for (const c of had) {
          clips.delete(c.id);
          held.delete(c);
        }
      }
      for (const c of list) clips.set(c.id, c);
      groups.set(group, list);
      decks.delete(group);
      last.delete(group);
    }
  }

  function hold(clip) {
    if (!sprites[clip.sprite] || !sprites[clip.sprite].cut || stays(clip)) return;
    if (light && light.owns(clip)) return;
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
      p = sprites[clip.sprite].cut({ s: clip.at, d: clip.d, group: clip.group }).then(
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

  function shuffled(all, after) {
    const deck = all.slice();
    for (let i = deck.length - 1; i > 0; i--) {
      const j = Math.floor(dice() * (i + 1));
      [deck[i], deck[j]] = [deck[j], deck[i]];
    }
    // (Dealt off the end.)
    if (deck[deck.length - 1] === after) [deck[0], deck[deck.length - 1]] = [deck[deck.length - 1], deck[0]];
    return deck;
  }

  function deal(group) {
    let deck = decks.get(group);
    if (!deck || !deck.length) {
      deck = shuffled(groups.get(group), last.get(group));
      decks.set(group, deck);
    }
    return deck;
  }

  // The next `n` takes pick() will deal, the next first.
  function upcoming(group, n) {
    const all = groups.get(group);
    if (!all) return [];
    if (all.length === 1) return [all[0]];
    let deck = deal(group);
    if (deck.length < Math.min(n, all.length)) decks.set(group, (deck = [...shuffled(all, deck[0]), ...deck]));
    return deck.slice(-n).reverse();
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
    const pack = packed.get(name);
    try {
      const m = pack ? await indexOf(name) : await meta();
      if (!m) return false;
      const info = m.sprites[name];
      const file = pack ? pack.sprite : files[name];
      if (!info || !file) return false;
      const ab = await get(file(), "arrayBuffer", patience);
      if (ab instanceof ArrayBuffer && info.bytes && ab.byteLength < info.bytes) throw new Error(`${name}: cut short`);
      const sliced = pack ? pack.lazy ?? pack.kind === "stadium" : lazy(name);
      const how = { marker: info.marker, decode: engine.decode, markerShift: engine.markerShift, make: engine.make };
      const kind = pack ? pack.kind : name;
      const pieces = light ? await light.open(ab, how, { name, kind, sliced, clips: m.clips }) : open && sliced ? await open(ab, how) : null;
      if (pieces) {
        let whole = null;
        sprites[name] = {
          bytes: pieces.bytes ?? ab.byteLength,
          cut: (c) =>
            pieces.clip(c).catch(() => {
              whole ||= engine.decode(ab.slice(0)).then((buf) => ({ buf, shift: engine.markerShift(buf, info.marker) }));
              return whole.then(({ buf, shift }) => ({ buf, s: c.s + shift }));
            }),
        };
        add(name, {}, m);
        const first = await Promise.all([...clips.values()].filter((c) => c.sprite === name && stays(c)).map(cut));
        if (light) first.push(...(await light.fill([...clips.values()].filter((c) => c.sprite === name))));
        if (first.some((c) => !c)) throw new Error(`${name}: clips would not decode`);
      } else {
        const buf = await engine.decode(ab);
        sprites[name] = { buf, shift: engine.markerShift(buf, info.marker) };
        add(name, sprites[name], m);
      }
      return true;
    } catch (e) {
      console.warn("QB1 audio:", e);
      delete sprites[name];
      for (const c of [...clips.values()]) {
        if (c.sprite !== name) continue;
        clips.delete(c.id);
        held.delete(c);
        groups.delete(c.group);
        decks.delete(c.group);
        last.delete(c.group);
        const old = under.get(c.group);
        if (old) {
          under.delete(c.group);
          groups.set(c.group, old);
          for (const o of old) clips.set(o.id, o);
        }
      }
      return false;
    }
  }

  function one(name) {
    if (sprites[name] && !fetching.has(name)) return Promise.resolve(true);
    if (!fetching.has(name)) fetching.set(name, fetchSprite(name).finally(() => fetching.delete(name)));
    return fetching.get(name);
  }

  // The old sprite with its packs. Where the packs hold every group of the
  // old one, it is left where it is.
  async function family(name, mine) {
    const coming = mine.map((p) => one(p.name));
    const all = Promise.all(coming);
    const got = await Promise.all([meta().catch(() => null), ...mine.map((p) => indexOf(p.name))]);
    const m = got[0];
    const covered = new Set();
    for (const ix of got.slice(1)) if (ix && ix.clips) for (const id of Object.keys(ix.clips)) covered.add(groupOf(id));
    const whole = !!m && Object.entries(m.clips).every(([id, c]) => c.sprite !== name || covered.has(groupOf(id)));
    if (whole) {
      if ((await all).every(Boolean)) {
        sprites[name] ||= { bytes: 0 };
        return true;
      }
      return one(name);
    }
    const ok = await one(name);
    if (!ok) return false;
    await all;
    return true;
  }

  const bank = {
    // Resolves true once the sprite can be played.
    load(name) {
      if (packed.has(name) || !packed.size) return one(name);
      const mine = [...packed.values()].filter((p) => p.kind === name);
      if (!mine.length) return one(name);
      if (name === "ui") return Promise.all(mine.map((p) => one(p.name))).then((r) => r.some(Boolean));
      const key = `${name}+`;
      if (!fetching.has(key)) fetching.set(key, family(name, mine).finally(() => fetching.delete(key)));
      return fetching.get(key);
    },
    has: (name) => !!sprites[name],
    knows: (group) => groups.has(group),
    takes: (group) => groups.get(group) || [],
    // The next take of a sound.
    pick(group) {
      const all = groups.get(group);
      if (!all) return null;
      if (light && light.owns(all[0])) {
        const c = all.length === 1 ? all[0] : light.deal(deal(group), all);
        last.set(group, c);
        light.took(c);
        return c;
      }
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
      if (light) names = light.warm(names);
      queue = names.map((g) => this.peek(g)).filter(Boolean);
      warmNext();
    },
    // The clip with its sound, now or as a Promise.
    cut,
    async idle() {
      while (coming.size || warming || (light && light.busy)) await Promise.all([...coming.values(), warming, light && light.idle()]);
    },
    get busy() {
      return coming.size > 0 || !!warming || !!(light && light.busy);
    },
    memory() {
      let n = light ? light.memory() : 0;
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
  if (light) {
    light.join(bank, {
      upcoming,
      groups: () => [...groups.keys()],
      // Whether a clip is decoded by itself.
      cuttable: (c) => !!(sprites[c.sprite] && sprites[c.sprite].cut),
      read: (c, from, d) => sprites[c.sprite].cut({ s: c.at + from, d, group: c.group }),
      release() {
        for (const c of held.keys()) c.buf = null;
        held.clear();
        queue = [];
      },
    });
  }
  return bank;
}
