// Puts a shipped player's drawn joints on the contact rig, so metrics.js can
// score them. Joints keep their drawn places (bone lengths therefore differ
// from the rig's); trunk bones and the head sit where the rig would have
// them around the same hips, shoulders and head middle.
import { run } from "../../harness.js";
import { RIG, HEAD_AT, PALM_AT } from "./neutral.mjs";
import { add, sub, mul, mix, norm, cross, len, between, frameYX, qm, qi, qrot } from "./vec.mjs";

// Contact rig: parent of each bone.
const PARENT = [-1, 0, 1, 2, 3, 4, 5, 4, 7, 8, 9, 10, 1, 12, 13, 14, 7, 4, 17, 18, 19, 20, 1, 22, 23, 24, 17, 20];
const frame = (ax) => frameYX(ax.up, cross(ax.up, ax.fwd));

export function toRig(template, S) {
  const P = template.clone(), k = P.k;
  const rest = [[0, 0, 0]];
  for (let i = 1; i < 28; i++) rest[i] = add(rest[PARENT[i]], P.off(i));
  const put = (i, anchor, anchorRest) => { P.p[i] = add(anchor, qrot(P.q[i], sub(rest[i], anchorRest))); };
  const b = S.bones, hips = S.trunk[0][0], sh = S.trunk[1][0]
  const hipsR = [0, rest[12][1], rest[12][2]], shR = [0, rest[8][1], rest[8][2]];
  P.q[1] = frame(S.axes.pelvis); put(1, hips, hipsR);
  P.q[4] = frame(S.axes.spine_03); put(4, sh, shR);
  ["spine_01", "spine_02"].forEach((n, m) => {
    const i = 2 + m, u = (rest[i][1] - hipsR[1]) / (shR[1] - hipsR[1]);
    P.q[i] = frame(S.axes[n]); put(i, mix(hips, sh, u), mix(hipsR, shR, u));
  });
  P.q[5] = frame(S.axes.neck_01); P.place(5);
  P.q[6] = frame(S.axes.Head); put(6, S.head, add(rest[6], mul(HEAD_AT, k)));
  ["l", "r"].forEach((s, n) => {
    const r = RIG[n], g = (x) => b[`${x}_${s}`];
    P.q[r.sh - 1] = P.q[16 + n * 10] = P.q[4]; P.place(r.sh - 1); P.place(16 + n * 10);
    // The hand is swung from the chest's frame to follow the drawn forearm.
    const swing = (c, q, to) => qm(between(norm(qrot(q, P.off(c))), norm(to)), q);
    P.q[r.wr] = swing(r.fg, P.q[4], sub(S.palms[n], g("lowerarm")));
    P.q[r.fg] = P.q[r.wr];
    P.p[r.sh] = g("upperarm"); P.p[r.el] = g("lowerarm"); P.p[r.wr] = sub(S.palms[n], qrot(P.q[r.wr], mul(PALM_AT[n], k))); P.place(r.fg);
    P.p[r.hp] = g("thigh"); P.p[r.kn] = g("calf"); P.p[r.ft] = g("foot");
    P.q[r.ft] = P.q[r.ft + 1] = frame(S.axes[`foot_${s}`]); P.place(r.ft + 1);
    for (const [a, c, base, hinge] of [[r.sh, r.el, P.q[4], null], [r.hp, r.kn, P.q[1], [1, 0, 0]]]) {
      const u0 = norm(P.off(a + 1)), l0 = norm(P.off(a + 2)), h0 = hinge || norm(cross(u0, l0));
      const U = norm(sub(P.p[a + 1], P.p[a])), V = norm(sub(P.p[c + 1], P.p[c]));
      let H = cross(U, V);
      if (len(H) < 0.15) H = qrot(base, h0);
      P.q[a] = qm(frameYX(U, H), qi(frameYX(u0, h0))); P.q[c] = qm(frameYX(V, H), qi(frameYX(l0, h0)));
    }
  });
  P.q[27] = P.q[20]; P.place(27);
  const f = qrot(P.q[1], [0, 0, 1]);
  P.root = [P.p[1][0], P.p[1][1], 0]; P.yaw = Math.atan2(f[1], f[0]); P.p[0] = P.root.slice();
  return P;
}

// Scores given poses with the harness's own measure, by playing them back
// through it as if they were an approach.
function playback(sc, frames, clips) {
  const seq = frames.filter((f) => f.i >= sc.start && f.inside);
  return run(sc, () => {
    let n = 0;
    const core = {
      blendIn: 0, blendOut: 1e6, holdOut: 1e6, poses: seq[0].poses, done: false,
      step() { core.poses = seq[n].poses.map((p) => p.clone()); if (++n >= seq.length) core.done = true; },
    };
    return core;
  }, clips);
}
const SAME = ["coreMax", "coreDeep", "limbMax", "limbDeep", "floor", "touch", "drift"];
// True when playing a run back gives the numbers the run itself gave.
export function playbackWorks(sc, r, clips) {
  try {
    const back = playback(sc, r.frames, clips).stats;
    return SAME.every((k) => Math.abs((back[k] ?? 0) - (r.stats[k] ?? 0)) < 1e-6);
  } catch { return false; }
}
// Left out: cost is the playback's own; pops would count the cut in from the
// harness's run-up; twist and slide hang on rough bone turns and guessed feet.
export function mapped(sc, frames, template, clips) {
  const out = frames.filter((f) => f.inside).map((f) => ({ ...f, poses: f.skins.map((S, k) => toRig(template[k], S)) }));
  const { ms, msFirst, msP95, pops, popMax, popWorst, jerk, twist, slide, ...stats } = playback(sc, out, clips).stats;
  return stats;
}
