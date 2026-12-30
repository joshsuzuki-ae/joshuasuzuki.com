// From the live film camera into a replay held on the play's last moment.
// After the whistle the players carry on a few yards past where the tape
// has them. When the camera glides on from that same shot, putting them
// back would be a jump, so while that first hold lasts the world goes on
// drawing them as they were. The tape takes over, with a cut, once it moves
// off that moment or another camera is chosen. Where the camera itself cuts
// to the replay, the players go with that cut. The replay's timeline and
// interface are as ever.
import { handLoop } from "./handover.js";
import { createMarkHold } from "./hold-mark.js";

// Whether the replay still rests on its opening hold.
const resting = (lp, frames) => !!lp && lp.hold > 0 && lp.i >= frames.length - 1;

const gliding = new WeakSet();
// Whether `view` is gliding from the live film camera into the replay.
export const glidesIn = (view) => gliding.has(view);
// For the camera that moves `view`.
export function markGlide(view, on) {
  if (on) gliding.add(view);
  else gliding.delete(view);
}

// The broadcast angle plays the aftermath again when the tape runs out
// (replay-after.js). `pace` is then { t }: the seconds of it shown so far,
// which the world's clock follows, so pausing and half speed reach the
// players.
const paces = new WeakMap();
export function paceAfter(lp, pace) {
  if (pace) paces.set(lp, pace);
  else paces.delete(lp);
}

export function createCarryOn() {
  let watched = null; // the snap whose aftermath the live film camera is showing
  let of = null; // the snap whose aftermath is carried on
  let loop = null; // the replay it is carried on through (null while the play is graded)
  let cut = null; // what the next drawn frame is told of a cut
  let drawn = null; // the time the world was last drawn at
  let pace = null; // the broadcast angle's aftermath, if one is showing
  let paced = null; // { pace, from }: where the world's clock stood as it began
  const mark = createMarkHold();
  let begun = null; // the snap whose whistle has been seen

  function follow(s, app, sky, glides) {
    const lp = app.loopReplay || null;
    pace = (lp && paces.get(lp)) || null;
    const waits = !lp && !!app.gradeWait && app.gradeWait.state === s;
    const open = sky && !app.replay && s.phase === "dead" && (waits || resting(lp, app.frames));
    if (of) {
      if (s === of && open && (!loop || lp === loop)) {
        loop = lp;
        return;
      }
      cut = s === of && (lp || app.replay) ? true : null;
      of = loop = null;
    } else if (watched === s && !app.postPlay && open && glides) {
      of = s;
      loop = lp;
      cut = false;
    }
    watched = app.postPlay && app.postPlay.state === s && sky ? s : null;
  }

  return {
    // Once a frame, after the camera is placed. `app` is the game's state
    // (postPlay, loopReplay, gradeWait, frames, replay). `sky` is whether
    // the film camera is the one chosen, `glides` whether it is gliding in
    // from where the live one was.
    frame(s, app, sky, glides) {
      handLoop(s, app);
      follow(s, app, sky, glides);
      const live = !!app.postPlay && app.postPlay.state === s;
      const begins = live && begun !== s;
      if (live) begun = s;
      // Kept for as long as that aftermath is drawn, and off for the tape.
      mark.frame(s, begins && sky, !pace && !app.replay && (!app.loopReplay || !!of));
    },
    // Whether the aftermath of `s` is to be drawn. The world knows it by the
    // snap's own state object, so that is what has to be drawn.
    holds: (s) => !!of && s === of,
    // Whether players move on past the tape's end, here or in the broadcast
    // angle, where they go on after its camera has stopped.
    onward: (s) => (!!of && s === of) || !!pace,
    // The time to draw the next frame at. Paused, the players stand still
    // with the replay. Leaving always cuts, so the clock may then catch up.
    clock(now) {
      if (pace) {
        if (!paced || paced.pace !== pace) paced = { pace, from: now - pace.t * 1000 };
        drawn = paced.from + pace.t * 1000;
        return drawn;
      }
      paced = null;
      if (!(of && loop && loop.paused && drawn !== null)) drawn = now;
      return drawn;
    },
    // The cut to draw the next frame with, given the one the game asked for.
    cut(asked) {
      const c = cut === null ? asked : cut;
      cut = null;
      return c;
    },
  };
}
