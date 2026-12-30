// Where everything stands. Each club sets out its bench area its own way;
// people gather in uneven groups around it and turn to the play.
import { FIELD_WIDTH, CENTER_X, dice } from "../render/shared.js";
import { BENCHES, CHAINS, TEAM_AREA, chainSpots } from "../../js/gameday/sideline.js";

const PI = Math.PI;
const X = (side, off) => (side < 0 ? -off : FIELD_WIDTH + off);
const toField = (side) => (side < 0 ? 0 : PI);
const RACK = [0, 1, 2].flatMap((r) => [0, 1, 2, 3].map((c) => [0, -0.75 + c * 0.5, 0.42 + r * 0.5]));
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

// Roughly what each prop covers: [middle x, middle y, half x, half y].
const FOOT = {
  bench: [-0.05, 0, 0.35, 3.65], hydration: [0, 0, 0.44, 1.14], chest: [0, 0, 0.27, 0.49], trashbin: [0, 0, 0.35, 0.35],
  fan: [-0.1, 0, 0.57, 0.75], techtent: [0, 0, 0.41, 0.84], rack: [0, 0, 0.31, 1.08], balls: [0, 0, 0.36, 0.52],
  trunk_a: [0, 0, 0.4, 0.72], trunk_b: [0, 0, 0.37, 0.45], duffel: [0, 0, 0.21, 0.44], cartons: [0, 0.31, 0.27, 0.61],
  foldchair: [0, 0, 0.26, 0.23], bike: [0, 0, 0.62, 0.31], medtent: [0, 0, 1.5, 1.7], shelter: [0, 0, 1.5, 1.8],
  bottles: [0, 0, 0.11, 0.16], medcart: [0, 0, 0.67, 1.35], reel: [-1.47, 0.22, 1.74, 0.6], tripodcam: [0, 0, 0.9, 0.54],
  camcart: [0.29, 0, 1.2, 1.4], case_g: [0, 0, 0.25, 0.35], bag: [0, 0, 0.2, 0.23], lenscase: [0, 0, 0.13, 0.33], stool: [0, 0, 0.24, 0.24],
};

// Equipment in pieces that fit between and behind the benches:
// [prop, yards off the sideline, y from the piece's middle, turn, lift].
// Between benches, 4.7 yards wide.
const GAPS = [
  { kit: [["hydration", 9.5, -0.4], ["chest", 10.6, 1.5, 0.25], ["trashbin", 11.0, -1.7], ["cartons", 11.7, -0.4, 0.1]], men: [["p_drink", 8.75, 1.6, 2.2]] },
  { kit: [["hydration", 9.6, 0.6], ["chest", 9.3, -1.5, -0.2], ["trashbin", 10.8, -1.9], ["techtent", 11.5, 0.5]], men: [["staff", 10.65, 0.7, PI]] },
  { kit: [["rack", 11.5, 0.6], ["balls", 10.2, -1.5, 0.4], ["foldchair", 10.4, 1.7, 0.5], ["duffel", 9.2, 0.2, 0.6]], men: [["talk", 9.0, -1.2]] },
  { kit: [["fan", 10.0, -0.9, 0.3], ["chest", 9.2, 1.3, 0.3], ["cartons", 11.6, -0.6, -0.1], ["trashbin", 11.2, 1.8]], men: [["p_drink", 10.2, 1.2, -1.4]] },
];
// Behind a bench, 7 yards long.
const BACKS = [
  { kit: [["trunk_a", 11.8, -2.6, 0.05], ["case", 11.8, -2.4, -0.2, 0.97], ["trunk_b", 11.8, -1.1, -0.1], ["trunk_a", 11.8, 1.6, -0.06], ["stack", 11.8, 1.3, 0.4, 0.97], ["duffel", 10.2, -0.8, 0.5]], men: [["staff", 10.5, 1.8]] },
  { kit: [["techtent", 11.5, 1.0], ["rack", 11.6, -2.2], ["foldchair", 11.5, 2.9, -0.4]], men: [["staff", 10.6, 0.8, PI]] },
  { kit: [["trunk_b", 11.8, -2.4, 0.1], ["balls", 11.5, 0.2, 0.3], ["trunk_a", 11.8, 2.6], ["case", 11.8, 2.4, 0.3, 0.97], ["duffel", 10.3, -1.5, -0.4]], men: [["player", 10.5, 1.2]] },
  { kit: [["cartons", 11.7, -2.6, 0.1], ["trunk_a", 11.8, 0.2, 0.08], ["stack", 11.8, 0.4, -0.3, 0.97], ["foldchair", 10.9, 2.6, 0.6], ["duffel", 10.3, -1.2, 1.2]], men: [["talk", 10.5, -2.6]] },
  { kit: [["techtent", 11.5, 1.0], ["trunk_b", 11.8, -2.2, 0.1], ["foldchair", 11.5, 2.9, -0.4]], men: [["staff", 10.6, 0.8, PI]] },
];
// Beyond the benches, in the home side's frame.
const ENDS = [
  ["bike", 11.0, 69.6, 0.9], ["bike", 11.6, 71.6, 1.2], ["medtent", 10.6, 75.4], ["duffel", 8.7, 77.0, 1.3],
  ["shelter", 10.7, 29.2], ["chest", 10.0, 26.6, 0.4],
];

