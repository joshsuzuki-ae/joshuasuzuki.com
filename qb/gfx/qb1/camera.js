import { cameraGoal as rigGoal, easePose } from "../../js/gameday/rigs.js";
import { createDirector } from "../camera/director.js";

// QB1's camera on the new renderer, behind the two calls look.js makes:
// goal() only notes what was asked and ease() moves the camera on by one
// frame. Play is filmed by the director (../camera/director.js). The teach
// tape keeps today's framing (rigs.js), which exists to explain.

const POSE = ["x", "y", "z", "lx", "ly", "lz", "fov"];

export function copyPose(cam, pose) {
  for (const k of POSE) cam[k] = pose[k];
  return cam;
}

// Leaves the camera some room whatever the graphics cover.
export function roomy(r) {
  let { left, right, top, bottom } = r;
  left = Math.min(Math.max(left, 0), 0.7);
  right = Math.min(Math.max(right, left + 0.28), 1);
  top = Math.min(Math.max(top, 0), 0.4);
  bottom = Math.min(Math.max(bottom, top + 0.28), 1);
  return { left, right, top, bottom };
}

// Seconds a changed safe area must stand before the shot follows it, so
// graphics passing through do not tug at the camera.
export const SETTLE = 0.25;
// Seconds after the offense reaches the line in which the shot takes a
// changed layout at once: the panels are rebuilt a frame or two late.
export const ARRIVING = 0.4;

// The room expected at the line before any has been seen at this size, from
// the room in the huddle. The side panel closes then. Under the play sit the
// dock (about 108 px, as the top bar takes 54) and the host's padding; big
// screens draw the bars 1.3 times larger (gameday.css).
export function lineGuess(r, w, h) {
  const z = w >= 1600 && h >= 900 ? 1.3 : 1;
  const side = Math.min(r.left, 1 - r.right);
  const top = r.top > 0.3 ? (20 + 54 * z) / h : r.top;
  return roomy({ left: side, right: 1 - side, top, bottom: 1 - (22 + 108 * z) / h });
}
const near = (a, b) => !!a && !!b && Math.abs(a.left - b.left) + Math.abs(a.right - b.right) + Math.abs(a.top - b.top) + Math.abs(a.bottom - b.bottom) < 0.01;

// ctx: { lead(), scale(), veiled(), page }. page() says what lies over the
// game: { covered: a menu is up, paused: a play is held under it }.
// Optional: walk(state) gives { k, seconds, routes } while the offense walks
// up from the huddle, and size() gives the stage's [w, h].
export function createCamera(ctx) {
  const dir = createDirector({ preset: "director" });
  let req = null;
  let owner = "director";
  let play = null;
  let huddle = false;
  let wait = 0;
  let held = null, seen = null, grace = 0;
  let untold = false;
  let arriving = 0, walk = null, atLine = null, learn = false;
  let focus = [26.67, 50];
  let shot = "";
  let cutNow = true;

  return {
    shot: () => shot,
    focus: () => focus,
    owner: () => owner,
    cut() { cutNow = true; },
    // Another camera (the directed replay) has the next frames.
    take(name, at) {
      owner = name;
      if (at) focus = at;
    },
    goal(mode, state, shotAsked) {
      req = { mode, state, shot: shotAsked };
      return shotAsked.replay ? rigGoal(mode, state, shotAsked) : dir.pose;
    },
    ease(cam, goal, dt, snap) {
      if (!req || !req.state) return cam;
      const { mode, state, shot: o } = req;
      if (o.replay) {
        // The host learns what the tape shows a frame after it starts, so
        // the shot is placed again then, while the wipe still covers it.
        const first = owner !== "tape";
        const told = untold && !!state.tape;
        untold = first && !state.tape;
        owner = "tape";
        shot = "tape";
        easePose(cam, goal, dt, snap || first || told);
        focus = [cam.lx, cam.ly];
        return cam;
      }
      untold = false;
      const page = ctx.page();
      let fresh = cutNow || play !== state.offense || owner !== "director";
      // A play held under the pause menu keeps both its shot and the
      // director's place in the move it was making.
      if (page.paused && !fresh) return cam;
      const safe = roomy(o.safe);
      // A snap's layout may be written just after its camera was placed.
      grace -= dt;
      if (fresh) grace = 0.15;
      else if (grace > 0 && state.phase === "presnap" && !near(held, safe)) fresh = true;
      if (fresh) {
        play = state.offense;
        owner = "director";
      }
      const left = !fresh && huddle && !o.huddle && state.phase === "presnap";
      arriving = fresh || state.phase !== "presnap" || o.huddle ? 0 : left ? ARRIVING : Math.max(0, arriving - dt);
      learn = (learn || left) && !fresh && !o.huddle && state.phase === "presnap";
      const [w, h] = ctx.size ? ctx.size() : [0, 0];
      const sizeKey = `${w}x${h}`;
      let routes = o.routes, take = safe, walking = null;
      const up = o.huddle && ctx.walk && h ? ctx.walk(state) : null;
      if (up) {
        if (!walk || walk.size !== sizeKey) walk = { size: sizeKey, safe: atLine && atLine.size === sizeKey ? atLine.safe : lineGuess(o.safe, w, h), routes: up.routes || null };
        walking = { k: up.k, seconds: up.seconds, safe: walk.safe, routes: walk.routes };
      } else if (left && walk && walk.size === sizeKey && near(safe, held)) {
        // This frame still has the huddle's layout.
        take = walk.safe;
        routes = walk.routes;
      }
      if (!up) walk = null;
      if (fresh || arriving > 0 || huddle !== !!o.huddle || page.covered || !held) {
        held = seen = take;
        wait = 0;
      } else if (!near(seen, safe)) {
        seen = safe;
        // A panel opening down the side after the whistle is the result card.
        const opens = state.phase === "dead" && safe.right - safe.left < held.right - held.left - 0.1;
        wait = opens ? 0 : SETTLE;
        if (opens) held = seen;
      } else if ((wait -= dt) <= 0) held = seen;
      if (learn && arriving === 0) {
        learn = false;
        if (!page.covered && !o.holdBottom) atLine = { size: sizeKey, safe: held };
      }
      huddle = !!o.huddle;
      const pose = dir.update(state, null, {
        dt, aspect: o.aspect, safe: held, mode, huddle, routes, walk: walking,
        scale: ctx.scale(state), lead: ctx.lead(), veiled: ctx.veiled(), cut: fresh,
      });
      cutNow = false;
      shot = pose.shot;
      focus = pose.focus;
      return copyPose(cam, pose);
    },
  };
}
