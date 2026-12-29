// Where everything stands. Equipment is placed by hand along each bench
// area; people gather in small groups around it and turn to the play.
import { FIELD_WIDTH, CENTER_X } from "../render/shared.js";
import { BENCHES, CHAINS, TEAM_AREA, chainSpots } from "../../js/gameday/sideline.js";

const PI = Math.PI;
const X = (side, off) => (side < 0 ? -off : FIELD_WIDTH + off);
const toField = (side) => (side < 0 ? 0 : PI);
const RACK = [0, 1, 2].flatMap((r) => [0, 1, 2, 3].map((c) => [0, -0.75 + c * 0.5, 0.42 + r * 0.5]));

// [prop, yards off the sideline, y, turn, lift]
const KIT = [
  ["hydration", 9.5, 43.6], ["hydration", 9.5, 55.6],
  ["chest", 10.5, 45.6, 0.25], ["chest", 9.3, 57.6, -0.2], ["trashbin", 11.0, 42.4], ["trashbin", 10.9, 58.4],
  ["fan", 9.6, 32.9, 0.25], ["fan", 9.7, 67.2, -0.3],
  ["techtent", 11.4, 51.2, 0.0], ["rack", 11.6, 47.6], ["balls", 11.5, 62.4, 0.3],
  ["trunk_a", 11.8, 35.4, 0.05], ["case", 11.8, 35.6, -0.2, 0.97], ["trunk_b", 11.8, 36.9, -0.1],
  ["trunk_a", 11.8, 39.6, -0.06], ["stack", 11.8, 39.3, 0.4, 0.97],
  ["trunk_b", 11.8, 59.8, 0.1], ["trunk_a", 11.8, 64.8], ["case", 11.8, 64.6, 0.3, 0.97],
  ["duffel", 10.1, 37.2, 0.5], ["duffel", 10.2, 60.6, -0.4], ["cartons", 11.6, 44.0, 0.1],
  ["foldchair", 11.6, 41.5, 0.5], ["foldchair", 11.6, 53.2, -0.4],
  ["bike", 11.0, 69.6, 0.9], ["bike", 11.6, 71.6, 1.2],
  ["medtent", 10.6, 75.4], ["duffel", 8.7, 77.0, 1.3],
  ["shelter", 10.7, 29.2], ["chest", 10.0, 26.6, 0.4],
  ["bottles", 8.6, 45.6, 0.4], ["bottles", 6.2, 54.6, -0.6], ["bottles", 8.7, 66.6, 0.9],
];

const STAND = ["p_stand", "p_stand2", "p_hips", "p_hips2", "p_cross", "p_cross2", "p_front", "p_bare", "p_bare2", "p_bare4", "p_bare5"];
const BIG = ["p_stand2", "p_cross2", "p_bare3", "p_bare4", "p_cross2"], SMALL = ["p_stand", "p_cross", "p_front", "p_hips2", "p_bare2", "p_knees"];
const SIT = ["p_sit", "p_sit2", "p_sit3", "p_sit4", "p_sit5", "p_sit", "p_sit3"];

