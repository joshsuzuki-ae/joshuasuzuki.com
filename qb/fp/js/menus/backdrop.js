// The camera behind the start menu: a long lens from a spot off the
// offense's shoulder, looking across the formation toward the far end zone.
// It is a still frame. The day and the playbook pick the play, the spot on
// the field and the angle; the lens fits the formation into the open part of
// the hero.
import { createRng } from "../../../js/sim/rng.js";
import { CENTER_X, HASH_LEFT, HASH_RIGHT } from "../../../js/sim/field.js";
import { PLAYBOOKS, DEFAULT_PLAYBOOK, bookPackages } from "../../../js/sim/playbooks.js";
import { dailyNumber } from "../../../js/sim/game.js";
import { alignFormation } from "../../../js/sim/offense.js";

// Yards from the ball: where the camera stands and what it looks at. `fov` is
// the lens it starts from; `reach` is how many yards either side of the ball
// always stay in the open space.
export const SHOT = { from: [5, -19, 2], at: [0, 1, 1.1], fov: 32, reach: 4 };
// The angles a day can take. All look downfield from low behind the offense,
// so the stands and the goalposts rise over the defense. The first four stand
// off the right shoulder, which puts the goalposts in the hero's open sky.
// The last three stand off the left, for deep backfields: the tailback then
// falls to the right, away from the hero's words.
const angle = (x, y, z, fov) => ({ from: [x, y, z], at: [0, 1, 1.1], fov, reach: 4 });
export const SHOTS = [SHOT, angle(7, -18, 1.9, 32), angle(3.5, -21, 2.2, 28), angle(8, -21, 2.3, 30), angle(-5, -21, 2.1, 30), angle(-7.5, -20, 2.2, 30), angle(-6, -23, 2.4, 28)];
const RIGHT = SHOTS.slice(0, 4), LEFT = SHOTS.slice(4);
// Inside the stadium's wall, clear of the benches.
const BOUNDS = { left: -6, right: 59, back: -16, front: 116 };
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const RAD = Math.PI / 180;
const MAN = 2.1; // a standing player, in yards

// The points of the formation that must land in the open part of the screen:
// the backfield and the box up to the linebackers. Receivers spread past the
// edges of that space and deep safeties rise toward the top.
function core(s, bx, by, reach, deep) {
  const pts = [];
  const add = (x, y, top) => {
    const cx = bx + clamp(x - bx, -reach, reach);
    pts.push([cx - 0.5, y, 0], [cx + 0.5, y, 0], [cx, y, top]);
  };
  const offense = Array.isArray(s.offense) ? s.offense : [];
  const defense = Array.isArray(s.defense) ? s.defense : [];
  if (!offense.length) {
    for (const dx of [-reach, 0, reach]) {
      add(bx + dx, by - 1, MAN);
      add(bx + dx * 0.6, by + 5, MAN);
    }
    add(bx, by - 6, MAN);
    return pts;
  }
  for (const p of offense) add(p.x, Math.max(p.y, by - deep), p.pos === "OL" ? 1.5 : MAN);
  for (const p of defense) if (p.y - by < 6.5 && Math.abs(p.x - bx) < reach + 2) add(p.x, p.y, 1.5);
  return pts;
}

// Where points fall on the image plane of a camera at (x, y, z) looking along
// yaw and pitch, as tangents: [left, right, bottom, top].
function extent(pts, x, y, z, yaw, pitch) {
  const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);
  let l = Infinity, r = -Infinity, b = Infinity, t = -Infinity;
  for (const [px, py, pz] of pts) {
    const dx = px - x, dy = py - y, dz = pz - z;
    const ahead = dx * cy + dy * sy;
    const depth = Math.max(0.5, ahead * cp + dz * sp);
    const u = (dx * sy - dy * cy) / depth;
    const v = (dz * cp - ahead * sp) / depth;
    if (u < l) l = u;
    if (u > r) r = u;
    if (v < b) b = v;
    if (v > t) t = v;
  }
  return [l, r, b, t];
}

