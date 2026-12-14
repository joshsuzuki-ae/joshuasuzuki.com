// Who is on the sidelines, and where: each team's coaches and the players
// not in the game along its own sideline, some on the benches behind them,
// and on the far side the chain crew, with the sticks ten yards apart and
// the down marker at the ball. No three.js here: stadium.js draws what this
// says, and tests read it.
//
// Field yards, as everywhere: x across (0 and FIELD_WIDTH are the
// sidelines), y downfield, the offense going toward higher y. The home
// team has the sideline at x = 0, the visitors the other, and the chain
// crew works in front of the visitors.
import { FIELD_WIDTH } from "../sim/field.js";
import { basePose, buildOf } from "./rig.js";

// The team area: between the 30s, from `front` to `back` yards off the
// sideline. The benches stand along its back.
export const TEAM_AREA = { from: 30, to: 70, front: 2.6, back: 9.6 };
// Each bench: where its middle is along the field, and how long it is.
export const BENCHES = [38, 50, 62].map((y) => ({ y, long: 7.2, off: 9 }));
// The chain crew: how far off the sideline the sticks stand, how much
// nearer the field the down marker does (on first and ten it is level with
// the back stick), and where each man stands from what he holds: that far
// behind it, and that far along the field to one side of it.
export const CHAINS = { off: 2, nearer: 0.7, behind: 0.4, beside: 0.34, side: 1 };

// Standing, in his own space ([forward, right, up] from his feet): each is
// a change to a man standing easy.
const STANCES = {
  easy: {},
  hips: { hands: [[0.05, -0.2, 1.06], [0.05, 0.2, 1.06]] },
  crossed: { pitch: 0.02, hands: [[0.21, 0.07, 1.27], [0.21, -0.07, 1.22]] },
  // Bent over with his hands on his knees, watching.
  knees: { pelvisZ: 0.9, pelvisF: -0.1, pitch: 0.72, headPitch: -0.5, feet: [[0, -0.2, 0.085], [0, 0.2, 0.085]], hands: [[0.24, -0.17, 0.55], [0.24, 0.17, 0.55]] },
  // On one knee.
  kneel: { pelvisZ: 0.6, pitch: 0.12, feet: [[0.3, -0.15, 0.085], [-0.34, 0.13, 0.1]], hands: [[0.3, -0.16, 0.62], [0.08, 0.26, 0.56]] },
  // Sitting on a bench.
  sit: { pelvisZ: 0.56, pelvisF: -0.04, pitch: 0.3, feet: [[0.4, -0.15, 0.085], [0.4, 0.15, 0.085]], hands: [[0.3, -0.15, 0.66], [0.3, 0.15, 0.66]] },
  // Sitting back with his arms along the bench.
  sitBack: { pelvisZ: 0.56, pelvisF: -0.02, pitch: -0.08, feet: [[0.46, -0.2, 0.085], [0.5, 0.18, 0.085]], hands: [[-0.02, -0.42, 0.8], [0.26, 0.16, 0.66]] },
  // A coach: a play sheet up in front of his mouth, an arm out pointing,
  // a hand to his headset.
  sheet: { hands: [[0.24, -0.02, 1.47], [0.05, 0.22, 1.04]] },
  point: { twist: 0.2, hands: [[0.52, -0.2, 1.42], [0.05, 0.22, 1.04]] },
  headset: { hands: [[0.08, -0.2, 1.62], [0.21, -0.05, 1.22]] },
  // A stick held upright a little in front of him and to one side: in his
  // right hand, and in his left.
  stickRight: { hands: [[0.06, -0.3, 0.98], [0.38, 0.33, 1.18]] },
  stickLeft: { hands: [[0.38, -0.33, 1.18], [0.06, 0.3, 0.98]] },
};
// After its own team scores or takes the ball away, a sideline is on its
// feet with its arms up: both, one fist, or clapping over its head. Each
// man starts between `starts` seconds after the whistle (a man sitting, a
// little later), takes `rises` seconds to get his arms there, and pumps
// them `pumps` yards up and down between `beats` times a second. The men
// bent over or on a knee stand up; the men on the benches stay sitting.
// The chain crew are at work.
const CHEERS = [
  { pitch: -0.02, headPitch: -0.12, hands: [[0.1, -0.36, 2.0], [0.1, 0.36, 2.0]] },
  { twist: 0.14, headPitch: -0.08, hands: [[0.2, -0.3, 1.96], [0.05, 0.22, 1.06]] },
  { headPitch: -0.06, hands: [[0.26, -0.06, 1.86], [0.26, 0.06, 1.86]] },
];
export const CHEER = { starts: [0.15, 1.1], sits: 0.4, rises: 0.35, pumps: 0.09, beats: [1.7, 2.5] };
const PLAYERS = ["easy", "hips", "crossed", "easy", "knees", "hips", "easy", "crossed"];
const POSITIONS = ["WR", "OL", "LB", "CB", "QB", "DL", "RB", "TE", "S", "EDGE"];
// The nearest two of them stand (yards).
const APART = 0.8;
const KHAKI = "#b6a57e";
const SLATE = "#2b2f37";

