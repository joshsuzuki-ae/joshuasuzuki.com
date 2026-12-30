// The players' source indices in about a quarter of the room. Each range
// of a piece is kept as the steps from one index to the next, a byte or
// two each, and ranges with the same contents are kept once.

const hashOf = (I, s, n) => {
  let h = 0x811c9dc5 ^ n;
  for (let i = s; i < s + n; i++) h = Math.imul(h ^ I[i], 0x01000193);
  return h >>> 0;
};
const same = (I, a, b, n) => { for (let i = 0; i < n; i++) if (I[a + i] !== I[b + i]) return false; return true; };

// Returns { bytes, id(start, count), write(start, count, out, at) }, or
// null where two ranges of different lengths start together.
// `id` is one number for ranges with the same contents.
export function packIndices(head, I) {
  const ranges = new Map(), byHash = new Map();
  let buf = new Uint8Array(Math.max(1024, I.length * 2)), o = 0, ids = 0;
  for (const k in head.pieces) {
    const r = head.pieces[k].r;
    for (let l = 0; l + 1 < r.length; l += 2) {
      const s = r[l], n = r[l + 1];
      if (!n) continue;
      if (ranges.has(s)) { if (ranges.get(s).n !== n) return null; continue; }
      const h = hashOf(I, s, n), like = byHash.get(h) || [];
      let twin = null;
      for (const t of like) if (t.n === n && same(I, t.s, s, n)) { twin = t; break; }
      if (twin) { ranges.set(s, twin); continue; }
      if (o + n * 5 > buf.length) { const more = new Uint8Array(Math.max(buf.length * 2, o + n * 5)); more.set(buf.subarray(0, o)); buf = more; }
      const e = { s, n, at: o, first: I[s], id: ids++ };
      let prev = e.first;
      for (let i = s; i < s + n; i++) {
        const d = I[i] - prev;
        prev = I[i];
        let z = d >= 0 ? d * 2 : -d * 2 - 1;
        while (z > 127) { buf[o++] = (z & 127) | 128; z >>>= 7; }
        buf[o++] = z;
      }
      like.push(e);
      byHash.set(h, like);
      ranges.set(s, e);
    }
  }
  return reader(ranges, buf.slice(0, o));
}

// Apart, so that nothing here holds on to the source.
function reader(ranges, B) {
  const find = (s, n) => {
    const e = ranges.get(s);
    if (!e || e.n !== n) throw new Error(`players: no packed indices at ${s}`);
    return e;
  };
  return {
    bytes: B.byteLength,
    id: (s, n) => (n ? find(s, n).id : -1),
    write(s, n, out, at) {
      if (!n) return at;
      const e = find(s, n);
      let p = e.at, v = e.first;
      for (let i = at, end = at + n; i < end; i++) {
        let c = B[p++], z = c & 127;
        for (let sh = 7; c & 128; sh += 7) { c = B[p++]; z |= (c & 127) << sh; }
        v += (z >>> 1) ^ -(z & 1);
        out[i] = v;
      }
      return at + n;
    },
  };
}
