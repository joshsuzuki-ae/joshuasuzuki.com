// The rest of the field watching a freely scrambled quarterback. Defenders
// turn shoulders and head to him; receivers look back for the ball. Laid
// over the finished base pose, from positions, velocities and timestamps.
// See index.js for the hooks a layer may have.
import { scrambling, freeNotice, freeWatch } from "../../../js/gameday/free-animation.js";
import { clamp, wrap, smooth, spring } from "../locomotion/math.js";
import { q4, yawOf, getG, fk1 } from "./react/kin.js";
import { bendTrunk, bendHead, refresh, seat } from "./cover/pose.js";

const G = q4(), TAU = 2 * Math.PI;
const S = () => ({ x: 0, v: 0 });

// How free he is of whatever else has his body.
function freedom(m) {
  const I = m.intent, H = I.hands;
  if (!I.legs || I.over || I.down || I.ball.on || m.it.v || H.meet > 0 || H.world > 0 || H.pin > 0) return 0;
  if ((m.owned > 0 && !m.over) || m.leaving > 0) return 0;
  let w = 1;
  if (m.owned > 0 && m.took && m.took.kind !== "space" && m.took.kind !== "clear") w = 1 - smooth(0.1, 0.6, m.mix);
  const K = m.catcher, R = m.reach, A = m.react;
  if (K && K.mode) {
    if (K.mode === "held") return 0;
    w *= 1 - smooth(0, 0.35, Math.max(K.body || 0, K.hands || 0, (K.eyes || 0) * 0.6) * (K.live ?? 1));
    if (K.mode === "go" && !K.lane && K.left >= 0) w *= smooth(0.5, 0.8, K.left);
  }
  if (R && (R.on || R.took >= 0 || R.w > 0)) w *= R.on || R.took >= 0 ? 0 : 1 - smooth(0, 0.3, R.w);
  if (A && A.mode && A.on) w *= 1 - smooth(0, 0.6, A.w);
  return w;
}

export default function create() {
  let men = new WeakMap(), notice = 0, busy = 0, qx = 0, qy = 0;
  return {
    frame(F, dt, cut) {
      const s = F.play;
      if (cut) { men = new WeakMap(); busy = 0; }
      notice = s.free && scrambling(s) ? freeNotice(s) : 0;
      if (notice > 0) {
        busy = 1.5; qx = s.qb.x; qy = s.qb.y;
        for (let i = 0; i < F.items.length; i++) if (F.items[i].p.id === s.qb.id) { qx = F.items[i].x; qy = F.items[i].y; break; }
      } else if (busy > 0) busy -= dt;
    },
    intent(m, F, dt, cut) { if (cut && busy > 0) men.delete(m); },
    base(m, F, dt) {
      if (busy <= 0) return;
      const I = m.intent, p = m.it.p, s = F.play;
      if (I.eyes || p === s.qb || p.pos === "OL" || p.pos === "QB") return;
      let o = men.get(m);
      if (!o) {
        if (notice <= 0) return;
        men.set(m, (o = { w: 0, side: 0, trunk: S(), head: S(), fresh: !!m.cut }));
      }
      const fk = m.fk, f = m.frame, sk = m.sk, P = m.base;
      const hip = yawOf(getG(G, fk, 1)), chest = yawOf(getG(G, fk, 4)), head = yawOf(getG(G, fk, 6));
      const W = notice > 0 ? freeWatch(s, p, f.face + head, notice) : null;
      const free = freedom(m), want = W ? W.w * free : 0;
      o.w = o.fresh ? want : clamp(want, o.w - dt / (free < 0.5 ? 0.15 : 0.35), o.w + dt / 0.3);
      if (o.w <= 0) { o.fresh = false; o.side = 0; o.trunk.x = o.trunk.v = o.head.x = o.head.v = 0; return; }

      // Everything from his hips, left positive.
      const c0 = wrap(chest - hip), h0 = c0 + wrap(head - chest);
      let to = wrap(Math.atan2(qy - f.y, qx - f.x) - f.face - hip);
      // Over the same shoulder while he stays behind.
      // Already looking over one shoulder, he keeps to it.
      if (Math.abs(h0) > 0.5 && Math.abs(to) > 2.2) o.side = Math.sign(h0);
      if (o.side && to * o.side < -2.2) to += o.side * TAU;
      else if (Math.abs(to) > 0.5) o.side = Math.sign(to);
      const def = p.side === "D", fast = smooth(4, 8, I.speed / f.k);
      // A hand on a receiver holds the shoulders where they are.
      const C = m.coverage, held = C && C.on > 0 ? clamp(C.hand * C.on, 0, 1) : 0;
      const most = (def ? 0.75 : 0.6) * (1 - 0.3 * fast);
      const c1 = clamp(to * 0.5, -Math.max(most, -c0), Math.max(most, c0));
      const dc = clamp(c1 - c0, -0.7, 0.7) * (1 - held);
      const neck = def ? 1.3 : 1.35;
      const h1 = c0 + dc + clamp(to - c0 - dc, -neck, neck);
      const dh = clamp(h1 - h0 - dc, -1.6, 1.6);
      if (o.fresh) { o.trunk.x = dc; o.head.x = dh; o.fresh = false; }
      else if (W) { spring(o.trunk, dc, 0.1, dt); spring(o.head, dh, 0.07, dt); }
      const w = smooth(0, 1, o.w), tc = o.trunk.x * w, th = o.head.x * w;
      if (Math.abs(tc) + Math.abs(th) < 2e-3) return;
      bendTrunk(sk, P, fk, 0, tc, 0);
      fk1(sk, P, fk, 5); fk1(sk, P, fk, 6);
      bendHead(sk, P, fk, 0, th, 0);
      if (Math.abs(tc) > 1e-4) { refresh(sk, P, fk); seat(sk, P, fk); }
    },
  };
}