export function layout(snap, rnd) {
  const props = [], people = [];
  const pick = (a) => a[Math.floor(rnd() * a.length)];
  const jit = (a) => (rnd() - 0.5) * 2 * a;
  const los = Math.max(0, Math.min(100, snap.los)), bx = snap.ballX ?? CENTER_X;
  const prop = (name, x, y, yaw, team = 0, o = {}) => { const p = { name, x, y, yaw, z: 0, team, ...o }; props.push(p); return p; };
  // A spot given in the frame of something already placed.
  const rel = (p, fx, fy) => [p.x + Math.cos(p.yaw) * fx - Math.sin(p.yaw) * fy, p.y + Math.sin(p.yaw) * fx + Math.cos(p.yaw) * fy];
  const on = (p, name, fx, fy, z, turn = 0, o) => prop(name, ...rel(p, fx, fy), p.yaw + turn, p.team, { z, ...o });
  const man = (fig, x, y, yaw, look, o = {}) => { const p = { fig, x, y, yaw, z: 0, k: 1, look, seed: rnd(), ...o }; people.push(p); return p; };
  const lanes = [];
  const offLane = (l, x, y) => { const u = Math.max(0, Math.min(l.len, (x - l.x) * l.dx + (y - l.y) * l.dy)); return Math.hypot(l.x + l.dx * u - x, l.y + l.dy * u - y); };
  const clearOf = (x, y, r = 0.95) => lanes.every((l) => offLane(l, x, y) >= r);
  const free = (x, y, r) => clearOf(x, y) && !people.some((p) => !p.z && Math.hypot(p.x - x, p.y - y) < r);
  // Someone who walks a straight stretch kept clear for them.
  const roamer = (fig, role, x0, y0, x1, y1, face, look, at = 0.5, o = {}) => {
    const len = Math.hypot(x1 - x0, y1 - y0), lane = { role, x: x0, y: y0, dx: (x1 - x0) / len, dy: (y1 - y0) / len, len, face, s: len * at };
    lanes.push(lane);
    return man(fig, x0 + lane.dx * lane.s, y0 + lane.dy * lane.s, face, look, { watch: true, lane, ...o });
  };
  const face = (x, y, tx, ty) => Math.atan2(ty - y, tx - x);

  prop("post_s", CENTER_X, -10, PI / 2, 0, { big: true });
  prop("post_n", CENTER_X, 110, -PI / 2, 0, { big: true });
  for (const x of [-0.06, FIELD_WIDTH + 0.06]) for (const y of [-10.06, 0, 100, 110.06]) prop("pylon", x, y, 0, 0, { keep: true });

  for (const side of [-1, 1]) {
    const team = side < 0 ? 0 : 1, fwd = toField(side);
    // The visitors' area is mirrored so the two sides differ.
    const Y = (y) => (side < 0 ? y : 100 - y);
    const at = (name, off, y, turn = 0, z = 0, o) => prop(name, X(side, off), y, fwd + turn, team, { z, ...o });
    // Partly turned toward the ball.
    const watch = (x, y, k = 0.55) => { const a = Math.atan2((los + 3 - y) * k, Math.abs(CENTER_X - x)); return fwd - side * a + jit(0.2); };
    const look = (kind, n = 0) => ({ kind, team, n: n || Math.floor(rnd() * 1000) });
    const stand = (fig, off, y, kind = "player", yaw, o) => {
      const x = X(side, off);
      if (!o?.force && (!free(x, y, 1.0) || props.some((p) => p.name === "bottles" && Math.hypot(p.x - x, p.y - y) < 0.6))) return null;
      return man(fig, x, y, yaw ?? watch(x, y), look(kind), { k: 0.97 + rnd() * 0.05, watch: true, ...o });
    };

    const front = Math.max(TEAM_AREA.front, 2.7) + (side === CHAINS.side ? 0.8 : 0);
    const hc = Math.max(TEAM_AREA.from + 4, Math.min(TEAM_AREA.to - 4, los - 1));
    const coaches = side < 0 ? ["c_sheet", "c_cross", "c_nod", "c_headset", "c_point"] : ["c_sheet2", "c_chin", "c_hips", "c_point", "c_clip"];
    // Stretches kept clear for those who walk: the head coach along the
    // front, an assistant behind one end, staff and players before the benches.
    const lane = (fig, role, off, y0, y1, kind, at, o, n) => roamer(fig, role, X(side, off), y0, X(side, off), y1, fwd, look(kind, n), at, o);
    lane(coaches[0], "coach", front, 31, 69, "coach", (hc - 31) / 38, {}, 10 + team * 3);
    const [a0, a1] = side < 0 ? [54, 64] : [36, 46];
    lane(coaches[2], "pace", front + 1.15, a0, a1, "coach", 0.4, {}, 12 + team * 3);
    lane(side < 0 ? "s_bottle" : "s_stand", "drift", 7.7, 33, 48.5, "staff", 0.3 + rnd() * 0.4);
    lane(side < 0 ? "p_bare" : "p_stand", "drift", 7.7, 51, 67, "player", 0.3 + rnd() * 0.4, { k: 0.97 + rnd() * 0.05 });

    for (const [name, off, y, turn = 0, z = 0] of KIT) {
      if (name === "bottles" || name === "duffel") { if (rnd() < 0.25) continue; }
      const p = at(name, off, Y(y), side < 0 ? turn : -turn, z);
      if (name === "rack") RACK.forEach(([fx, fy, fz], i) => { if ((i * 7 + team * 3) % 10 > 3) man("helmet", ...rel(p, fx, fy), p.yaw + jit(0.4), look("player"), { z: fz }); });
      if (name === "bike" && y < 70) man("p_bike", p.x, p.y, p.yaw, look("player"));
      if (name === "foldchair" && y > 50) man("s_sit", p.x, p.y, p.yaw, look("staff", 1));
      if (name === "shelter") stand("s_clip", 8.6, Y(y + 1.2), "staff", fwd + jit(0.5), { force: true });
    }

    BENCHES.forEach((b, bi) => {
      const p = at("bench", b.off, b.y);
      // Seats fill in twos and threes.
      let u = -2.9 + rnd() * 1.2;
      let run = 1 + Math.floor(rnd() * 3);
      while (u < 3.0) {
        const fig = pick(SIT);
        man(fig, ...rel(p, 0.02, u), p.yaw + jit(0.22), look("player"), { watch: true });
        if (--run <= 0) {
          const gap = 1.8 + rnd() * 1.6;
          if (u + 1 < 3.2) man("helmet", ...rel(p, 0.02, u + 0.95), p.yaw + jit(1.2), look("player"), { z: 0.525 });
          u += gap; run = 1 + Math.floor(rnd() * 3);
        } else u += 1.05 + rnd() * 0.25;
      }
      on(p, "drape", -0.345, bi % 2 ? -3.1 : 3.0, 1.068, 0, { small: true });
      on(p, "one_bottle", 0.55, 2.2 - bi * 2, 0, 0, { small: true });
    });

    // The other coaches stand just behind the head coach's stretch.
    const flip = hc > 50 ? -1 : 1;
    [[1, 1.6, 0], [3, -8, 0.2], [4, 13, 0.5]].forEach(([i, d, deep]) => {
      const want = Math.max(TEAM_AREA.from + 1, Math.min(TEAM_AREA.to - 1, hc + d * flip)), x = X(side, front + 1.1 + deep);
      let y = want;
      for (let k = 0; k < 160; k++) {
        y = want + (k % 2 ? 1 : -1) * Math.ceil(k / 2) * 0.5;
        if (y > TEAM_AREA.from + 0.5 && y < TEAM_AREA.to - 0.5 && free(x, y, 1.2)) break;
      }
      stand(coaches[i], front + 1.1 + deep + rnd() * 0.15, y, "coach", undefined, { force: true, watch: i !== 4, pivot: i !== 4, look: look("coach", 10 + i + team * 3) });
    });

    // Pairs talking behind the line.
    const pair = (off, y, a, ka, b, kb) => {
      const A = [X(side, off), Y(y)], B = [X(side, off - 0.25), Y(y + 1.2)];
      man(a, ...A, face(...A, ...B), look(ka)); man(b, ...B, face(...B, ...A), look(kb));
    };
    pair(6.6, 46.6, "c_talk", "coach", "p_front", "player");
    pair(6.6, 61.6, "p_talk", "player", "p_bare", "player");

    // Reserve players in position groups behind the restraining line.
    const groups = side < 0 ? [[35, 5, BIG], [42, 4, STAND], [50.5, 6, STAND], [58, 4, SMALL], [65, 5, STAND]] : [[35, 4, SMALL], [44.5, 6, STAND], [53, 5, BIG], [60.5, 4, STAND], [66.5, 4, SMALL]];
    groups.forEach(([gy, n, pool], g) => {
      const deep = front + 1.7 + rnd() * 0.4, mid = gy + jit(1);
      let last = "";
      for (let k = 0, tries = 0; k < n && tries < 40; tries++) {
        // Wider than deep, staggered so most can see the field.
        const spread = 0.8 + n * 0.4, a = jit(spread), d = rnd() * (a * a > 4 ? 1.2 : 2.1);
        let fig = pick(pool);
        if (fig === last) fig = pool[(pool.indexOf(fig) + 1) % pool.length];
        if (k === 0) fig = ["p_clap", "p_kneel", "p_clap", "p_clap2", "p_knees"][(g + team) % 5];
        if (stand(fig, Math.min(6.7, deep + (k ? d : 0.2)), mid + a, "player", undefined, k === 1 && g % 2 === team ? { pivot: true } : undefined)) { k++; last = fig; }
      }
    });
    stand("p_drink", 10.4, Y(56.3), "player", fwd + 1.8);
    stand("s_cross", 10.5, Y(54.6), "staff", fwd);
    stand("s_pocket", 10.5, Y(51.6), "staff");
    stand("s_stand", 8.6, Y(74.6), "staff", undefined, { force: true });
    stand("s_front", 10.6, Y(66.5), "staff");

    at("medcart", 11.2, Y(22.5), side < 0 ? 0.03 : PI - 0.04);
    if (side < 0) at("reel", 9.0, 83, 0, 0, { team: 2 });
  }

  // ---- broadcast cameras
  const crewLook = () => ({ kind: "media", n: Math.floor(rnd() * 1000) });
  const tripod = (x, y) => {
    const p = prop("tripodcam", x, y, face(x, y, bx, los + 8), 2);
    man("f_oper", ...rel(p, -1.22, 0), p.yaw, crewLook());
    prop("case_g", ...rel(p, -0.4, 1.2), p.yaw + 0.4, 2);
    prop("coil", ...rel(p, -0.6, -1.0), 0, 2, { small: true });
    return p;
  };
  const cart = (x, y, yaw) => {
    const p = prop("camcart", x, y, yaw, 2);
    man("f_oper", ...rel(p, -0.64, -0.2), yaw, crewLook(), { z: 0.53 });
    return p;
  };
  cart(X(-1, 8.5), 80.5, 0);
  cart(X(1, 8.5), 19, PI);
  tripod(X(-1, 8.0), 90); tripod(X(1, 9), 90);

  // ---- photographers
  const KNEEL = ["f_kneel", "f_kneel3", "f_kneel4", "f_kneel2", "f_kneel", "f_kneel3", "f_kneel5"];
  const shooter = (x, y, fig = pick(KNEEL)) => {
    if (!free(x, y, 1.0)) return;
    man(fig, x, y, face(x, y, bx, los + 6), crewLook());
    if (rnd() < 0.45) prop(pick(["bag", "lenscase", "stool"]), x + jit(0.5), y + (y > 50 ? 1 : -1) * (1.1 + rnd() * 0.4), rnd() * 6, 2, { small: true });
  };
  const knot = (x, y, n, spread = 1.5) => { for (let k = 0; k < n; k++) shooter(x + (k - n / 2) * spread + jit(0.3), y + jit(0.7)); };
  // The far end line faces the gameplay camera, so it is the busier one.
  knot(10, 113.6, 3, 1.3); knot(17.5, 113.8, 4, 1.25); knot(22.4, 114.2, 2, 1.3); shooter(20.6, 116.6, "f_stand"); shooter(13.4, 117, "f_wait");
  knot(36.5, 113.7, 4, 1.3); knot(43, 113.9, 3, 1.4); shooter(40, 116.8, "f_stand"); shooter(45.5, 116.5, "f_wait");
  // Handheld cameras follow the play along the sidelines and the end line.
  roamer("f_video", "camera", 6, 119.5, 24, 119.5, -PI / 2, crewLook(), 0.6);
  cart(31.5, 119.5, -PI / 2);
  prop("case_g", 34, 120.2, 0.3, 2);
  knot(16, -15, 2, 2.2); knot(38, -15.5, 2, 2.4);
  shooter(X(-1, 5.5), 93.5); shooter(X(-1, 6.2), 95);
  roamer("f_video", "camera", X(-1, 4.4), 71.5, X(-1, 4.4), 91.5, 0, crewLook(), 0.3);
  roamer("f_video", "camera", X(1, 4.8), 8, X(1, 4.8), 28.5, PI, crewLook(), 0.7);
  roamer("f_video", "camera", X(1, 4.8), 71.5, X(1, 4.8), 92.5, PI, crewLook(), 0.4);
  shooter(X(1, 5.5), 95);
  man("f_help", X(-1, 7.4), 83.6, face(X(-1, 7.4), 83.6, bx, los), crewLook());

  // ---- the chain crew
  const c = chainSpots(snap);
  // `post` ties each to a stick, so setSnap() can move them along the
  // sideline. One down box is kept for every down.
  const c0 = crewSpots(snap);
  [-1, 1, 1].forEach((way, i) => {
    const [x, y] = c0[i];
    if (i === 1) for (let d = 1; d <= 4; d++) prop(`down${d}`, x, y, PI, 2, { keep: true, post: i, down: d, off: d !== c.down });
    else prop("chain", x, y, PI, 2, { keep: true, post: i });
    man(way < 0 ? "k_r" : "k_l", x + CHAINS.behind, y + way * CHAINS.beside, PI, { kind: "chains", n: i * 3 }, { watch: true, post: i });
  });
  // The chain lies ten yards back from the front stick.
  prop("links", ...c0[2], PI, 2, { post: 2 });
  return { props, people, crew: c0, lanes };
}

// Back stick, down box and front stick.
export function crewSpots(snap) {
  const c = chainSpots(snap);
  return [[c.x, c.back], [c.boxX, c.box], [c.x, c.front]];
}
export const crewDown = (snap) => chainSpots(snap).down;
