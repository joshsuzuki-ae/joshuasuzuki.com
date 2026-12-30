// Of the shared engine's effects, First Person plays only the radio's and,
// now and then, the huddle's clap. Those stay decoded. The rest stand in for
// the recorded field sounds and are decoded only if they are needed.

const KEPT = /^(radio\.|sfx\.teamclap$)/;
const EDGE = 0.02;

// Wraps the voice cache so that it also answers for the "sfx" sprite.
export function withLightSfx(voices) {
  let packed = null;
  let engine = null;
  let marker = 0;
  let whole = false;
  let coming = null;
  const held = new Map();

  const ids = () => Object.keys(engine.manifest.clips).filter((id) => engine.manifest.clips[id].sprite === "sfx");
  const mine = (id) => !!packed && !!engine.manifest.clips[id] && engine.manifest.clips[id].sprite === "sfx";

  async function decodeAll(all) {
    const buf = await engine.decode(packed.slice(0));
    const shift = engine.markerShift(buf, marker);
    const sr = buf.sampleRate;
    const edge = Math.round(EDGE * sr);
    for (const id of ids()) {
      if (held.has(id) || !(all || KEPT.test(id))) continue;
      const c = engine.manifest.clips[id];
      const start = Math.max(0, Math.round((c.s + shift) * sr));
      const a = Math.max(0, start - edge);
      const z = Math.min(buf.length, start + Math.ceil(c.d * sr) + edge);
      const out = engine.make(buf.numberOfChannels, Math.max(1, z - a), sr);
      for (let ch = 0; ch < buf.numberOfChannels; ch++) out.getChannelData(ch).set(buf.getChannelData(ch).subarray(a, z));
      held.set(id, { buf: out, s: (start - a) / sr });
    }
    if (all) whole = true;
  }

  function everything() {
    if (!packed || whole) return Promise.resolve();
    coming ||= decodeAll(true)
      .catch((e) => console.warn("QB1 audio:", e))
      .then(() => (coming = null));
    return coming;
  }

  const api = Object.create(voices);
  Object.defineProperties(api, Object.getOwnPropertyDescriptors({
    async open(name, ab, info, api2) {
      if (name !== "sfx") return voices.open(name, ab, info, api2);
      if (!(ab instanceof ArrayBuffer)) return false;
      packed = ab;
      engine = api2;
      marker = info.marker;
      try {
        await decodeAll(whole);
        return true;
      } catch {
        packed = null;
        held.clear();
        return false;
      }
    },
    has: (name) => (name === "sfx" ? !!packed : voices.has(name)),
    get: (id) => (mine(id) ? held.get(id) || null : voices.get(id)),
    want(list) {
      const ours = list.filter(mine);
      if (!ours.length) return voices.want(list);
      return Promise.all([voices.want(list.filter((id) => !mine(id))), ours.every((id) => held.has(id)) ? null : everything()]).then(([got]) => {
        for (const id of ours) if (held.has(id)) got.set(id, held.get(id));
        return got;
      });
    },
    // The recorded field sounds are missing: have every stand-in ready.
    standIn() {
      if (!packed) {
        whole = true;
        return Promise.resolve();
      }
      return everything();
    },
    get busy() {
      return !!coming || voices.busy;
    },
    async idle() {
      if (coming) await coming;
      return voices.idle();
    },
    memory() {
      const m = voices.memory();
      for (const c of held.values()) m.decoded += c.buf.length * 4 * c.buf.numberOfChannels;
      if (packed) m.packed += packed.byteLength;
      return m;
    },
  }));
  return api;
}
