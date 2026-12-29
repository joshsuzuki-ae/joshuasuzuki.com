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
const near = (a, b) => !!a && !!b && Math.abs(a.left - b.left) + Math.abs(a.right - b.right) + Math.abs(a.top - b.top) + Math.abs(a.bottom - b.bottom) < 0.01;

// ctx: { lead(), scale(), veiled(), page }. page() says what lies over the
// game: { covered: a menu is up, paused: a play is held under it }.
export function createCamera(ctx) {
  const dir = createDirector({ preset: "director" });
  let req = null;
  let owner = "director";
  let play = null;
  let huddle = false;
  let wait = 0;
  let held = null, seen = null, grace = 0;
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
        const first = owner !== "tape";
        owner = "tape";
        shot = "tape";
        easePose(cam, goal, dt, snap || first);
        focus = [cam.lx, cam.ly];
        return cam;
      }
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
      if (fresh || huddle !== !!o.huddle || page.covered || !held) {
        held = seen = safe;
        wait = 0;
      } else if (!near(seen, safe)) {
        seen = safe;
        wait = SETTLE;
      } else if ((wait -= dt) <= 0) held = seen;
      huddle = !!o.huddle;
      const pose = dir.update(state, null, {
        dt, aspect: o.aspect, safe: held, mode, huddle, routes: o.routes,
        scale: ctx.scale(state), lead: ctx.lead(), veiled: ctx.veiled(), cut: fresh,
      });
      cutNow = false;
      shot = pose.shot;
      focus = pose.focus;
      return copyPose(cam, pose);
    },
  };
}
