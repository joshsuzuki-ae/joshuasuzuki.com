// Storage for the poses replay.js records. All of one play's poses share
// a few large blocks. Bone turns are kept in 16 bits each, good to about
// a ten-thousandth of a radian; places, facing and weight keep 32.
const TURNS = 108; // 27 bones, the root's turn being always the same
const REST = 10; // pelvis, socket, x, y, yaw, weight
const BLOCK = 256; // poses to a block
const ONE = 32700;

export function createTape() {
  let turns = [], rest = [], odd = null, n = 0;
  const next = new Int16Array(TURNS), tail = new Float32Array(REST);
  return {
    // Keeps a pose in the form toLocal() gives. `prev` is the pose this
    // man had just before, or -1; one that reads the same is kept once.
    put(L, share, prev = -1) {
      const R = L.rot;
      let plain = true;
      for (let i = 4; i < TURNS + 4; i += 4) {
        const x = R[i], y = R[i + 1], z = R[i + 2], w = R[i + 3];
        if (!(Math.abs(x * x + y * y + z * z + w * w - 1) < 1e-3)) { plain = false; break; }
        next[i - 4] = Math.round(x * ONE); next[i - 3] = Math.round(y * ONE); next[i - 2] = Math.round(z * ONE); next[i - 1] = Math.round(w * ONE);
      }
      for (let i = 0; i < 3; i++) { tail[i] = L.pelvis[i]; tail[3 + i] = L.socket[i]; }
      tail[6] = L.x; tail[7] = L.y; tail[8] = L.yaw; tail[9] = share;
      if (plain && prev >= 0 && !(odd && odd.has(prev))) {
        const T = turns[prev >> 8], F = rest[prev >> 8], a = (prev & 255) * TURNS, b = (prev & 255) * REST;
        let same = true;
        for (let i = 0; i < REST && same; i++) same = F[b + i] === tail[i];
        for (let i = 0; i < TURNS && same; i++) same = T[a + i] === next[i];
        if (same) return prev;
      }
      const id = n++, j = id & 255;
      if (!j) { turns.push(new Int16Array(BLOCK * TURNS)); rest.push(new Float32Array(BLOCK * REST)); }
      const T = turns[id >> 8];
      rest[id >> 8].set(tail, j * REST);
      if (plain) T.set(next, j * TURNS);
      else (odd ||= new Map()).set(id, R.slice());
      return id;
    },
    weight: (id) => rest[id >> 8][(id & 255) * REST + 9],
    // Reads a pose back into `D` ({ rot, pelvis, socket }) and `at`.
    // Returns its yaw.
    get(id, D, at) {
      const F = rest[id >> 8], b = (id & 255) * REST, R = D.rot, raw = odd && odd.get(id);
      if (raw) R.set(raw);
      else {
        const T = turns[id >> 8];
        R[0] = R[1] = R[2] = 0; R[3] = 1;
        for (let i = 4, a = (id & 255) * TURNS; i < TURNS + 4; i += 4, a += 4) {
          const x = T[a], y = T[a + 1], z = T[a + 2], w = T[a + 3], l = 1 / (Math.sqrt(x * x + y * y + z * z + w * w) || 1);
          R[i] = x * l; R[i + 1] = y * l; R[i + 2] = z * l; R[i + 3] = w * l;
        }
      }
      for (let i = 0; i < 3; i++) { D.pelvis[i] = F[b + i]; D.socket[i] = F[b + 3 + i]; }
      at[0] = F[b + 6]; at[1] = F[b + 7];
      return F[b + 8];
    },
    get bytes() { return turns.length * BLOCK * (TURNS * 2 + REST * 4); },
    clear() { turns = []; rest = []; odd = null; n = 0; },
  };
}