// Who stands how. `big` for linemen, `small` for the rest.
const POOLS = {
  big: ["p_stand2", "p_cross2", "p_lean3", "p_pads2", "p_crown2", "p_wide", "p_wide2", "p_bare3", "p_bare6", "p_bare9", "p_carry2", "p_bare4"],
  small: ["p_stand", "p_hips", "p_hips2", "p_cross", "p_front", "p_lean", "p_lean2", "p_pads", "p_crown", "p_back", "p_back2", "p_chin", "p_ready", "p_bare2", "p_bare5", "p_bare7", "p_bare8", "p_carry", "p_carry3", "p_bare"],
  low: ["p_kneel", "p_kneel2", "p_kneel4", "p_knees", "p_knees3"],
  lowBig: ["p_kneel3", "p_knees2", "p_ready2"],
  keen: ["p_clap", "p_clap3", "p_point"],
  keenBig: ["p_clap2"],
  talk: ["p_talk", "p_talk3", "p_talk2"],
  sit: ["p_sit", "p_sit2", "p_sit3", "p_sit4", "p_sit5", "p_sit6", "p_sit7", "p_sit8", "p_sit10", "p_sit11", "p_sit9"],
  coach: ["c_cross", "c_chin", "c_headset", "c_point", "c_back", "c_ear", "c_ear2", "c_lean", "c_cross2", "c_cross3", "c_hips2", "c_chin2", "c_front", "c_hips"],
  pace: ["c_nod", "c_hips", "c_back", "c_front", "c_cross2"],
  staff: ["s_front", "s_cross", "s_pocket", "s_stand", "s_hips", "s_cross2", "s_hips2", "s_lean", "s_back"],
  kneel: ["f_kneel", "f_kneel2", "f_kneel3", "f_kneel4", "f_kneel6", "f_kneel7", "f_kneel8", "f_kneel9", "f_squat"],
  stool: ["f_stool", "f_stool2", "f_stool3"],
  rest: ["f_kneel5", "f_check2"],
  half: ["f_up2", "f_up3", "f_stand2"],
  tall: ["f_stand", "f_up", "f_wait", "f_wait2", "f_check"],
};
// Which body a figure is built on, so neighbors differ.
const BODY = {};
for (const [b, list] of [
  ["a", "p_stand p_cross p_kneel p_front p_bare2 p_drink p_sit3 p_sit4 p_hips2 p_lean p_crown p_back2 p_chin p_ready p_knees3 p_kneel4 p_talk3 p_clap3 p_lunge p_bare8 p_sit9 p_sit11"],
  ["b", "p_stand2 p_cross2 p_bare3 p_sit2 p_clap2 p_bare4 p_lean3 p_pads2 p_crown2 p_wide p_wide2 p_ready2 p_knees2 p_kneel3 p_talk2 p_bare6 p_bare9 p_carry2 p_sit6 p_sit8"],
  ["c", "p_hips p_knees p_talk p_bare p_sit p_clap p_sit5 p_bare5 p_lean2 p_pads p_back p_kneel2 p_point p_bare7 p_carry p_carry3 p_sit7 p_sit10"],
  ["d", "c_nod c_point c_sheet2 c_ear c_cross2"], ["e", "c_cross c_sheet c_back c_ear2 c_hips2"], ["f", "c_chin c_headset c_hips c_lean c_talk2 c_front"], ["g", "c_clip c_talk c_cross3 c_chin2"],
  ["h", "s_front s_bottle s_sit s_hips s_cross2 s_talk"], ["i", "s_cross s_clip s_hips2 s_lean"], ["j", "s_pocket s_stand s_back f_help"],
  ["k", "f_kneel f_kneel5 f_wait f_kneel6 f_stool f_stool3 f_check f_check2 f_wait2"], ["l", "f_kneel2 f_kneel3 f_stand f_kneel7 f_kneel9 f_squat f_up f_up2 f_up3 f_stand2"], ["m", "f_kneel4 f_kneel8 f_stool2"],
]) for (const n of list.split(" ")) BODY[n] = b;
const BARE = /^p_(bare|carry|drink|talk3|kneel4|sit$|sit3|sit4|sit5|sit8|sit10|sit11)/;

// How far the middle of someone keeps from the path of a walker, or of a
// camera cart: room for both bodies and a stride's worth of air.
export function roomFor(l, fig = "") {
  const low = /lunge/.test(fig) ? 0.6 : /sit/.test(fig) ? 0.55 : /kneel|knees|squat|stool|ready|point|talk/.test(fig) ? 0.3 : 0;
  return (l.wide || 1.4) + low;
}