// Puts `cam` on the shot for the formation in `s`. `aim` moves the formation
// across and down the screen, as shares of its width and height. `part` is
// the share of the screen's width the shot is seen through. `room`, when
// measured, is the open space around `aim` as shares of the screen: { w, h },
// `deep`, the yards of backfield that must fit in it, and `seat`, how far
// down that space the formation stands when there is height to spare (0 to 1).
export function backdropCam(cam, s, aim, aspect = 16 / 9, shot = SHOT, part = 1, room = null) {
  const bx = Number.isFinite(s.ballX) ? s.ballX : s.qb.x;
  const by = s.los;
  const view = Number.isFinite(aspect) && aspect > 0 ? aspect : 16 / 9;
  const share = clamp(Number.isFinite(part) ? part : 1, 0.3, 1);
  const w = room && room.w > 0 ? room.w : share * 0.8;
  const h = room && room.h > 0 ? room.h : 0.3;
  // Near a sideline the camera takes the other shoulder.
  const outside = (k) => bx + shot.from[0] * k < BOUNDS.left + 4 || bx + shot.from[0] * k > BOUNDS.right - 4;
  const flip = outside(1) && !outside(-1) ? -1 : 1;
  // A narrow opening turns the camera more behind the offense and steps it
  // back, so the lens stays moderate.
  const narrow = clamp((0.7 - w * view) / 0.35, 0, 1);
  let ox = shot.from[0] * flip * (1 - 0.4 * narrow);
  let oy = shot.from[1] * (1 + 0.4 * narrow);
  // Backed up near its own goal line, the camera swings wide to keep its distance.
  const far = Math.hypot(ox, oy) || 1;
  if (by + oy < BOUNDS.back) {
    oy = Math.min(-4, BOUNDS.back - by);
    const wide = Math.sqrt(Math.max(0, far * far - oy * oy));
    ox = (ox < 0 ? -1 : 1) * Math.min(wide, Math.abs(ox) + 10);
  }
  const x = clamp(bx + ox, BOUNDS.left, BOUNDS.right);
  const y = clamp(by + oy, BOUNDS.back, BOUNDS.front);
  const z = shot.from[2] * (1 + 0.2 * narrow);
  const tx = bx + shot.at[0] * flip;
  const ty = by + shot.at[1];
  const tz = shot.at[2];

  // A narrow opening holds the middle of the formation, so players stay large.
  const shape = (w * view) / h;
  const reach = (shot.reach || 4) * clamp(shape / 2.4, 0.8, 1.25);
  const pts = core(s, bx, by, reach, (room && room.deep) || 8);
  const ax = 2 * (aim.x || 0);
  const seat = room && room.seat > 0 ? Math.min(1, room.seat) : 0;
  const ay = -2 * (aim.y || 0);

  let yaw = Math.atan2(ty - y, tx - x);
  let pitch = Math.atan2(tz - z, Math.hypot(tx - x, ty - y));
  let half = Math.tan((shot.fov * RAD) / 2);
  for (let i = 0; i < 6; i++) {
    const [l, r, b, t] = extent(pts, x, y, z, yaw, pitch);
    // `w` and `h` are shares of the screen; the plane spans 2 * half.
    const need = Math.max((t - b) / (2 * h), (r - l) / (2 * w * view));
    half = clamp(need, Math.tan(14 * RAD / 2), Math.tan(80 * RAD / 2));
    yaw += Math.atan(ax * half * view - (l + r) / 2);
    // Spare height goes above the defense, to the stands.
    const spare = Math.max(0, h * half - (t - b) / 2);
    pitch -= Math.atan(ay * half - spare * seat - (b + t) / 2);
  }
  cam.x = x;
  cam.y = y;
  cam.z = z;
  cam.yaw = yaw;
  cam.pitch = pitch;
  cam.roll = 0;
  cam.fov = Math.min(80, (2 * Math.atan(half)) / RAD);
  return cam;
}

// A world point on the screen of `cam`, as shares of its width and height.
export function onScreen(cam, aspect, px, py, pz) {
  const cy = Math.cos(cam.yaw), sy = Math.sin(cam.yaw), cp = Math.cos(cam.pitch), sp = Math.sin(cam.pitch);
  const half = Math.tan((cam.fov * RAD) / 2);
  const dx = px - cam.x, dy = py - cam.y, dz = pz - cam.z;
  const ahead = dx * cy + dy * sy;
  const depth = ahead * cp + dz * sp;
  return { x: 0.5 + (dx * sy - dy * cy) / depth / (2 * half * aspect), y: 0.5 - (dz * cp - ahead * sp) / depth / (2 * half), depth };
}