function stance(name, yaw = 0) {
  const pose = { ...basePose(), pitch: 0.04, feet: [[0.02, -0.15, 0.085], [-0.02, 0.15, 0.085]], ...STANCES[name], headYaw: yaw };
  pose.stance = name;
  return pose;
}

// How bright a color is, 0 to 1.
function bright(hex) {
  const n = parseInt(String(hex).replace("#", ""), 16);
  return (((n >> 16) & 255) * 0.299 + ((n >> 8) & 255) * 0.587 + (n & 255) * 0.114) / 255;
}

const mixed = (a, b, k) => a + (b - a) * k;
const ease = (k) => k * k * (3 - 2 * k);

// The same people with one sideline reacting: `side` is -1 for the home
// sideline (x = 0) or 1 for the visitors', `since` the seconds since the
// whistle. Returns a list like sidelinePeople's (the people who are not
// reacting are the same objects).
export function cheering(people, side, since) {
  const id = `side${side}`;
  return people.map((it, n) => {
    if (it.role === "chains" || !it.p.id.startsWith(id)) return it;
    const seated = it.role === "seated";
    // (His own start, beat and way of doing it, the same every time.)
    const h = ((n * 2654435761) >>> 0) / 4294967296;
    const g = ((n * 40503 + 977) % 251) / 251;
    const t = since - mixed(CHEER.starts[0], CHEER.starts[1], h) - (seated ? CHEER.sits : 0);
    if (t <= 0) return it;
    const k = ease(Math.min(1, t / CHEER.rises));
    const to = CHEERS[it.role === "coach" ? 1 + (n % 2) : n % 3];
    const from = it.pose;
    const pump = CHEER.pumps * k * Math.sin(t * Math.PI * 2 * mixed(CHEER.beats[0], CHEER.beats[1], g));
    const pose = { ...from };
    for (const key of ["pitch", "twist", "headPitch"]) pose[key] = mixed(from[key] || 0, to[key] ?? (from[key] || 0), k);
    pose.hands = from.hands.map((p, i) => [mixed(p[0], to.hands[i][0], k), mixed(p[1], to.hands[i][1], k), mixed(p[2], to.hands[i][2], k) + (to.hands[i][2] > 1.5 ? pump : 0)]);
    // (Up off his knee, or from over his knees.)
    if (!seated && (from.stance === "kneel" || from.stance === "knees")) {
      const up = stance("easy", from.headYaw);
      for (const key of ["pelvisZ", "pelvisF"]) pose[key] = mixed(from[key], up[key], k);
      pose.pitch = mixed(from.pitch, to.pitch ?? up.pitch, k);
      pose.feet = from.feet.map((p, i) => p.map((v, j) => mixed(v, up.feet[i][j], k)));
    }
    return { ...it, pose };
  });
}

// Where the sticks and the down marker stand for a snap: the marker at the
// ball, the front stick at the line to gain and the back one ten yards
// behind it (goal to go, the front stick is on the goal line).
// snap: { los, togo, down }.
export function chainSpots(snap) {
  const los = Math.max(0, Math.min(100, snap.los));
  const front = Math.max(10, Math.min(100, los + (snap.togo || 10)));
  return { x: FIELD_WIDTH + CHAINS.off, boxX: FIELD_WIDTH + CHAINS.off - CHAINS.nearer, back: front - 10, front, box: los, down: Math.max(1, Math.min(4, snap.down || 1)) };
}