// `clubs`: { seeds: [home, away], weather } to set each side out its own way.
export function layout(snap, rnd, clubs = {}) {
  const props = [], people = [];
  let R = rnd;
  const pick = (a) => a[Math.floor(R() * a.length)];
  const jit = (a) => (R() - 0.5) * 2 * a;
  const shuffle = (a) => { const o = a.slice(); for (let i = o.length - 1; i > 0; i--) { const j = Math.floor(R() * (i + 1)); [o[i], o[j]] = [o[j], o[i]]; } return o; };
  // Draws from a pool without repeating until it runs out, and avoids the
  // body drawn last.
  const deck = (pool) => {
    let left = [], last = "";
    return (ok) => {
      if (!left.length) left = shuffle(pool);
      let i = left.findIndex((n) => BODY[n] !== BODY[last] && (!ok || ok(n)));
      if (i < 0) i = left.findIndex((n) => !ok || ok(n));
      if (i < 0) { left = shuffle(pool); i = Math.max(0, left.findIndex((n) => !ok || ok(n))); }
      return (last = left.splice(i, 1)[0]);
    };
  };
  const los = clamp(snap.los, 0, 100), bx = snap.ballX ?? CENTER_X;
  const base = Math.floor(rnd() * 1e9), seeds = clubs.seeds || [base, base + 977], cold = clubs.weather === "snow";
  const prop = (name, x, y, yaw, team = 0, o = {}) => { const p = { name, x, y, yaw, z: 0, team, ...o }; props.push(p); return p; };
  // A spot given in the frame of something already placed.
  const rel = (p, fx, fy) => [p.x + Math.cos(p.yaw) * fx - Math.sin(p.yaw) * fy, p.y + Math.sin(p.yaw) * fx + Math.cos(p.yaw) * fy];
  const on = (p, name, fx, fy, z, turn = 0, o) => prop(name, ...rel(p, fx, fy), p.yaw + turn, p.team, { z, ...o });
  const man = (fig, x, y, yaw, look, o = {}) => { const p = { fig, x, y, yaw, z: 0, k: 1, look, seed: R(), ...o }; people.push(p); return p; };
  const lanes = [];
  const offLane = (l, x, y) => { const u = clamp((x - l.x) * l.dx + (y - l.y) * l.dy, 0, l.len); return Math.hypot(l.x + l.dx * u - x, l.y + l.dy * u - y); };
  const clearOf = (x, y, r = 0, fig = "") => lanes.every((l) => offLane(l, x, y) >= Math.max(r, roomFor(l, fig)));
  // How far a spot is from the nearest equipment.
  const offKit = (x, y) => {
    let d = 9;
    for (const p of props) {
      const F = FOOT[p.name];
      if (!F || p.z || Math.abs(p.x - x) > 6 || Math.abs(p.y - y) > 6) continue;
      const c = Math.cos(p.yaw), s = Math.sin(p.yaw), dx = x - p.x, dy = y - p.y;
      const u = Math.max(0, Math.abs(c * dx + s * dy - F[0]) - F[2]), v = Math.max(0, Math.abs(c * dy - s * dx - F[1]) - F[3]);
      d = Math.min(d, Math.hypot(u, v));
    }
    return d;
  };
  const free = (x, y, r, kit = 0.4, fig = "") => clearOf(x, y, 0, fig) && !people.some((p) => !p.z && Math.hypot(p.x - x, p.y - y) < r + (p.room || 0)) && offKit(x, y) >= kit;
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

  // Handheld cameras follow the play along the sidelines and the end line.
  // Their stretches are kept clear before anyone else is placed.
  const crewLook = () => ({ kind: "media", n: Math.floor(R() * 1000) });
  roamer("f_video", "camera", 6, 119.5, 24, 119.5, -PI / 2, crewLook(), 0.6);
  roamer("f_video", "camera", X(-1, 3.9), 72, X(-1, 3.9), 90, 0, crewLook(), 0.3);
  roamer("f_video", "camera", X(1, 4.8), 8, X(1, 4.8), 28.5, PI, crewLook(), 0.7);
  roamer("f_video", "camera", X(1, 4.6), 71.5, X(1, 4.6), 90, PI, crewLook(), 0.4);

  // Camera carts roll along tracks of their own beyond the team areas,
  // where the quarterback sees them.
  const track = (side, off, y0, y1) => { const l = { role: "cart", x: X(side, off), y: y0, dx: 0, dy: 1, len: y1 - y0, face: toField(side), wide: 2.3, s: 0 }; lanes.push(l); return l; };
  const tracks = [track(-1, 7.2, 75, 99), track(1, 7.9, 82, 101)];

  let homeGap = -1;
  for (const side of [-1, 1]) {
    const team = side < 0 ? 0 : 1, fwd = toField(side);
    R = dice((seeds[team] ^ (team * 0x9e3779b1)) >>> 0);
    // The visitors' area is mirrored so the two sides differ.
    const Y = (y) => (side < 0 ? y : 100 - y), T = (t) => (side < 0 ? t : -t);
    const at = (name, off, y, turn = 0, z = 0, o) => prop(name, X(side, off), y, fwd + turn, team, { z, ...o });
    // Partly turned toward the ball.
    const watch = (x, y, k = 0.55) => { const a = Math.atan2((los + 3 - y) * k, Math.abs(CENTER_X - x)); return fwd - side * a + jit(0.28); };
    const look = (kind, n = 0) => ({ kind, team, n: n || 20 + Math.floor(R() * 1000) });
    const size = (fig) => (BODY[fig] === "b" ? 0.99 + R() * 0.05 : BODY[fig] === "a" || BODY[fig] === "c" ? 0.95 + R() * 0.07 : 0.96 + R() * 0.06);
    const stand = (fig, off, y, kind = "player", yaw, o, r = 1.0) => {
      const x = X(side, off);
      if (!o?.force && !free(x, y, r, 0.4, fig)) return null;
      return man(fig, x, y, yaw ?? watch(x, y), look(kind), { k: size(fig), watch: true, ...o });
    };
    // The nearest free spot to one wanted.
    const near = (fig, off, y, kind, yaw, o, r = 1.0, reach = 3) => {
      for (let k = 0; k < 60; k++) {
        const a = k * 2.4, d = (reach * k) / 60;
        const m = stand(fig, clamp(off + Math.cos(a) * d * 0.6, 3.6, 12.2), y + Math.sin(a) * d, kind, yaw, o, r);
        if (m) return m;
      }
      return null;
    };
    const D = {};
    for (const k in POOLS) D[k] = deck(POOLS[k]);

    const front = Math.max(TEAM_AREA.front, 2.7) + (side === CHAINS.side ? 0.8 : 0);
    const hc = clamp(los - 1, TEAM_AREA.from + 4, TEAM_AREA.to - 4);
    const lead = side < 0 ? "c_sheet" : "c_sheet2";
    // Stretches kept clear for those who walk: the head coach along the
    // front and an assistant behind one end.
    const lane = (fig, role, off, y0, y1, kind, at, o, n) => roamer(fig, role, X(side, off), y0, X(side, off), y1, fwd, look(kind, n), at, o);
    lane(lead, "coach", front, 31, 69, "coach", (hc - 31) / 38, {}, 10 + team * 3);
    const a0 = (side < 0 ? 54 : 35) + R() * 5;
    lane(D.pace(), "pace", front + 1.5, a0, a0 + 9, "coach", 0.4, {}, 12 + team * 3);
    // Staff walk before one bench, well clear of seated players' feet; a
    // player loosens up past the end of the area, which leaves the rest of
    // the depth for groups to gather in.
    const turnAt = Math.floor(R() * 3), by = BENCHES[turnAt].y + jit(1.5);
    lane(side < 0 ? "s_bottle" : pick(["s_stand", "s_bottle", "s_hips"]), "drift", BENCHES[turnAt].off - 2.1, by - 4.5, by + 4.5, "staff", 0.3 + R() * 0.4);
    const drifter = pick(["p_bare", "p_stand", "p_hips", "p_pads", "p_carry2"]);
    const [d0, d1] = side < 0 ? [13, 27] : [6, 19.5];
    lane(drifter, "drift", side < 0 ? 6.2 : 6.6, d0, d1, "player", 0.3 + R() * 0.4, { k: size(drifter) });

    // ---- equipment
    const put = (name, off, y, turn = 0, z = 0) => {
      if (cold && name === "fan") return null;
      const p = at(name, off, y, turn, z);
      if (name === "rack") RACK.forEach(([fx, fy, fz], i) => { if (R() < 0.6) man("helmet", ...rel(p, fx, fy), p.yaw + jit(0.4), look("player"), { z: fz }); });
      return p;
    };
    for (const [name, off, y, turn = 0, z = 0] of ENDS) {
      if (name === "duffel" && (R() < 0.4 || side < 0)) continue;
      const p = put(name, off, Y(y), T(turn), z);
      if (name === "bike" && y < 70) man("p_bike", p.x, p.y, p.yaw, look("player"));
    }
    at("medcart", 11.2, Y(22.5), side < 0 ? 0.03 : PI - 0.04);
    const spots = [];
    const piece = (M, y) => {
      const flip = R() < 0.5 ? 1 : -1;
      for (const [name, off, dy, turn = 0, z = 0] of M.kit) {
        if (name === "duffel" && R() < 0.25) continue;
        const p = put(name, off, y + dy * flip, turn * flip, z);
        if (name === "foldchair" && R() < 0.7) man("s_sit", p.x, p.y, p.yaw, look("staff"), { watch: true });
      }
      for (const [who, off, dy, turn] of M.men) spots.push([who, off, y + dy * flip, turn === undefined ? undefined : fwd + turn * flip]);
    };
    // Water in one gap, something else in the other; the visitors choose otherwise.
    let g0 = Math.floor(R() * 2);
    if (team && g0 === homeGap) g0 = 1 - g0;
    if (!team) homeGap = g0;
    const gaps = shuffle([GAPS[g0], GAPS[2 + Math.floor(R() * 2)]]);
    piece(gaps[0], (BENCHES[0].y + BENCHES[1].y) / 2);
    piece(gaps[1], (BENCHES[1].y + BENCHES[2].y) / 2);
    // One rack and one video station a side.
    const plain = shuffle([BACKS[0], BACKS[2], BACKS[3]]);
    const backs = shuffle(g0 === 1 ? plain : [gaps.includes(GAPS[2]) ? BACKS[4] : BACKS[1], ...plain.slice(0, 2)]);
    BENCHES.forEach((b, i) => piece(backs[i], b.y));
    if (!cold && !gaps.includes(GAPS[3])) put("fan", 9.7, Y(67.3), T(-0.3));
    if (R() < 0.7) put("fan", 9.8, Y(32.8), T(0.25));
    else put("chest", 9.6, Y(33), T(0.3));
    if (R() < 0.6) put("bottles", 8.75, Y(66.6), R() * 3);

    // ---- benches
    BENCHES.forEach((b, bi) => {
      const p = at("bench", b.off, b.y);
      // One bench is busy, another nearly empty.
      // The staff member walks before the emptiest.
      const fill = [0.45, 0.9, 0.65][(bi + 3 - turnAt) % 3];
      let seated = 0, u = -3.0 + R() * (fill > 0.8 ? 0.5 : 1.6), run = 1 + Math.floor(R() * 3.4), prev = null;
      while (u < 3.05 && seated < [3, 5, 4][(bi + 3 - turnAt) % 3]) {
        seated++;
        const fig = D.sit((n) => (n !== "p_sit9" || (run === 1 && u < 2.4)) && (n !== "p_sit7" || bi !== turnAt));
        const sprawl = fig === "p_sit9";
        const m = man(fig, ...rel(p, 0.02 + jit(0.03), u), p.yaw + jit(sprawl ? 0.08 : 0.25), look("player"), { watch: true });
        // Two sitting together lean toward each other.
        if (prev && R() < 0.5) { prev.yaw = p.yaw + 0.3; m.yaw = p.yaw - 0.3; }
        prev = m;
        if (--run <= 0) {
          let gap = (fill > 0.8 ? 1.6 : 2.1) + R() * (fill > 0.8 ? 0.8 : fill > 0.6 ? 1.4 : 2.4) + (sprawl ? 0.4 : 0);
          if (u + 1.4 < 3.3 && R() < 0.75) {
            const h = sprawl ? 1.3 : 0.95;
            man("helmet", ...rel(p, 0.02, u + h), p.yaw + jit(1.2), look("player"), { z: 0.525 });
            gap = Math.max(gap, h + 0.85);
          }
          u += gap; run = 1 + Math.floor(R() * (fill > 0.8 ? 3.5 : 2.6)); prev = null;
        } else u += 0.95 + R() * 0.35;
      }
      if (R() < 0.8) on(p, "drape", -0.345, (R() < 0.5 ? -1 : 1) * (2.6 + R() * 0.7), 1.068, 0, { small: true });
      if (R() < 0.7) on(p, "one_bottle", 0.6, jit(3), 0, 0, { small: true });
    });

    // ---- coaches just behind the head coach's stretch
    const lo = front + 1.4, hi = 7.75, line = Math.max(lo + 0.1, 4.4); // players keep behind the dashed line
    const flip = hc > 50 ? -1 : 1;
    const coachAt = (fig, d, deep, i, o) => {
      const want = clamp(hc + d * flip, TEAM_AREA.from + 1, TEAM_AREA.to - 1), off = lo + 0.1 + deep, x = X(side, off);
      let y = want;
      for (let k = 0; k < 200; k++) {
        y = want + (k % 2 ? 1 : -1) * Math.ceil(k / 2) * 0.4;
        if (y > TEAM_AREA.from + 0.5 && y < TEAM_AREA.to - 0.5 && free(x, y, 1.2, 0.4, fig)) break;
      }
      return stand(fig, off, y, "coach", undefined, { force: true, look: look("coach", 10 + i + team * 3), ...o });
    };
    const avoid = (n) => BODY[n] !== BODY[lead];
    coachAt(D.coach(avoid), 1.6 + R(), 0, 1, { pivot: true });
    coachAt(D.coach(), -6 - R() * 5, 0.2 + R() * 0.5, 3, { pivot: true });
    coachAt(R() < 0.5 ? "c_clip" : D.coach(), 11 + R() * 6, 0.4 + R() * 0.8, 4, { watch: false });

    // ---- conversations: two or three turned in on each other
    const huddle = (off, y, who, reach = 4) => {
      for (let k = 0; k < 50; k++) {
        const a = k * 2.4, d = (reach * k) / 50, cx = X(side, clamp(off + Math.cos(a) * d * 0.5, lo + 0.4, 11.8)), cy = y + Math.sin(a) * d;
        const turn = R() * 6.28, rad = who.length > 2 ? 0.72 : 0.6;
        const P = who.map((_, i) => { const t = turn + (i * 2 * PI) / who.length; return [cx + Math.cos(t) * rad, cy + Math.sin(t) * rad]; });
        if (!P.every(([x, yy], i) => free(x, yy, 1.0, 0.4, who[i][0]) && Math.max(-x, x - FIELD_WIDTH) >= lo)) continue;
        P.forEach(([x, yy], i) => man(who[i][0], x, yy, face(x, yy, cx, cy) + jit(0.15), look(who[i][1]), { k: size(who[i][0]) }));
        return true;
      }
      return false;
    };
    const listener = () => D.small((n) => n !== "p_ready");
    const talkers = [[pick(["c_talk", "c_talk2"]), "coach"], [listener(), "player"], ...(R() < 0.6 ? [[D.big(), "player"]] : [])];

    // ---- people among the equipment
    for (const [who, off, y, yaw] of spots) {
      if (who === "talk") huddle(off, y, [R() < 0.5 ? ["s_talk", "staff"] : [D.talk(), "player"], [D.big(), "player"]], 2.5);
      else if (who === "staff") near(D.staff(), off, y, "staff", yaw, yaw === undefined ? undefined : { watch: false }, 1, 2);
      else if (who === "player") near(D.small((f) => BARE.test(f)), off, y, "player", undefined, undefined, 1, 2);
      else near(who, off, y, "player", yaw, { watch: false }, 1, 2);
    }
    stand("s_clip", 8.6, Y(30.4), "staff", fwd + jit(0.5), { force: true });
    near(D.staff(), side < 0 ? 10.4 : 8.4, Y(side < 0 ? 79 : 74.4), "staff", undefined, undefined, 1, 2);
    near(D.staff(), 10.6, Y(22 + 3.2), "staff", undefined, undefined, 1, 2.5);

    // ---- reserve players: a crowd near the ball, a few smaller knots and
    // loners further off, with open turf between.
    let pivots = side < 0 ? 3 : 2;
    const taken = [];
    const room = (y, w) => taken.every(([c, v]) => Math.abs(c - y) > v + w);
    const group = (gy, n, big, setback, w) => {
      const pool = big ? D.big : D.small, lean = clamp((los - gy) / 25, -1, 1);
      const shape = R();
      taken.push([gy, w]);
      let k = 0;
      for (let tries = 0; k < n && tries < n * 25; tries++) {
        const a = (tries < n * 12 ? (R() + R() - 1) : jit(1)) * (w + tries * 0.01);
        // A clump, an arc or a slant toward the ball.
        const bend = shape < 0.35 ? ((a * a) / (w * w + 0.5)) * 1.2 : shape < 0.7 ? -a * lean * 0.35 : 0;
        const d = k < 2 && n > 2 ? R() * 0.5 : R() * Math.min(3, 1.2 + n * 0.4);
        const off = clamp(line + setback + d + bend, line, hi), y = clamp(gy + a, TEAM_AREA.from + 0.3, TEAM_AREA.to - 0.3);
        const low = d < 0.7 && R() < 0.45;
        const fig = low ? (big ? D.lowBig() : D.low()) : k === 1 && n > 3 && R() < 0.8 ? (big ? D.keenBig() : D.keen()) : pool((f) => d > 0.8 || !BARE.test(f));
        const pivot = !low && pivots > 0 && k < 3 && n > 2 && (k === 0 || R() < 0.5) && !/carry|bare$|bare4/.test(fig);
        if (stand(fig, off, y, "player", watch(X(side, off), y, 0.4 + R() * 0.6), pivot ? { pivot: true } : undefined, low ? 1.1 : 0.92)) {
          k++;
          if (pivot) pivots--;
        }
      }
    };
    const spotFor = (w, gap) => {
      let best = 50, far = -1e9;
      for (let i = 0; i < 40; i++) {
        const y = TEAM_AREA.from + 1.5 + w * 0.6 + R() * (37 - w * 1.2);
        if (room(y, w + gap)) return y;
        const f = Math.min(...taken.map(([c, v]) => Math.abs(c - y) - v));
        if (f > far) { far = f; best = y; }
      }
      return best;
    };
    // The crowd stands off to one side of the head coach, clear of the
    // pacing assistant.
    let main = clamp(hc + flip * (6 + R() * 3), 35, 65);
    if (main > a0 - 3 && main < a0 + 12) main = clamp(main < a0 + 4.5 ? a0 - 4 : a0 + 13, 35, 65);
    const bigMain = R() < 0.3;
    group(main, 6 + Math.floor(R() * 2), bigMain, 0, 2.6);
    const second = spotFor(2, 5);
    group(second, 4 + Math.floor(R() * 2), !bigMain, 0.3 + R() * 0.8, 2);
    const hy = spotFor(1.2, 3);
    taken.push([hy, 1.2]);
    if (!huddle(6.4, hy, talkers, 3)) huddle(6.4, 50, talkers, 18);
    group(spotFor(1.3, 3.5), 2 + Math.floor(R() * 2), R() < 0.4, R() * 1.6, 1.3);
    const hy2 = spotFor(1, 3);
    taken.push([hy2, 1]);
    huddle(6.6, hy2, [[D.talk(), "player"], [listener(), "player"]], 3);
    group(spotFor(0.5, 2.5), 1, R() < 0.4, R() * 2, 0.5);
    group(spotFor(1.2, 1), side < 0 ? 2 : 4, R() < 0.4, 0.4 + R(), 1.6);
    // A couple more stand in the gaps between the benches.
    for (let i = 0; i < 2; i++) {
      const y = (BENCHES[i].y + BENCHES[i + 1].y) / 2 + jit(1.5);
      near(pick([D.small, D.big])((f) => BARE.test(f) || R() < 0.3), 9.4, y, "player", undefined, undefined, 1, 2.5);
    }

    // A kicker and a receiver stretch past the end of the bench area.
    const wy = (side < 0 ? 19 : 12) + jit(3), woff = side < 0 ? 8.2 : 9.2;
    near("p_lunge", woff, wy, "player", fwd + T(1.3 + jit(0.4)), { room: 0.5 }, 1.4, 4);
    near(pick(["p_knees", "p_knees3", "p_ready"]), woff + 0.8, wy + T(3.4), "player", fwd + T(-0.8 + jit(0.5)), undefined, 1.2, 4);

  }
  R = dice((seeds[0] ^ seeds[1] ^ 0x2545f491) >>> 0);

  // ---- broadcast cameras
  const tripod = (x, y) => {
    const p = prop("tripodcam", x, y, face(x, y, bx, los + 8), 2);
    man("f_oper", ...rel(p, -1.22, 0), p.yaw, crewLook());
    prop("case_g", ...rel(p, -0.4, 1.2), p.yaw + 0.4, 2);
    prop("coil", ...rel(p, -0.6, -1.0), 0, 2, { small: true });
    return p;
  };
  const cart = (x, y, yaw, track = null) => {
    const p = prop("camcart", x, y, yaw, 2, { track });
    man("f_oper", ...rel(p, -0.64, -0.2), yaw, crewLook(), { z: 0.53, rides: track && p });
    return p;
  };
  for (const l of tracks) cart(l.x, l.y, l.face, l);
  tripod(X(-1, 7.5), 105); tripod(X(1, 7.5), 106.5);

  cart(31.5, 119.5, -PI / 2);
  prop("case_g", 34, 120.2, 0.3, 2);

  // ---- photographers, in knots of one to five: low in front, taller behind
  const P = {};
  for (const k of ["kneel", "stool", "rest", "half", "tall"]) P[k] = deck(POOLS[k]);
  const gear = (m, back, aside) => {
    const [x, y] = rel(m, -back, aside);
    if (clearOf(x, y, 1.3) && offKit(x, y) > 0.4 && !people.some((p) => p !== m && Math.hypot(p.x - x, p.y - y) < 0.85)) prop(pick(["bag", "lenscase", "bag", "lenscase"]), x, y, R() * 6, 2, { small: true });
  };
  const shooter = (x, y, fig, yaw) => {
    if (!free(x, y, 0.98, 0.4, fig)) return null;
    const m = man(fig, x, y, yaw ?? face(x, y, bx, los + 6) + jit(0.12), crewLook());
    if (fig.startsWith("f_stool")) prop("stool", ...rel(m, -0.08, 0), m.yaw + jit(0.5), 2, { small: true });
    if (R() < 0.4) gear(m, R() < 0.5 ? 1.0 + R() * 0.4 : 0.3, (R() < 0.5 ? -1 : 1) * (0.6 + R() * 0.4));
    return m;
  };
  // `back` is the way away from the field. A knot fills a short front row
  // first; the rest crowd in behind, in the gaps and higher up.
  const knot = (x, y, n, back) => {
    const ax = -back[1], ay = back[0], slant = jit(0.25), gap = 1.12 + R() * 0.2;
    const front = n <= 2 ? (n === 2 && R() < 0.5 ? 1 : n) : Math.ceil(n * 0.55);
    const mid = n - front > 2 ? n - front - 1 : n - front;
    let stools = n > 3 ? 2 : 1;
    const seat = (odds) => { if (stools && R() < odds) { stools--; return P.stool(); } return null; };
    const shift = (R() < 0.5 ? -1 : 1) * gap * 0.5;
    for (let i = 0; i < n; i++) {
      const row = i < front ? 0 : i < front + mid ? 1 : 2;
      const k = row === 0 ? i : row === 1 ? i - front : i - front - mid, of = row === 0 ? front : row === 1 ? mid : n - front - mid;
      const fig = row === 0 ? (R() < 0.1 ? P.rest() : seat(0.2) || P.kneel())
        : row === 1 ? seat(0.45) || (R() < 0.45 ? P.kneel() : P.half()) : P.tall();
      // Half a place over wherever that leaves someone squarely behind another.
      const over = (front - of) % 2 ? jit(0.1) : shift;
      const along = (k - (of - 1) / 2) * gap + (row === 0 ? 0 : row === 1 ? over : over - shift) + jit(0.08);
      const d = row * (1.05 + R() * 0.25) + jit(0.15) + along * slant + 0.3;
      for (let t = 0; t < 12; t++) {
        const aa = along + (t % 2 ? 1 : -1) * Math.ceil(t / 2) * 0.25, dd = Math.max(-0.3, d + (t >> 2) * 0.35);
        if (shooter(x + ax * aa + back[0] * dd, y + ay * aa + back[1] * dd, fig)) break;
      }
    }
  };
  // Spreads `total` photographers unevenly over a stretch of an end line.
  const line = (x0, x1, y, total, way) => {
    const sizes = [];
    for (let left = total; left > 0;) {
      const n = Math.min(left, !sizes.length && total > 5 ? 4 + Math.floor(R() * 2) : pick([1, 2, 2, 3, 3]));
      sizes.push(n); left -= n;
    }
    const order = shuffle(sizes), wide = (n) => Math.ceil(n * 0.55) * 1.2 + 0.6;
    const used = order.reduce((s, n) => s + wide(n), 0), slack = Math.max(0, x1 - x0 - used);
    const cuts = [R() * 1.2, ...order.map((_, i) => (i < order.length - 1 ? 0.5 + R() * R() * 2 : R() * 1.2))], sum = cuts.reduce((s, c) => s + c, 0);
    let x = x0 + (slack * cuts[0]) / sum;
    order.forEach((n, i) => {
      knot(x + wide(n) / 2, y + way * R() * 0.9, n, [0, way]);
      x += wide(n) + (slack * cuts[i + 1]) / sum;
    });
  };
  // The far end line faces the gameplay camera, so it is the busier one.
  line(5.5, 23.5, 113.4, 9, 1);
  line(30, 48, 113.4, 8, 1);
  // Two waiting further back, talking, side by side as the field sees them.
  const chat = (x, y) => {
    const a = jit(0.5) + (R() < 0.5 ? PI : 0), A = [x - Math.cos(a) * 0.7, y - Math.sin(a) * 0.7], B = [x + Math.cos(a) * 0.7, y + Math.sin(a) * 0.7];
    if (!free(...A, 1) || !free(...B, 1)) return;
    shooter(...A, "f_check", face(...A, ...B)); shooter(...B, "f_wait2", face(...B, ...A) + 0.3);
  };
  const cx = R() < 0.5 ? 10 + R() * 12 : 36 + R() * 10;
  chat(cx, 117.8);
  // One stands well back with a long lens, clear of the pair.
  const lx = 8 + R() * 14;
  shooter(Math.abs(lx - cx) < 4 ? (cx > 15 ? cx - 5 : cx + 5) : lx, 117.4 + R() * 0.8, pick(["f_stand", "f_up"]));
  line(12, 22, -14.6, 2, -1); line(32, 43, -14.8, 2, -1);
  knot(X(-1, 3.4), 95.5 + jit(1), 2, [-1, 0]);
  knot(X(1, 4.0), 95.5 + jit(1), 1 + (R() < 0.5 ? 1 : 0), [1, 0]);
  knot(X(-1, 5.2), 6 + jit(1.5), 1, [-1, 0]);
  man("f_help", X(-1, 10.6), 86, face(X(-1, 10.6), 86, bx, los), crewLook());
  prop("case_g", X(-1, 11), 87.4, 0.3, 2);

  // Whatever still crowds a path cuts that path short.
  for (const p of people) {
    const l = p.lane;
    if (!l) continue;
    const n = Math.ceil(l.len / 0.25), step = l.len / n;
    const crowd = people.filter((o) => o !== p && !o.lane && !o.z && offLane(l, o.x, o.y) < roomFor(l, o.fig) - 0.01);
    let best = [0, -1], from = 0;
    for (let i = 0; i <= n + 1; i++) {
      const x = l.x + l.dx * i * step, y = l.y + l.dy * i * step;
      if (i <= n && offKit(x, y) >= 0.9 && !crowd.some((o) => Math.hypot(o.x - x, o.y - y) < roomFor(l, o.fig) - 0.01)) continue;
      if (i - 1 - from > best[1] - best[0]) best = [from, i - 1];
      from = i + 1;
    }
    if (best[1] - best[0] === n || best[1] < 0) continue;
    const s0 = best[0] * step;
    l.x += l.dx * s0; l.y += l.dy * s0; l.len = Math.max(0.01, (best[1] - best[0]) * step); l.s = clamp(l.s - s0, 0, l.len);
    p.x = l.x + l.dx * l.s; p.y = l.y + l.dy * l.s;
  }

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