// ------------------------------------------------------------ the day's spot

// Far enough downfield for the goalposts to stand whole behind the defense.
const SPOTS = [60, 68, 54, 57, 72, 64];
const LOOKS = ["cover2", "cover3", "cover4", "cover1", "cover6", "tampa2"];
const SHOWN = new Set(["quick", "dropback", "pa", "rpo"]);

// Which way a formation leans: above 0 when more of its players stand to the
// right of the ball.
function leanOf({ formation, play }) {
  let sum = 0;
  for (const m of alignFormation(formation, 1, CENTER_X, 40, { condensed: !!play.condensed })) {
    const dx = m.x - CENTER_X;
    if (Math.abs(dx) > 3.5) sum += Math.sign(dx);
  }
  return sum;
}

const cache = new Map();
// The passes of a book worth showing, one per formation first, so that
// neighboring days line up differently.
function playsOf(book) {
  if (cache.has(book)) return cache.get(book);
  const plays = PLAYBOOKS[book].plays;
  const all = bookPackages(book)
    .map((pkg) => ({ pkg, i: plays.findIndex((p) => p.concept === pkg.p1 && p.formations[0] === pkg.formation && p.type === pkg.play.type) }))
    .filter(({ pkg, i }) => i >= 0 && SHOWN.has(pkg.play.type) && !pkg.play.motion)
    .map((p) => ({ ...p, lean: leanOf(p.pkg) }));
  const seen = new Set();
  const first = all.filter(({ pkg }) => !seen.has(pkg.formation) && seen.add(pkg.formation));
  const rest = all.filter((p) => !first.includes(p));
  const order = [];
  while (first.length || rest.length) {
    if (first.length) order.push(first.shift());
    if (rest.length) order.push(rest.shift());
  }
  cache.set(book, order);
  return order;
}

const turn = (n, len) => ((n % len) + len) % len;

// Where the formation stands behind the start menu, and which play it lines
// up in. `more` goes to buildScenario beside the playbook. The same day and
// playbook always give the same scene. Its dice are its own: nothing here
// reads the day's Daily snaps.
export function backdropSpot({ dateKey, book, game, centerX } = {}) {
  const id = PLAYBOOKS[book] ? book : DEFAULT_PLAYBOOK;
  const mid = Number.isFinite(centerX) ? centerX : CENTER_X;
  const dice = createRng(`menus-backdrop:${dateKey || ""}:${id}`);
  const seed = dice.int(1000, 1073741823);
  const day = /^\d{4}-\d{2}-\d{2}$/.test(dateKey || "") ? dailyNumber(dateKey) : seed;
  const k = turn(day + createRng(`menus-backdrop:${id}`).int(0, 997), 5040);
  const plays = playsOf(id);
  const pick = plays.length ? plays[turn(k, plays.length)] : null;
  const los = SPOTS[turn(k * 5 + (k >> 2), SPOTS.length)];
  const deepBack = !!pick && !/^gun/.test(pick.pkg.formation);
  const angles = deepBack ? LEFT : RIGHT;
  const shot = angles[turn(k, angles.length)];
  // The hash on the camera's side keeps the goalposts near the middle.
  const near = shot.from[0] > 0 ? HASH_RIGHT : HASH_LEFT;
  const hash = Math.abs(shot.from[0]) > 6 || dice.chance(0.5) ? near - CENTER_X : 0;
  // The heavier side of a lopsided formation goes left, over the open turf
  // above the hero's words.
  const coin = dice.chance(0.5) ? 1 : -1;
  const dir = pick && pick.lean ? -Math.sign(pick.lean) : coin;
  const more = { dir, coverage: LOOKS[dice.int(0, LOOKS.length - 1)] };
  if (pick) more.package = { ...pick.pkg, play: { ...pick.pkg.play } };
  return { seed, at: { down: 1, togo: 10, los, ballX: mid + hash }, more, play: pick ? pick.i : 0, shot };
}