// Everyone on the sidelines, as the players are given to the picture:
// [{ p, uni, pose, head, build, role }]. head: "cap" (a coach, the chain
// crew) or "bare" (a player with his helmet off); nothing is a helmet.
// role: "coach", "player", "seated" or "chains".
// theme: the game's (offense and defense uniforms, home and away colors,
// road); snap: { los, togo, down }.
export function sidelinePeople(theme, snap) {
  let seed = 77;
  const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0), seed / 4294967296);
  const pick = (list) => list[Math.floor(rnd() * list.length)];
  const list = [];
  const homeUni = theme.road ? theme.defense : theme.offense;
  const awayUni = theme.road ? theme.offense : theme.defense;
  const los = Math.max(0, Math.min(100, snap.los));
  for (const side of [-1, 1]) {
    const uni = side < 0 ? homeUni : awayUni;
    const colors = side < 0 ? theme.home : theme.away;
    const edge = side < 0 ? 0 : FIELD_WIDTH;
    // (Facing the field from this sideline.)
    const toField = side < 0 ? 0 : Math.PI;
    // (The visitors stand behind the chain crew.)
    const front = TEAM_AREA.front + (side === CHAINS.side ? 1.3 : 0);
    // How far a man at y turns his head to watch the ball.
    const watch = (y) => Math.max(-0.7, Math.min(0.7, ((los - y) / 14) * side));
    const add = (role, i, x, y, facing, pose, extra = {}) => {
      const pos = extra.pos || pick(POSITIONS);
      // (Nobody stands on anybody: a man who would moves along a step.)
      for (let tries = 0; tries < 5 && list.some((it) => Math.hypot(it.p.x - (edge + side * x), it.p.y - y) < APART); tries++) y += APART;
      const p = { id: `side${side}${role}${i}`, side: side < 0 ? "O" : "D", pos, x: edge + side * x, y, vx: 0, vy: 0, facing, num: 0, down: 0 };
      const b = { ...buildOf(p, extra.uni || uni), ...(extra.build || {}) };
      b.h *= 0.97 + rnd() * 0.07;
      list.push({ p, uni: extra.uni || uni, pose, head: extra.head, build: b, role });
    };
    // The coaches, in the team's colors: the head coach level with the ball
    // at the front of the area, the others along it.
    const polo = bright(colors.primary) > 0.12 ? colors.primary : colors.secondary;
    const coach = { jersey: polo, trim: colors.secondary, pants: side < 0 ? KHAKI : SLATE, socks: side < 0 ? KHAKI : SLATE, shoe: "#e9e9e9", cap: bright(colors.secondary) > 0.85 ? polo : colors.secondary, helmet: polo, mask: polo, stripe: polo };
    const at = Math.max(TEAM_AREA.from + 3, Math.min(TEAM_AREA.to - 3, los - 1));
    const staff = [["crossed", 0, 0], ["sheet", 2.6, 0.5], ["headset", -3.1, 0.3], ["point", 7.4, 0.9], ["hips", -8.2, 1.2]];
    staff.forEach(([name, along, deep], i) => {
      const y = Math.max(TEAM_AREA.from + 1, Math.min(TEAM_AREA.to - 1, at + along + (rnd() - 0.5)));
      add("coach", i, front + deep + rnd() * 0.5, y, toField + (rnd() - 0.5) * 0.3, stance(name, watch(y)), { head: "cap", uni: coach, pos: "QB", build: { w: 0.8 + rnd() * 0.12, d: 0.92 + rnd() * 0.22, limb: 0.9 } });
    });
    // The players not in the game: in twos and threes along the area, most
    // watching, some turned to each other, a few with their helmets off.
    for (let g = 0, y = TEAM_AREA.from + 1.5; g < 5; g++) {
      const n = 1 + Math.floor(rnd() * 3);
      const deep = front + 1.5 + rnd() * 2.3;
      for (let k = 0; k < n; k++) {
        const talks = n > 1 && rnd() < 0.4;
        const name = k === 0 && g % 3 === 1 ? "kneel" : pick(PLAYERS);
        const facing = toField + (talks ? (k === 0 ? 1 : -1) * -side * (0.7 + rnd() * 0.5) : (rnd() - 0.5) * 0.8);
        const look = (talks ? 0 : watch(y)) + (rnd() - 0.5) * 0.3;
        add("player", `${g}${k}`, deep + (name === "kneel" ? -1.2 : 0) + (rnd() - 0.5) * 0.5, y + k * (0.85 + rnd() * 0.25), facing, stance(name, look), { head: rnd() < 0.3 ? "bare" : undefined });
      }
      y += n * 0.95 + 3.4 + rnd() * 4;
      if (y > TEAM_AREA.to - 2) break;
    }
    // And on the benches.
    for (const bench of BENCHES) {
      const n = 1 + Math.floor(rnd() * 2);
      for (let k = 0; k < n; k++) {
        const y = bench.y + (rnd() - 0.5) * (bench.long - 1.4);
        if (list.some((it) => it.role === "seated" && it.p.x === edge + side * (bench.off - 0.12) && Math.abs(it.p.y - y) < APART)) continue;
        add("seated", `${bench.y}${k}`, bench.off - 0.12, y, toField + (rnd() - 0.5) * 0.25, stance(rnd() < 0.6 ? "sit" : "sitBack", (rnd() - 0.5) * 0.9), { head: rnd() < 0.6 ? "bare" : undefined });
      }
    }
  }
  // The chain crew, in front of the visitors: a man on each stick and one
  // on the down marker, in black and white.
  const spots = chainSpots(snap);
  const crew = { jersey: "#ececec", trim: "#17191d", pants: "#17191d", socks: "#17191d", shoe: "#17191d", cap: "#17191d", helmet: "#17191d", mask: "#17191d", stripe: "#17191d" };
  // (Facing the field, upfield is to his right. The man on the back stick
  // stands behind it and the other two beyond theirs, so on first and ten
  // the two at the ball are not on one spot.)
  [[spots.x, spots.back, -1], [spots.boxX, spots.box, 1], [spots.x, spots.front, 1]].forEach(([x, y, way], i) => {
    const p = { id: `chains${i}`, side: "D", pos: "QB", x: x + CHAINS.behind, y: y + way * CHAINS.beside, vx: 0, vy: 0, facing: Math.PI, num: 0, down: 0 };
    list.push({ p, uni: crew, pose: stance(way < 0 ? "stickRight" : "stickLeft", Math.max(-0.7, Math.min(0.7, (los - p.y) / 14))), head: "cap", build: { ...buildOf(p), w: 0.84, d: 1 + (i % 2) * 0.2, limb: 0.92 }, role: "chains" });
  });
  return list;
}
