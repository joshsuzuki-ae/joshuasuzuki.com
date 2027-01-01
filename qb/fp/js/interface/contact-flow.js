import { postPlayTiming, POST_PLAY_TIMING } from "../view.js";

// First Person's flow around a tackle that is played out before the whistle
// (sim/contact.js). Where the picture has him on the ground as the play
// ends, the whistle and the cut to the replay come sooner. Where the fall
// is still drawn after the end, the wait stays as it was.

// Seconds after the play ends. The gap stays under BANNER_MIN
// (hud/live-banner-words.js), so the same banners show as before.
export const DOWNED = {
  tackle: { whistle: 0.2, replay: 0.75 },
  scramble: { whistle: 0.15, replay: 0.4 },
};

export const DRAWN_FALL = {
  // Yards: a drawn chest this low is on its way to the turf.
  chest: 1,
  // Seconds after the end in which a late frame may still show it.
  late: 0.1,
};

// Whether the carrier, as drawn (`players` from picture.draw), is going down.
export function drawnDown(s, players) {
  const T = s && s.tackle;
  const at = T && players && players.get(T.carrier);
  return !!at && !!at.chest && at.chest[2] < DRAWN_FALL.chest;
}

export const wasDowned = (app, s) => !!s && !!s.tackle && app.downed === s.tackle;

// Keeps `app.downed` on the tackle whose fall the picture has shown.
export function seeDowned(app, s, players) {
  if (!s || !s.tackle || app.downed === s.tackle) return;
  const pp = app.postPlay;
  if (s.phase === "dead" && !(pp && pp.state === s && !pp.settled && pp.elapsed <= DRAWN_FALL.late)) return;
  if (!drawnDown(s, players)) return;
  app.downed = s.tackle;
  if (s.phase !== "dead") return;
  const timing = endTiming(s, true);
  if (timing === postPlayTiming(s)) return;
  pp.whistleAt = timing.whistle;
  if (!pp.holdForBanner) pp.replayAt = timing.replay;
}

const TACKLES = new Set([POST_PLAY_TIMING.completeTackle, POST_PLAY_TIMING.intTackle, POST_PLAY_TIMING.runTackle]);

export function endTiming(s, down = false) {
  const was = postPlayTiming(s);
  if (!down || !s || !s.tackle) return was;
  if (TACKLES.has(was)) return DOWNED.tackle;
  return was === POST_PLAY_TIMING.scrambleTackle ? DOWNED.scramble : was;
}

// A scripted kneel or spike is copied from the snap before it. What that
// snap's bodies did isn't part of it.
const SNAP_RECORDS = ["physics", "clock", "dropPlan", "dropPath", "hitches", "hitch", "mesh", "carryOut", "moves", "misses", "breakdowns", "blocks", "tackle", "struggle"];
const MAN_RECORDS = ["kin", "breaks", "brk", "brkIn", "startAt", "cover"];
export function withoutRecords(s) {
  if (!s || s.physics === undefined) return s;
  for (const k of SNAP_RECORDS) delete s[k];
  for (const list of [s.offense, s.defense]) for (const p of list) for (const k of MAN_RECORDS) delete p[k];
  return s;
}
