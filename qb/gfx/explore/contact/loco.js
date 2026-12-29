// Plain clip-driven movement for a man outside contact, used before and
// after a paired exchange. In the game this is the renderer's job.
import { Pose, makeClip, clipPose, blendPose } from "./rig.js";
import { clamp, wrap, smooth } from "./math.js";

export const loadClips = (clips) => Object.fromEntries(Object.values(clips).map((c) => [c.name, makeClip(c)]));

export function createLoco(clips, build, { carry = "", phase = 0, faceFn } = {}) {
  const pose = new Pose(build), from = new Pose(build), cur = new Pose(build);
  const st = { clip: null, t: phase * 2, ph: phase, yaw: null, blend: 1, speed: 0 };
  return {
    pose,
    update(m, dt, force) {
      const raw = Math.hypot(m.vx, m.vy);
      const fresh = st.yaw === null;
      st.speed = fresh ? raw : st.speed + (raw - st.speed) * (1 - Math.exp(-dt * 14));
      const goal = faceFn ? faceFn(m) : m.yaw;
      st.yaw = fresh ? goal : st.yaw + clamp(wrap(goal - st.yaw) * (1 - Math.exp(-dt * 12)), -8 * dt, 8 * dt);
      const sp = st.speed, rel = Math.abs(wrap(Math.atan2(m.vy, m.vx) - st.yaw)), side = wrap(Math.atan2(m.vy, m.vx) - st.yaw) > 0;
      let name = force;
      if (!name) {
        if (sp < 0.5) name = carry === "_hold" ? "qb_set" : "ready";
        else if (rel > 2.2) name = build === "lineman" && sp < 2.6 ? "kick_slide" : "backpedal";
        else if (rel > 1.1) name = side ? "strafe_left" : "strafe_right";
        else name = sp > 7.3 ? "sprint" : sp > 4.6 ? "run" : sp > 2.1 ? "jog" : "walk";
        if (carry && sp >= 0.5 && clips[name]) {
          if (clips[name + carry]) name += carry;
          else if (/walk|run|jog|sprint/.test(name)) name = "jog" + carry;
        }
      }
      if (name !== st.clip) { if (st.clip) { from.copy(pose).shift([-pose.root[0], -pose.root[1], 0]); st.blend = 0; } st.clip = name; }
      const c = clips[name];
      let time;
      if (c.speed > 0) { st.ph += (dt * clamp(sp / (c.speed * pose.k), 0.55, 1.5)) / c.duration; time = (st.ph % 1) * c.duration; }
      else { st.t += dt; time = st.t; }
      clipPose(cur, c, time, [m.x, m.y, 0], st.yaw);
      if (st.blend < 1) {
        st.blend = Math.min(1, st.blend + dt / 0.2);
        const f2 = from.clone().shift([m.x, m.y, 0]);
        blendPose(pose, f2, cur, smooth(st.blend));
      } else pose.copy(cur);
      return pose;
    },
  };
}
