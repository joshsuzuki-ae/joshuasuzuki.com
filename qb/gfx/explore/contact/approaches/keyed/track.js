// Keyframe curves: cubic Hermite through unevenly spaced keys, with
// tangents clamped so a held value stays held and peaks do not overshoot.

// Tangent at key value v1 between v0 and v2.
export function tangent(t0, v0, t1, v1, t2, v2, has0, has2) {
  if (!has0 || !has2) return 0;
  const h0 = t1 - t0, h1 = t2 - t1, d0 = (v1 - v0) / h0, d1 = (v2 - v1) / h1;
  if (d0 * d1 <= 0) return 0;
  const m = (d0 * h1 + d1 * h0) / (h0 + h1), lim = 3 * Math.min(Math.abs(d0), Math.abs(d1));
  return Math.abs(m) > lim ? Math.sign(m) * lim : m;
}

export function hermite(v1, m1, v2, m2, h, u) {
  const u2 = u * u, u3 = u2 * u;
  return (2 * u3 - 3 * u2 + 1) * v1 + (u3 - 2 * u2 + u) * h * m1 + (-2 * u3 + 3 * u2) * v2 + (u3 - u2) * h * m2;
}

// keys: [[t, ...values, opts?], ...]. opts: k (tangent scale, 0 stops dead),
// vel (explicit tangent, an array), ease ("in" accelerates, "out" slows).
// A looping track wraps over `period`; its last key is the first repeated.
export function track(keys, period = 0) {
  if (!Array.isArray(keys[0])) keys = [[0, ...keys]];
  let K = keys.map((k) => {
    const o = typeof k[k.length - 1] === "object" ? k[k.length - 1] : null;
    return { t: k[0], v: k.slice(1, o ? -1 : undefined), o: o || {} };
  });
  const dim = K[0].v.length;
  if (period > 0 && K.length > 1) {
    if (K[K.length - 1].t >= period - 1e-6) K.pop();
    const a = K[K.length - 1], b = K[0], c = K[1] || K[0], z = K[K.length - 2] || a;
    K = [{ ...z, t: z.t - period }, { ...a, t: a.t - period }, ...K, { ...b, t: b.t + period }, { ...c, t: c.t + period }];
  }
  K.forEach((k, i) => {
    const p = K[i - 1], n = K[i + 1];
    k.m = k.v.map((v, d) => (k.o.vel ? k.o.vel[d] : tangent(p && p.t, p && p.v[d], k.t, v, n && n.t, n && n.v[d], !!p, !!n) * (k.o.k ?? 1)));
  });
  return (t, out = new Array(dim)) => {
    if (period > 0) t = ((t % period) + period) % period;
    if (K.length === 1 || t <= K[0].t) { for (let d = 0; d < dim; d++) out[d] = K[0].v[d]; return out; }
    const L = K[K.length - 1];
    if (t >= L.t) { for (let d = 0; d < dim; d++) out[d] = L.v[d]; return out; }
    let i = 0;
    while (K[i + 1].t < t) i++;
    const a = K[i], b = K[i + 1], h = b.t - a.t, u = ease((t - a.t) / h, b.o.ease);
    for (let d = 0; d < dim; d++) out[d] = hermite(a.v[d], a.m[d], b.v[d], b.m[d], h, u);
    return out;
  };
}

// Reshapes time inside one segment.
export function ease(u, e) {
  if (!e) return u;
  if (e === "in") return u * u;
  if (e === "out") return 1 - (1 - u) * (1 - u);
  if (e === "both") return u * u * (3 - 2 * u);
  return u;
}
