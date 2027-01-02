// How the defense and the receivers answer a quarterback the player steers
// under setup.freeScramble. Every hook is called only once state.free exists.
//
// Nothing here acts while he only steps around the pocket. The defense wakes
// (`state.free.def.awake`) when he breaks out of it, attacks the line or
// leaves the pocket, and from then on:
//   rush      each rusher reads it after a beat, sheds his block sooner, the
//             outside man on the side he goes keeps contain, the rest pursue
//             on angles and close down a quarterback who flees or circles
//   coverage  zone defenders drift with him and match the receivers in his
//             vision, man defenders plaster theirs; the nearest second-level
//             defenders trigger when he attacks the line (state.free.threat)
//   boots and screens  the nearest defenders come down at once to meet him
//   receivers each takes a spot in his vision and works to it
//
// state.free.def holds what the defense knows; `men[id]` and `drill[id]`
// what each defender and receiver is doing. All of it is plain data.
import { clamp, lerp, angleDiff, pointSegment } from "./geom.js";
import { hypot, atan2, sin, cos } from "./math.js";
import { oldSteer as steer, oldBrake as brake, speedOf, delayedState, oldLegs } from "./players.js";
import { FIELD_WIDTH, END_LINE_OPP, END_LINE_OWN } from "./field.js";
import { steer as bodySteer, moveDir as bodyMove, brake as bodyBrake } from "./players.js";
import { POCKET, shedOff } from "./pocket.js";
import { CONTACT, missed } from "./contact.js";
import { COVER } from "./cover-move.js";
import { overTop, jarred } from "./solid-scramble.js";

export const DEFEND = {
  // Waking up inside the pocket: at this pace or faster, and this far from
  // where he began, he is breaking for the edge (yards off the ball),
  // charging the line (yards behind it) or bailing (yards behind his drop).
  // Or he has covered this much ground in all.
  wakeSpeed: 4.2,
  wake: 1.6,
  wakeOut: 2.4,
  wakeUp: 4,
  wakeBack: 1.8,
  wakeBail: 4, // yards straight back from where he began, at a run
  wakePath: 11,
  charge: 3, // yards behind the line inside which a committed run at it wakes them at once
  chargeSpeed: 3.2,
  // At any pace they read where he is and where he is going: once his own
  // feet have taken him this far that way, pauses included, and the spot
  // `look` yards along his heading (plus `lookTime` seconds of his pace) is
  // this far off the ball, this near the line or this far behind his drop.
  look: 0.6,
  lookTime: 0.1,
  lookMin: 1, // yd/s under which he has no heading
  lookWay: 0.4, // share of his heading that must point that way
  driftOut: 4,
  driftOutGain: 2.5,
  driftUp: 2.6,
  driftUpGain: 2.6,
  driftBack: 3.3,
  driftBackGain: 2.4,
  driftNear: 1.6, // yards behind the line inside which any climb at it wakes them
  // Under pressure, a step one way and a committed run back the other
  // wakes them sooner than a straight break would.
  fakeStep: 0.6, // yards the first step must cover
  fakeFor: 1.2, // seconds after it that the run back counts
  fakeBack: 2.4, // yards back from the end of that step
  settle: 0.5, // seconds set again inside the pocket before the defense stands down
  settleSpeed: 1.5,
  vary: 0.25, // share each player's recognition varies by, either way

  // Rush recognition and shedding (seconds).
  rushRead: 0.35,
  edgeRead: 0.35, // the edge rusher on the side he breaks to
  shed: 0.8, // the longest a block holds once its rusher has read the break
  shedEdge: 0.6, // share of that for the edge rusher on his side
  shedSide: 0.65, // for the others on that side
  shedLane: 0.35, // and when he attacks this rusher's lane
  shedDeep: 0.3, // and when he flees deep
  shedInside: 2, // times that for the rest while he is still in the pocket
  shedEscape: 1.5, // times that when real pressure drove him out
  shedMin: 0.1,
  containAfter: 0.5, // seconds after a break from a clean pocket when the contain man is loose, blocked yet or not
  containLow: 0.3, // and when that break is close behind the line
  shallow: 4.5, // yards behind the line inside which a break is shallow
  shedKeep: 0.5, // share of his speed the contain man keeps coming off the block
  lane: 2.6, // yards either side of a rusher that count as his lane
  laneFrom: 7, // yards away from which an attack on the lane counts
  push: 2.2, // yd/s a locked-up pair works toward a moving quarterback
  pushEdge: 3.2, // and the contain man's pair, out with him
  slip: 1.6, // yards off the line to the quarterback a waiting blocker is beaten by
  engage: 1.15,

  // Pursuit.
  lag: 0.14, // seconds late a pursuer reads a change of direction
  lead: 1.6, // the longest lead (s) a pursuer takes
  rushPace: 1,
  contain: 1.8, // yards outside the quarterback the contain man aims
  containPace: 1.02,
  burst: 0.1, // extra share of acceleration chasers have
  containBurst: 0.15, // and the contain man
  longBurst: 0.5, // added late in a chase or against a fleeing quarterback
  containFrom: 2.2, // yards away inside which he just tackles
  containMin: 1.5, // yd/s sideways from which the quarterback has a side
  containWay: 0.5, // and the share of his heading that must be sideways
  cutoff: 0.5, // extra seconds of lead the second chaser takes
  flee: 4, // yards behind his drop from which he is fleeing
  fleeOver: 4, // and over how many more the chase is all out
  fleeStay: 0.6, // share of that kept while he stays back there going any way
  fleeStayFrom: 2, // extra yards behind his drop from which that counts
  fleeBoost: 0.12, // extra share of speed chasers find against a fleeing quarterback
  fleeClose: 3.4, // yd/s they try to close on him by, all out
  fleeMax: 1.22, // the most of their top speed that takes
  fleeBurst: 0.8, // extra share of acceleration against him
  longFrom: 1.5, // seconds into the chase after which it tightens
  longOver: 1.8,
  longBoost: 0.1,
  boostMax: 1.16,
  clockFrom: 4.8, // seconds into the play after which a chase behind the line tightens too
  clockOver: 1.2,
  clockGrace: 1.1, // but not in the first moments of an escape
  longClose: 3, // yd/s chasers try to close by late in a chase
  slipFor: 1.2, // seconds after an escape from pressure that chasers are still turning
  slipLag: 0.15, // extra seconds late they read him then
  closeIn: 1.6, // yards inside which a pursuer goes straight at him

  // Ordinary ways out under pressure. Climbing at an angle from the pocket,
  // he meets an edge rusher who plays him wide and is slow off his block.
  angleWide: 1.8, // extra yards outside him that rusher aims
  angleShed: 2.5, // times as long the blocks hold
  angleMiss: 0.2, // added to the chance the first tackler misses
  angleFor: 1.3, // seconds into the escape that this lasts
  angleSoon: 1.9, // also past the last beat, or when the rush was this close (s) as he went
  angleFrom: 1.4, // and never before this far into the play
  // A step or two deeper first gives the rush a better angle on him; they
  // read him later instead. It fades out before he is fleeing.
  sinkOver: 1, // yards behind his drop at which this is full
  sinkLag: 0.35, // extra seconds late chasers read him
  // An assisted escape or run wakes them at once and shows the tuck early.
  aidLag: 0.45, // extra seconds late chasers read him
  aidFor: 2.5, // seconds over which that fades
  aidTrig: 0.9, // extra seconds before defenders trigger on it

  // A way out behind the line. For the first moments of a break the
  // chasers take poor angles and miss, most of all when pressure drove
  // him. It fades with time, with ground given deep and with each miss.
  graceEsc: 1, // share of it for an escape from pressure
  graceRipe: 0.4, // for a break late in the progression
  graceClean: 0.3, // for any other break
  graceSlow: 0.56, // for one he walked out on
  graceSlowUnder: 4.2, // yd/s under which a break counts as walked
  graceDrop: 1, // for a break out of the drop from under center or off play action
  graceSlant: 0.05, // sideways share of his heading from which that eases
  graceSneak: 0, // share of that straight up the middle
  graceHelped: 0.4, // times that for an assisted move, which has help of its own
  graceFit: 0.4, // times that on boots and screens
  graceFor: 1.6, // seconds it lasts in full
  graceFade: 0.8, // and over how many more it fades
  graceDropFor: 1.8,
  graceDeep: 2, // yards behind his drop from which it fades
  graceMiss: 0.6, // added to the chance the first tackler misses
  graceAgain: 0.55, // share of that kept for each miss already made
  graceHead: 0.6, // share kept running straight at the tackler
  graceDropHead: 0.5, // and out of the drop
  graceMax: 0.92,
  gracePocket: 0.5, // added inside the pocket before the defense wakes
  graceLead: 0.5, // share of their lead chasers keep
  graceWide: 1.5, // yards off him a chaser aims
  graceLag: 0.15, // extra seconds late chasers read him
  graceShed: 2, // times as long blocks hold
  graceAngle: 0.2, // added on a climb at an angle
  graceTrig: 0.3, // extra seconds before defenders trigger
  graceDropShed: 0.1, // extra seconds the contain man is held out of the drop
  graceDropSneak: 1, // extra seconds a rusher in his lane is held when he breaks out of the drop at an angle
  graceAid: 0.8, // extra seconds before the screen rally meets an assisted move

  // Boots. The roll carries him outside the end while the coverage carries
  // its routes deep, so the defenders over that side read a climb out of
  // it and come down to meet him.
  bootClimb: 1, // yards climbed off the roll that wake them
  bootDepth: 5, // once he is inside this far behind the line
  bootRead: 0.15, // seconds before the nearest comes
  bootMan: 0.2, // extra seconds for a man defender
  bootMax: 4, // how many come before he crosses
  bootRange: 26, // yards from where he will cross
  bootRun: 0.4, // share of the recognition left once he crosses
  bootPace: 1.08,
  bootBurst: 0.5, // extra share of acceleration
  // Screens. Every route is short or a block, so once he takes off the
  // defense leaves the screen and rallies to him.
  scrRead: 0.2,
  scrInside: 0.4, // extra seconds while he is still inside the pocket
  scrMax: 4,
  scrRange: 20,
  scrRun: 0.5,
  scrPace: 1.04,
  scrBurst: 0.5,
  // A screen off a deep drift has pulled the rush in after him, so they
  // come a little later and less hard.
  scrDeep: 8, // yards of drop from which a screen is that kind
  scrDeepRead: 0.3,
  scrDeepMax: 4,
  scrDeepRun: 0.6,
  scrDeepBurst: 0.3,
  scrHold: 0.6, // seconds a screen block still holds once he has taken off
  scrAgain: 1, // seconds before a blocker can take that man again
  fitNext: 0.1, // seconds between one of them coming and the next

  // Pressure read.
  ttcAway: 0.45, // share of his speed away from a chaser that buys time
  ttcFloor: 3.5,
  pressed: 1.4, // seconds from contact under which he left under pressure

  // Attacking the line.
  threatSpeed: 3.0, // yd/s upfield
  threatDepth: 5.5, // yards behind the line inside which it reads as a run
  threatOut: 7.5, // and outside the pocket
  threatTime: 0.9, // or seconds from the line at this pace
  threatSlow: 3, // yards behind the line inside which even a walk at it reads as a run
  threatClear: 0.45, // seconds off the attack before the threat clears

  // Coverage recognition and triggering.
  coverRead: 0.35,
  manRead: 0.5,
  trigZone: 0.45,
  trigMan: 0.75,
  trigDeep: 0.6,
  trigRange: 13, // yards from the quarterback
  trigDepth: 13, // yards past the line
  trigMax: 2,
  trigManDepth: 3, // yards behind the line inside which a man defender leaves his man
  peel: 4.5, // yards: a defender this near a quarterback outside the pocket comes
  hunt: 2.6, // seconds into the chase when a spare defender joins it
  huntFlee: 1.2, // and when he flees deep
  huntMax: 1,
  force: 0.8, // seconds after a shallow break when the nearest defender outside him sets the edge (0: never)
  forceRange: 14,
  forceMan: 1.6, // times that for a man defender
  forceHold: 5, // yards past the line he holds the edge at
  forceFrom: 7, // yards away from which he comes for him
  hold: 0.6, // seconds a triggered defender stays on him after the threat clears

  // Zone drift and matching.
  drift: 0.6, // share of the quarterback's sideways travel a zone follows
  driftDeep: 0.45,
  driftMax: 12,
  driftLead: 0.5, // seconds ahead of him the zones lean
  driftPace: 0.8,
  matchArea: 14,
  matchLean: 1.2, // yards a matched zone defender leans to the quarterback
  matchUnder: 1.3, // yards under his receiver, in the lane
  matchLag: 1.3, // times his reaction time
  matchPace: 0.95,
  deepOver: 2.5,
  deepFloor: 11,
  backside: 22, // yards from the quarterback past which a receiver matters less
  replan: 0.3,

  // Man plaster.
  plasterLag: 1.15,
  plasterGap: 0.9,
  plasterPace: 1,

  // Once he runs.
  runZone: 0.35,
  runMan: 0.55,
  runFar: 0.012, // extra seconds a yard away
  runPace: 1,
  lateFrom: 2.6, // seconds into the play after which a run is read sooner
  lateOver: 1.5,
  lateRead: 0.6, // share of the recognition left by then
  lateRange: 6, // extra yards from which defenders trigger by then
  overTop: 0.35, // extra lead a deep pursuer keeps
  breakdown: 4, // yards inside which a pursuer meeting him gathers
  gather: 0.9,
  sneakBy: 1.8, // seconds into the play before which a run up the middle is a sneak
  sneakRead: 0.5, // share of the recognition a sneak takes
  sneakLane: 3.5, // yards either side of a sneak inside which rushers come off at once
  sneakShed: 0.12,
  // Against a runner who cuts.
  trend: 3, // per second, how fast pursuers' read of his course follows him
  trendMix: 0.5, // share of that smoothed course in the lead they take
  runLag: 0.1,
  jukeAt: 3, // yd/s off his course that counts as a juke
  jukeFade: 1.2, // per second the defense forgets a juke
  jukeLead: 0.6, // share of the lead kept against a juking runner
  runBurst: 0.15, // extra share of acceleration pursuers have against a runner
  jukeBurst: 0.35, // added against one who jukes
  fill: 2.2, // yards to either side of him the next pursuers fill

  // Breakaway runs. Now and then the defense fits a run poorly: coverage is
  // late off its routes, pursuers take flat angles and tacklers tend to
  // miss. Never on a boot, a screen or a sneak. Every other run is fitted
  // tighter, so the ordinary gain holds.
  bust: 0.07, // chance a run is one of these
  bustRead: 2, // extra seconds before coverage comes
  bustNear: 4, // yards within which a defender in coverage comes anyway
  bustPace: 0.9, // share of their pace pursuers have
  bustLead: 0.5, // share of the lead they take
  bustMiss: 0.9, // chance a tackler misses
  bustKeep: 0.95, // share of that kept for each miss already made
  bustMost: 4, // misses after which tacklers have recovered
  bustBy: 7, // seconds into the play from which they recover, over one more
  bustFor: 21, // yards past the line from which they recover
  bustOver: 5, // and over how many more they have fully
  tightRead: 0.3, // share of the recognition an ordinary run takes
  tightBurst: 0.3, // extra share of acceleration its pursuers have
  tightPace: 1.05, // times their pace
  tightMiss: 0.6, // share of the missed tackles left on it

  // Tackling.
  reach: 0.85,
  miss: 0.2, // behind the line, head on at a run
  missSide: 0.12, // added when he crosses the tackler's face
  missBack: 0.5, // share kept when hit from behind
  missBig: 0.06, // added against an interior lineman
  missCrowd: 0.5, // share kept with a second tackler near
  missAgain: 0.45, // share kept for each escape already made
  missLong: 0.4, // share kept late in a long chase
  missMax: 0.4,
  pocketMiss: 0.28, // the engine's own, while the defense sleeps
  runReach: 0.95,
  runMiss: 0.17,
  runMissSide: 0.1,
  dive: 1.5, // yards from which a beaten pursuer dives
  diveMake: 0.35,
  tackleCd: 0.7,
  downFor: 0.55,
  squeeze: 1.8, // yards from the sideline where a pursuer inside runs him out
  squeezeReach: 1.6,

  // Scramble drill.
  drillPace: 0.9,
  drillNear: 0.55, // pace working a short way to a window
  drillLead: 0.7, // seconds ahead of the quarterback the spots sit
  drillSide: 3, // yards toward the side he is going
  drillEyes: 0.25, // share the spots lean to where he looks
  drillFollow: 7, // yd/s the frame of spots follows him
  drillEdge: 3.5,
  drillBack: 2.5, // yards inside the end line
  drillSpace: 5,
  drillWindow: 3, // yards he slides to find a window
  drillLook: 0.6, // seconds between looks for one
  drillFlip: 0.5, // seconds of reversed flow before the drill turns
  drillUp: 5, // yards a short receiver climbs
  drillCome: 6, // yards a deep one comes back
  drillRoam: 1.5, // yards a receiver against man keeps working past his spot
  // The deep option: one receiver on his side takes the rail and keeps
  // climbing while he has room. A second may go deep inside him.
  rail: 24, // yards downfield the rail starts
  railOut: 7, // yards toward his side
  railClimb: 4, // yd/s it goes on climbing
  railMax: 34, // and the deepest it goes
  railPace: 1,
  railFrom: 12, // yards downfield from which a receiver best takes it
  railRoom: 5, // yards of grass over him he needs to keep climbing
  railSeek: 5, // yards either way he works across when capped
  post: 25,
  postPull: 4, // how strongly a second deep man is wanted
  nearPull: 4, // and the two spots under the rail
  drillMid: 12.5,

  // Blockers.
  blockTrail: 0.7,
  chipFor: 0.8, // seconds into a chase that a spare blocker still chips

  // On the measured bodies and clock (state.physics === 2). The pocket is
  // deeper there and the edges sit nearly level with the quarterback, so
  // blockers carry their men past him and he can slip by one still held.
  bShift: 0.8, // share of the clock's shift added to the fixed moments above
  bPressed: 0.5, // seconds added to `pressed` and `angleSoon`
  bContain: 0.5, // extra seconds the contain man is held
  bShed: 1.6, // times as long the other blocks hold
  bWarn: 0.35, // least seconds of warning before a block is shed
  bRoom: 2.0, // yards a locked-up pair is kept off him
  bCarry: 2.2, // yd/s his blocker carries an edge rusher on past him
  bPush: 1.4, // yd/s a locked-up pair works after him
  bEase: 10, // yd/s per second that pair changes pace
  bSlip: 0.45, // yards inside which a held rusher still gets him
  bSlipFor: 2.2, // seconds after he set off that he slips by held rushers
  bClean: 0.85, // least share of the way out for a break from a clean pocket
  bRipe: 0.85, // and for one late in the progression
  bSlow: 0.7, // and for one he walked out on (which gets none of `bContain`)
  bFlat: 0.3, // extra share of the way out escaping flat to the side
  bGraceFor: 0.2, // extra seconds the way out lasts
  bEscFor: -0.5, // and fewer on an escape from pressure, which has the help below
  bHead: 0.75, // share of it kept running straight at the tackler
  bMissFrom: 2.2, // yd/s from which he can make a man miss
  // The first steps of an escape from pressure, before the defense wakes.
  // The rush is close and level with him by then, so his blockers wash
  // their men off his path and hold on, and a free rusher overruns him.
  bDodgeFor: 1.3, // seconds of that in a snap
  bDodgeBurn: 2.8, // times as fast that is spent going out at an angle or up
  bDodgeUp: 0.4, // share of it going up through the middle
  bDodgeSlant: 0.7, // and going out at an angle (all of it flat to the side)
  bDodgeHold: 0.6, // share of that time a block in his path gains
  bDodgeWide: 1.0, // yards off him a free rusher aims
  bDodgePace: 0.8, // share of his pace that rusher has
  bPocket: 0.52, // added to the chance of a miss meanwhile
  bPocketAgain: 0.6, // share of that kept for each miss already made
  bSpent: 0.4, // share of `gracePocket` left once that is spent
  // Rolling out flat to the side once his drop is done, from a clean
  // pocket. He hitches up there, so a held edge rusher often stands level
  // with him, and the defense wakes only as he reaches that man. From the
  // moment he commits, the blocker rides his man off the path at `bCarry`.
  bWashFor: 1.2, // seconds of that in a snap
  bWashFrom: 0.85, // sideways share of his way from which it counts
  bWashLook: 3.5, // yards ahead a blocker sees him coming
  bWashRoom: 1.0, // yards off his path the man is taken
  bClock: 0.4, // extra seconds of an escape before the clock tightens the chase
  bDropFor: 1, // extra seconds the way out lasts out of the drop
  bDrop: 0.5, // extra share of it there
  // Chasers run on their measured bodies, pushed a little past them to
  // keep up with a quarterback who is only partway there.
  bDrive: 1.5, // times their acceleration
  bTurn: 1.8, // times their sideways acceleration
  bBrake: 1.6, // times their braking
  bBurst: 0.6, // extra drive for each share of burst
  bCover: 1.1, // drive, turn and brake of defenders staying in coverage
  bCoverTurn: 1.3,
  bDrill: 0.8, // share of a tick the drill's receivers drive for
  bDrillBrake: 0.5, // and the share of braking they plan stops with
  bLeadOn: 0.5, // seconds a throw's lead takes him to hold his pace across
  bRunDrive: 2.6, // times their acceleration once he runs
  bRunTurn: 2.6,
  bRunBrake: 1.8,
  bKeep: 0.5, // cosine of the turn inside which a pursuer keeps his pace
  // Meeting a runner. In NFL tracking a tackler closes on a scrambling
  // quarterback at about 5 yd/s (7 from the front, hardly ever over 10):
  // in his way, he breaks down and lets him come; from the side he runs
  // with him. So a pursuer in front or beside him takes away the last
  // yards at a closing speed he can make the tackle at.
  bClose: 6.2, // yd/s of closing speed he meets him at from the front
  bCloseSide: 4.5, // and from the side
  bCloseVary: 0.3, // share that varies by, either way, from man to man
  bCloseShed: 7, // yd/s per second that allowed closing speed falls as he nears
  bSet: 1.2, // yards before contact by which he is down to that speed
  bCome: 1.4, // least yd/s he still comes forward at, however fast the runner
  bGive: 1.0, // most yd/s he gives ground at to a runner coming faster still
  bGiveOver: 7.5, // yd/s of closing speed past which he gives that ground
  bCloseMost: 4.5, // most yd/s over that speed he closes at from further off
  bControl: 1.3, // seconds before contact that he comes under control
  bControlAt: 14, // and the most yards away
  bMatch: 0.7, // seconds before contact from which he runs fully with him
  bPlant: 2.2, // times his braking he gathers with
  bShuffle: 2.4, // times his sideways acceleration he shuffles with
  bShow: 0.5, // seconds before contact from which it shows as a breakdown
  bEarly: 1, // 1: coverage coming down to meet an attack on the line gathers too
  bDiveFrom: 2.5, // yd/s from which a gathered pursuer being run past dives
  bBrace: 0.85, // share of his top speed the runner gathers to before a tackler in his path
  bBraceFor: 0.6, // seconds before contact that he starts to
  bBraceWide: 1.2, // yards off his path inside which a tackler counts fully
  // The same against a quarterback who kept it on a zone read. He comes
  // straight at them, so they give no ground and meet him a little firmer.
  bKeepClose: 7, // as bClose
  bKeepVary: 0.2, // as bCloseVary
  bKeepCome: 1.8, // as bCome
  bKeepOver: 9, // as bGiveOver
  bKeepReach: 1.2, // yards from which a gathered pursuer tackles him
  bKeepEase: 12, // most yd/s per second he changes speed by while gathering
  bKeepGain: 0.8, // share of the usual ground after contact
  bTrail: 3, // yd/s more than the runner a pursuer behind him tries for
  bRunPace: 1.08, // times the pace pursuers of an ordinary run have
  bTrigMan: 4, // extra yards behind the line from which a man defender leaves his man
  bTrig: 2, // more defenders who come before he crosses
  bTrigWait: 0.3, // times the wait before they come
  bAidTrig: 0.5, // times the extra wait on an assisted escape (`aidTrig`)
  // An assisted run with no steering before it (free.tuck).
  bTuckTrig: 0, // times the extra wait on it (`aidTrig`)
  bTuckRead: 0.2, // times the wait before defenders come at one out of an assisted escape, which they saw begin
  bTuckMore: 1, // more defenders who come at that one before he crosses
  bTuckBust: 0.4, // times the chance that one breaks away
  bTrigRange: 8, // extra yards from which they come
  bBust: 1.2, // times the chance of a breakaway
  bRunMiss: 0.55, // times the missed tackles on a run
  bReach: 1.25, // yards from which a runner is tackled
  bDive: 1.7,
  bGain: 0.35, // share of the ground after contact a quarterback gets
  bSackGain: 0.8, // and in a sack
  bCarryOn: 0.5, // share of his own course kept in a sack
  bDown: 0.8, // seconds a man who missed him behind the line is down
  bDownBrake: 8, // extra yd/s per second the ground takes off a man who missed him
  bBustBy: 0.5, // extra seconds a breakaway lasts
  // Called screens on the measured clock. The way out on an RB screen is
  // wider, and the rally closes sooner once he has crossed.
  bDeepFit: 0.75, // share of the way out on an RB screen (`graceFit`)
  bScrRun: 0.3, // share of the recognition left once he crosses on a bubble or a TE screen (`scrRun`)
  bDeepRun: 0.5, // and on an RB screen (`scrDeepRun`)
};

// Seconds later the fixed moments of a play come on this snap.
const later = (state) => (state.clock ? state.clock.shift * DEFEND.bShift : 0);
const measured = (state) => state.physics === 2;

// ---------------------------------------------------------------- helpers

const gap = (a, b) => hypot(a.x - b.x, a.y - b.y);
const inField = (x, pad) => clamp(x, pad, FIELD_WIDTH - pad);
const defOf = (state) => (state.free && state.free.def) || null;
const awake = (state) => {
  const D = defOf(state);
  return D && D.awake !== null ? D : null;
};
// A fixed share around 1 for this player, from dice the snap already drew.
const vary = (d) => 1 + DEFEND.vary * (2 * ((d.ai && d.ai.expand) ?? 0.5) - 1);
const isCover = (d) => !d.rush && d.ai && d.ai.assign;
const out = (r) => r.status !== "blocking" && r.route && !r.route.block && !r.route.stalk && !r.screenBlock;

function zoneOf(state, d) {
  const a = d.ai.assign;
  return a.t === "zone" ? state.zones[a.zone] || state.zones.hookMid : null;
}
function manOf(state, d) {
  const a = d.ai.assign;
  if (a.t !== "man") return null;
  const r = state.byId[a.targetId];
  return r && out(r) ? r : null;
}
function kindOf(state, d) {
  if (manOf(state, d)) return "man";
  const z = zoneOf(state, d);
  if (z && z.kind === "deep") return "deep";
  return "under";
}

function man(state, D, d) {
  let m = D.men[d.id];
  if (!m) m = D.men[d.id] = { on: null, chase: null, why: null, until: 0, shedAt: null, win0: null, cut0: false, mark: null, x0: d.x, y0: d.y };
  return m;
}

// ---------------------------------------------------------------- the read

// Once a step, after the quarterback has moved.
export function freeDefenseTick(state, dt) {
  const f = state.free;
  const qb = state.qb;
  if (state.optionKeep || state.drop.run || state.drop.option) return;
  let D = f.def;
  const h = f.home || { x: 0, y: 0 };
  if (!D) D = f.def = { awake: null, x0: qb.x - h.x, y0: qb.y - h.y, px: qb.x - h.x, py: qb.y - h.y, path: 0, still: 0, escape: false, cutAny: false, side: 0, flow: 0, calm: 0, runAt: null, escapes: 0, men: {}, drill: null, frame: null, planAt: 0, edge: null, cut: null, long: 0, flee: 0, rode: false, sneak: false, low: false, forced: false, tvx: 0, tvy: 0, juke: 0, ax: 0, ay: 0, rodeX: 0, rodeY: 0, fake: 0, fakeAt: -9, fakeX: 0, angle: 0, ripe: 0, sunk: 0, sink: 0, aid: false, fit: fitKind(state), fitAt: null, held: {}, grace: 0, graceK: 0, dropOut: false, woke: 0 };
  if (measured(state) && D.dodge === undefined) Object.assign(D, { dodge: 0, dodged: 0, way: 0, wide: 0, walked: false, wash: 0, washed: 0, washTo: {}, brace: 1 });
  if (state.misses && state.misses.length) groundMisses(state, dt);
  if (state.phase !== "live" || state.ball.state !== "held") return;
  const t = state.t;
  const left = !!(state.scramble || state.tucked || state.qbRunner);
  // Only his own steering counts: a step laid over the drop rides along
  // with it, and the drop's ground and pace are not his.
  const own = f.own || qb;
  const sp = hypot(own.vx, own.vy);
  const home = f.home || { x: 0, y: 0 };
  const hx = qb.x - home.x;
  const hy = qb.y - home.y;
  if (D.awake === null && !left && (f.ride || f.broke === null)) {
    D.x0 = D.px = hx;
    D.y0 = D.py = hy;
    D.rode = true;
    D.rodeX = hx;
    D.rodeY = hy;
    return;
  }
  // (Breaking out of a ridden drop starts the count over.)
  if (D.rode) {
    D.rode = false;
    D.x0 = D.px = hx;
    D.y0 = D.py = hy;
    // Ground stepped over the drop counts toward a drift out of it.
    const kept = hypot(hx, hy) > 0.05;
    D.ax = kept ? 0 : -D.rodeX;
    D.ay = kept ? 0 : -D.rodeY;
  }
  D.path += hypot(hx - D.px, hy - D.py);
  D.px = hx;
  D.py = hy;

  const set = state.setPoint || state.dropTarget;
  if (measured(state)) {
    readDodge(state, D, sp, dt);
    readWash(state, D, sp, dt);
    // Driven out by real pressure, he doesn't knock his own blocks loose.
    if (state.solid === 1) {
      const go = f.left || f.go;
      D.holdOn = (D.awake !== null && D.escape) || (!!go && hot(go, state));
    }
  }
  if (D.awake === null) {
    if (!left) {
      if (state.drop.boot) {
        // On a boot only leaving its roll, or turning up out of it, wakes them early.
        if (!leavesRoll(state, D, sp, own) && !climbsOut(state, D, sp, own)) return;
      } else {
        if (sp < 1) {
          // Set again after a step: the next one is measured from here.
          D.x0 = hx;
          D.y0 = hy;
          D.path = Math.max(0, D.path - dt * 2);
        }
        // The engine's own hitches and climbs are pocket footwork.
        if (assisted(state)) {
          D.ax = hx;
          D.ay = hy;
        }
        if (f.body && f.body.out) return; // a breakout from the drop he may yet take back
        if (!breaks(state, D, set, sp, own) && !drifts(state, D, set, sp, own) && !fakes(state, D, sp, own)) return;
      }
    }
    D.awake = t;
    D.still = 0;
    D.tvx = qb.vx;
    D.tvy = qb.vy;
    D.sneak = false;
    const go = f.left || f.go;
    D.escape = !!go && hot(go, state);
    D.aid = !!(f.body && f.body.assist) && !!(state.escapeDir || state.tucked) && !state.qbRunner;
    D.sunk = 0;
    // With the rush coming or the progression run out, a climb at an angle
    // is a way out too.
    const began = go ? Math.max(go.t, t - 0.6) : t;
    const body = measured(state);
    const soon = DEFEND.angleSoon + (body ? DEFEND.bPressed : 0);
    D.ripe = D.escape || (!D.cutAny && began >= DEFEND.angleFrom + later(state) && ((!!go && go.ttc < soon) || began >= (state.lastBeat ?? 0))) ? 1 : 0;
    // Boots and screens have their own ways out.
    if (D.fit) D.ripe = 0;
    D.low = !D.escape && state.los - qb.y < DEFEND.shallow;
    const early = !!f.abandoned && t - f.abandoned.t < 2.5 && !D.fit && (!!state.drop.fake || (!!state.formDef && state.formDef.qb === "center"));
    D.dropOut = early && !D.woke;
    // (A man still building speed is running all the same.)
    const walked = !D.aid && sp < DEFEND.graceSlowUnder && !((f.effort ?? 0) >= 0.8 && (f.top ?? 0) > DEFEND.graceSlowUnder + 1);
    if (body) {
      D.wide = flatness(Math.abs(wayOf(qb)));
      D.walked = walked && !D.fit;
    }
    const ripe = body ? DEFEND.bRipe : DEFEND.graceRipe;
    const clean = body ? DEFEND.bClean : DEFEND.graceClean;
    const slowK = body ? DEFEND.bSlow : DEFEND.graceSlow;
    D.graceK = Math.max(D.escape ? DEFEND.graceEsc : D.ripe ? ripe : clean, walked ? slowK : 0, D.dropOut ? DEFEND.graceDrop + (body ? DEFEND.bDrop : 0) : 0) * (D.fit ? fitShare(state, D) : 1) * (D.aid && !D.fit ? DEFEND.graceHelped : 1);
    if (D.woke) D.graceK *= 0.5;
    D.woke++;
  } else if (!left) {
    // Back under control inside the pocket: the rush goes back to work.
    D.still = sp < DEFEND.settleSpeed ? D.still + dt : 0;
    if (D.still > DEFEND.settle) return standDown(state, D);
  }

  // Which way he is going, held through brief pauses.
  const off = qb.x - state.ballX;
  const way = wayOf(qb);
  if (Math.abs(qb.vx) > DEFEND.containMin && Math.abs(way) > DEFEND.containWay * 0.5) D.side = Math.sign(qb.vx);
  else if (Math.abs(off) > 1.5 && (!D.side || way * Math.sign(off) > DEFEND.containWay)) D.side = Math.sign(off);
  D.flow += (qb.vx - D.flow) * Math.min(1, dt * 4);
  // His course over the last moments, and how hard he is cutting off it.
  const off2 = hypot(qb.vx - D.tvx, qb.vy - D.tvy);
  const k = Math.min(1, dt * DEFEND.trend);
  D.tvx += (qb.vx - D.tvx) * k;
  D.tvy += (qb.vy - D.tvy) * k;
  const cutting = state.qbRunner && t - (D.runAt ?? t) > 0.3 ? clamp((off2 - DEFEND.jukeAt * 0.5) / DEFEND.jukeAt, 0, 1) : 0;
  D.juke = Math.max(cutting, D.juke - dt * DEFEND.jukeFade);

  const age = t - D.awake;
  // Fleeing: well behind his drop and still giving ground, or staying there.
  const behind = (f.boot ? f.boot.y : set.y) - qb.y;
  const deep = state.qbRunner ? 0 : Math.max(clamp((behind - DEFEND.flee) / DEFEND.fleeOver, 0, 1) * clamp((-qb.vy - 1) / 3, 0, 1), DEFEND.fleeStay * clamp((behind - DEFEND.flee - DEFEND.fleeStayFrom) / DEFEND.fleeOver, 0, 1));
  D.flee += clamp(deep - D.flee, -dt * 2, dt * 3);
  const owed = measured(state) && D.escape ? DEFEND.bClock : 0;
  const clock = clamp((t - DEFEND.clockFrom - later(state)) / DEFEND.clockOver, 0, 1) * clamp((age - DEFEND.clockGrace - owed) / 0.6, 0, 1);
  D.long = state.qbRunner ? 0 : Math.max(clamp((age - DEFEND.longFrom) / DEFEND.longOver, 0, 1), clock);
  readWay(state, D, behind, age);
  readGrace(state, D, behind, age);
  countEscapes(state, D);
  const crossed = state.qbRunner && D.runAt === null;
  if (crossed) D.runAt = t;
  if (!D.sneak && t < DEFEND.sneakBy + later(state) && !state.drop.boot && Math.abs(off) < 4.5 && (state.qbRunner || (qb.vy > DEFEND.threatSpeed && state.los - qb.y < DEFEND.charge + 1))) D.sneak = true;
  if (crossed) {
    D.bust = !D.fit && !D.sneak && DEFEND.bust > 0 && state.rng.chance(DEFEND.bust * (measured(state) ? DEFEND.bBust : 1) * (outOfEscape(state) ? DEFEND.bTuckBust : 1));
    D.bustMissed = 0;
  }

  readThreat(state, D, dt);
  readRush(state, D);
  readCover(state, D);
  if (measured(state) && state.qbRunner) readBrace(state, D, dt);
  readDrill(state, D, dt);
}

// While the drop still has him, or he may yet take it up again, ground
// short of the launch point is the drop's. The shaped pocket would read it
// as a climb into the line once he has steered (pocket.js).
export function freeClimb(state) {
  const f = state.free;
  if (!state.pocket || state.pocket.boot || state.climbs || state.scramble) return;
  if (f.ride || f.broke === null || (f.body && f.body.out)) state.pocket.up = 0;
}

const hot = (p, state) => p.pressure !== "clean" || p.ttc < DEFEND.pressed + (measured(state) ? DEFEND.bPressed : 0);

// The first steps of an escape from pressure in the measured pocket. One
// budget a snap, so wandering about gains nothing.
function readDodge(state, D, sp, dt) {
  const f = state.free;
  const k = f.body;
  D.dodge = 0;
  if (state.qbRunner || f.ride || !k || k.out || k.assist || assisted(state) || !f.go || !hot(f.go, state)) return;
  if (D.dodged >= DEFEND.bDodgeFor || sp < 1.2 || k.uy < -0.5) return;
  // A key still being held counts; a tap doesn't.
  if (k.gap > 0 || (k.named ? k.pace < 0.5 : k.clock < 0.1 && k.built < 0.5)) return;
  D.way = Math.abs(k.ux);
  D.dodged += dt * lerp(DEFEND.bDodgeBurn, 1, flatness(D.way));
  // Up through the middle the rush has overrun him already. Flat to the
  // side he has to get past the other edge.
  const share = D.way < 0.7 ? lerp(DEFEND.bDodgeUp, DEFEND.bDodgeSlant, clamp((D.way - 0.3) / 0.4, 0, 1)) : lerp(DEFEND.bDodgeSlant, 1, flatness(D.way));
  D.dodge = share * (D.fit ? fitShare(state, D) : 1);
}

// Whether he is committed to rolling out flat from the top of his drop
// (0..1). One budget a snap, and none for a tap, a walk, a breakout from
// the drop or an escape from pressure, which has its own way out.
function readWash(state, D, sp, dt) {
  const f = state.free;
  const k = f.body;
  D.wash = 0;
  if (state.qbRunner || f.ride || f.abandoned || !k || k.out || k.assist || assisted(state) || !f.go || D.fit || D.sneak) return;
  if (D.washed >= DEFEND.bWashFor || sp < 1.5 || k.gap > 0 || Math.abs(k.ux) < DEFEND.bWashFrom) return;
  if (Math.min(k.pace, k.built) < 0.5 || hot(f.go, state)) return;
  D.washed += dt;
  D.wash = clamp((DEFEND.bWashFor - D.washed) / 0.3, 0, 1);
}

// The pace across his path a blocker takes a held man at to clear it, as
// [x, y], or null when that man is clear of it.
function washOf(state, D, r) {
  if (!(D.wash > 0)) return null;
  const qb = state.qb;
  const qs = speedOf(qb);
  if (qs < 1.5) return null;
  const ux = qb.vx / qs;
  const uy = qb.vy / qs;
  const rx = r.x - qb.x;
  const ry = r.y - qb.y;
  const ahead = rx * ux + ry * uy;
  if (ahead < -0.3 || ahead > DEFEND.bWashLook) return null;
  const across = rx * -uy + ry * ux;
  if (Math.abs(across) > DEFEND.bWashRoom + 0.4) return null;
  // (The same side holdPair takes him to.)
  const sg = D.washTo[r.id] || (D.washTo[r.id] = Math.abs(across) < 0.3 ? (r.rush.edge ? -Math.sign(ux || 1) : 1) : Math.sign(across));
  const need = DEFEND.bWashRoom - across * sg;
  if (need <= 0) return null;
  const v = Math.min(DEFEND.bCarry, need / Math.max(0.25, ahead / qs));
  return [-uy * sg * v, ux * sg * v];
}

// One step of a held rusher in his path before the defense wakes. The
// block runs out when it would have.
function washStep(state, D, r, dt) {
  const rs = r.rush;
  if (rs.phase !== "engaged" || !rs.blockerId || rs.readsScreen || rs.contain) return false;
  if ((rs.chaseFake && state.t < 1.2) || (rs.crash && state.t < rs.crash.until) || (rs.loop && state.t < rs.loop.delay + 0.5)) return false;
  const w = washOf(state, D, r);
  if (!w) return false;
  const add = dt * (1 + state.pocketCollapse * 0.8 + state.qbDrift * 0.6 * (rs.edge ? 1 : 0.2));
  if (rs.engagedT + add >= rs.winT) return false;
  rs.engagedT += add;
  easePair(r, lerp(r.vx, w[0], D.wash), lerp(r.vy, w[1], D.wash), DEFEND.bEase * dt);
  return true;
}

function easePair(r, wx, wy, lim) {
  let ex = wx - r.vx;
  let ey = wy - r.vy;
  const e = hypot(ex, ey);
  if (e > lim) {
    ex *= lim / e;
    ey *= lim / e;
  }
  r.vx += ex;
  r.vy += ey;
}

// 0 going out at an angle or straighter up, 1 going flat to the side.
const flatness = (way) => clamp((way - 0.75) / 0.2, 0, 1);

// One step of a rusher through those first steps. False leaves him be.
function dodgeStep(state, D, r, dt) {
  const rs = r.rush;
  const qb = state.qb;
  const g = gap(r, qb);
  if (g > 7 || rs.readsScreen || rs.contain || (rs.chaseFake && state.t < 1.2) || (rs.crash && state.t < rs.crash.until) || (rs.loop && state.t < rs.loop.delay + 0.5)) return false;
  const b = rs.blockerId ? state.byId[rs.blockerId] : null;
  const qs = speedOf(qb) || 1;
  const ux = qb.vx / qs;
  const uy = qb.vy / qs;
  const rx = r.x - qb.x;
  const ry = r.y - qb.y;
  const ahead = rx * ux + ry * uy;
  if (b && rs.phase === "engaged") {
    if (ahead < -0.5 || g > DEFEND.bRoom + 2) return false;
    rs.engagedT += dt * (1 + state.pocketCollapse * 0.8) * (1 - DEFEND.bDodgeHold * D.dodge);
    if (rs.engagedT >= rs.winT) {
      rs.engagedT -= dt * (1 + state.pocketCollapse * 0.8) * (1 - DEFEND.bDodgeHold * D.dodge);
      return false;
    }
    holdPair(state, D, r, false, dt, D.dodge);
    return true;
  }
  if (b && rs.phase !== "free") return false;
  const across = rx * -uy + ry * ux;
  const w = DEFEND.bDodgeWide * D.dodge * (across < 0 ? -1 : 1) * clamp(qs / 4, 0.3, 1);
  const lead = clamp(g / 9, 0, 0.35) * 0.5;
  r.faceTarget = null;
  chaseLegs(r, qb.x + qb.vx * lead - uy * w, qb.y + qb.vy * lead + ux * w, dt, r.attrs.speed * lerp(POCKET.free, DEFEND.bDodgePace, D.dodge), 0, g);
  return true;
}

// How far off straight upfield he is going out of the drop (0..1).
const slantOut = (qb) => clamp((Math.abs(wayOf(qb)) - DEFEND.graceSlant) / 0.25, 0, 1);

// How much of a way out the chasers leave him now (0..1).
function readGrace(state, D, behind, age) {
  if (state.qbRunner) {
    D.grace = 0;
    return;
  }
  const qb = state.qb;
  const sp = speedOf(qb) || 1;
  const body = measured(state);
  let span = D.dropOut ? DEFEND.graceDropFor : DEFEND.graceFor;
  if (body) span += DEFEND.bGraceFor + (D.dropOut ? DEFEND.bDropFor : 0) + (D.escape && !D.aid && !D.fit ? DEFEND.bEscFor : 0);
  const time = clamp(1 - (age - span) / DEFEND.graceFade, 0, 1);
  const deep = clamp(1 - (behind - DEFEND.graceDeep) / 2, 0, 1) * (1 - D.flee);
  const back = clamp(1 - (-qb.vy / sp - 0.5) / 0.4, 0, 1);
  // Straight up the middle out of the drop, he runs into the rush.
  const sneak = D.dropOut && (D.sneak || (qb.vy > sp * 0.8 && state.los - qb.y < DEFEND.shallow)) ? lerp(DEFEND.graceSneak, 1, slantOut(qb)) : 1;
  // Flat out to the side he runs across the face of a deeper rush.
  const flat = body && D.escape && !D.aid ? DEFEND.bFlat * Math.max(D.wide, flatness(Math.abs(qb.vx) / sp)) * (onScreen(state, D) ? fitShare(state, D) : 1) : 0;
  D.grace = (D.graceK + flat) * time * deep * back * sneak;
}

// The chance added to a miss by that way out.
function graceMiss(state, r, k, n, head) {
  if (k <= 0) return 0;
  const c = meeting(state.qb, r);
  let p = DEFEND.graceMiss * k * lerp(1, head, clamp((c - 0.6) / 0.35, 0, 1));
  for (let i = 0; i < n; i++) p *= DEFEND.graceAgain;
  return p;
}

// How much of each ordinary way out under pressure he is taking (0..1).
function readWay(state, D, behind, age) {
  const qb = state.qb;
  D.sink = 0;
  if (state.qbRunner || D.aid || (!D.escape && !D.ripe)) {
    D.angle = 0;
    return;
  }
  const sp = speedOf(qb) || 1;
  const slant = Math.min(Math.abs(qb.vx), qb.vy) / sp;
  D.angle = D.ripe * clamp((slant - 0.45) / 0.2, 0, 1) * clamp((sp - 2.6) / 2, 0, 1) * clamp(1 - (age - DEFEND.angleFor) / 0.5, 0, 1);
  if (state.free.boot || !D.escape) return;
  // Ground he gave back on purpose, not the drift of a flat escape.
  if (age === 0 || -qb.vy > sp * 0.4) D.sunk = Math.max(D.sunk, behind);
  D.sink = clamp((D.sunk - 0.3) / DEFEND.sinkOver, 0, 1) * clamp((DEFEND.flee - 0.5 - Math.max(D.sunk, behind)) / 1.5, 0, 1) * clamp(1 - (age - 2) / 1, 0, 1);
}

function breaks(state, D, set, sp, v) {
  const qb = state.qb;
  if (D.path > DEFEND.wakePath) return true;
  const depth = state.los - qb.y;
  // A run straight at the line from close behind it (a sneak from under
  // center) has no ground to give first.
  if (depth < DEFEND.charge && v.vy > DEFEND.chargeSpeed && v.vy > sp * 0.6 && (state.free.effort ?? 1) >= 0.5) return true;
  if (sp < DEFEND.wakeSpeed || hypot(D.px - D.x0, D.py - D.y0) < DEFEND.wake) return false;
  const off = qb.x - state.ballX;
  if (Math.abs(off) > DEFEND.wakeOut && v.vx * Math.sign(off) > 2.8) return true;
  if (v.vy > DEFEND.threatSpeed && depth < DEFEND.wakeUp) return true;
  return v.vy < -2.8 && (set.y - qb.y > DEFEND.wakeBack || D.y0 - D.py > DEFEND.wakeBail);
}

const assisted = (state) => (state.hitchUntil > state.t) || (!!state.moveUntil && !!state.moveInput && !state.moveInput.manual);

// The sideways share of his heading, or 0 when he has none.
function wayOf(v) {
  const sp = hypot(v.vx, v.vy);
  return sp < DEFEND.lookMin ? 0 : v.vx / sp;
}

// Whether where he is and where he is headed take him out of the pocket,
// up to the line or deep, at whatever pace.
function drifts(state, D, set, sp, v) {
  const f = state.free;
  if (sp < DEFEND.lookMin || (f.top ?? 1) <= 0 || assisted(state)) return false;
  const qb = state.qb;
  const ux = v.vx / sp;
  const uy = v.vy / sp;
  const look = DEFEND.look + sp * DEFEND.lookTime;
  const gx = D.px - D.ax;
  const gy = D.py - D.ay;
  const off = qb.x - state.ballX;
  const side = Math.sign(off) || Math.sign(ux);
  if (ux * side > DEFEND.lookWay && gx * side > DEFEND.driftOutGain && Math.abs(off) + ux * side * look > DEFEND.driftOut) return true;
  const depth = state.los - qb.y;
  if (uy > DEFEND.lookWay) {
    if (gy > DEFEND.driftUpGain && depth - uy * look < DEFEND.driftUp) return true;
    if (gy > 0.5 && depth < DEFEND.driftNear) return true;
  }
  return -uy > DEFEND.lookWay && -gy > DEFEND.driftBackGain && set.y - qb.y - uy * look > DEFEND.driftBack;
}

// A step one way and a committed run back the other, under pressure.
function fakes(state, D, sp, v) {
  const f = state.free;
  if (assisted(state)) return false;
  const gx = D.px - D.ax;
  if (Math.abs(gx) > DEFEND.fakeStep && v.vx * gx > 0 && Math.abs(v.vx) > 2 && (!D.fake || D.fake * gx > 0 || state.t - D.fakeAt > DEFEND.fakeFor)) {
    D.fake = Math.sign(gx);
    D.fakeAt = state.t;
    D.fakeX = D.px;
    return false;
  }
  if (!D.fake || state.t - D.fakeAt > DEFEND.fakeFor) return false;
  if ((D.px - D.fakeX) * D.fake > 0) D.fakeX = D.px;
  return !!f.go && hot(f.go, state) && sp > DEFEND.wakeSpeed && v.vx * D.fake < 0 && (D.fakeX - D.px) * D.fake > DEFEND.fakeBack;
}

function leavesRoll(state, D, sp, v) {
  const b = state.free.boot;
  if (!b || sp < DEFEND.lookMin) return false;
  const gx = (D.px - D.ax) * b.side;
  const gy = D.py - D.ay;
  return (-gy > DEFEND.driftBackGain && v.vy / sp < -DEFEND.lookWay) || (-gx > DEFEND.driftOutGain + 1 && (v.vx / sp) * b.side < -DEFEND.lookWay);
}

// Turning upfield off a boot's roll.
function climbsOut(state, D, sp, v) {
  const f = state.free;
  if (!f.boot || sp < DEFEND.lookMin || v.vy / sp < DEFEND.lookWay || (f.body && f.body.out)) return false;
  const depth = state.los - state.qb.y;
  const gy = D.py - D.ay;
  // (After standing down close to the line, half a yard is enough.)
  return (gy > DEFEND.bootClimb && depth < DEFEND.bootDepth) || (gy > 0.5 && depth < DEFEND.driftNear + 0.5);
}

function standDown(state, D) {
  for (const r of state.rushers) {
    const m = D.men[r.id];
    if (m && m.win0 !== null && r.rush.phase === "engaged") r.rush.winT = m.win0;
  }
  for (const id in D.men) {
    const m = D.men[id];
    if (m.cut0) Object.assign(m, { on: null, chase: null, why: null, shedAt: null, mark: null });
    else delete D.men[id];
  }
  Object.assign(D, { awake: null, x0: D.px, y0: D.py, ax: D.px, ay: D.py, path: 0, still: 0, side: 0, flow: 0, calm: 0, edge: null, cut: null, long: 0, flee: 0, low: false, forced: false, fake: 0, angle: 0, ripe: 0, sunk: 0, sink: 0, aid: false, fitAt: null, grace: 0, dropOut: false });
  state.free.threat = null;
}

function readThreat(state, D, dt) {
  const f = state.free;
  const qb = state.qb;
  if (state.qbRunner) {
    if (f.threat === null) f.threat = state.t;
    return;
  }
  const depth = state.los - qb.y;
  const sp = speedOf(qb);
  const outside = !!state.scramble || !!f.boot; // a boot's pocket runs wide
  const reach = outside ? DEFEND.threatOut : DEFEND.threatDepth;
  const up = qb.vy > DEFEND.threatSpeed && qb.vy > sp * (outside ? 0.45 : 0.6);
  const near = depth < reach || depth / Math.max(qb.vy, 0.1) < DEFEND.threatTime;
  const walks = sp > DEFEND.lookMin && qb.vy > sp * 0.6 && depth < DEFEND.threatSlow;
  const going = (up && near) || walks || (!!state.tucked && qb.vy > 1);
  if (going) {
    D.calm = 0;
    if (f.threat === null) f.threat = state.t;
  } else if (f.threat !== null) {
    D.calm += dt;
    if (D.calm > DEFEND.threatClear) {
      f.threat = null;
      D.calm = 0;
    }
  }
}

// ---------------------------------------------------------------- rush

function readRush(state, D) {
  const qb = state.qb;
  // Contain: the outside rusher on the side he goes, if still in front of him.
  let edge = null;
  let best = -Infinity;
  const side = D.side;
  if (side) {
    for (const r of state.rushers) {
      if (r.down > 0) continue;
      const o = (r.x - qb.x) * side;
      if (o < -1.5) continue;
      const k = o + (r.rush.edge ? 2 : 0) + (r.id === D.edge ? 1.5 : 0) - Math.max(0, qb.y - r.y) * 0.8;
      if (k > best) {
        best = k;
        edge = r.id;
      }
    }
  }
  D.edge = edge;
  // The second chaser takes the cutoff.
  let first = null;
  let second = null;
  let a = Infinity;
  let b = Infinity;
  for (const r of state.rushers) {
    if (r.rush.phase !== "free" || r.id === edge) continue;
    const g = gap(r, qb);
    if (g < a) {
      second = first;
      b = a;
      first = r.id;
      a = g;
    } else if (g < b) {
      second = r.id;
      b = g;
    }
  }
  D.cut = second;
}

// Off the block, exactly as rushStep leaves the pair, so the pictures read a shed.
function shed(state, D, r, b, m, keep) {
  const rs = r.rush;
  if (m.win0 !== null && rs.engagedT < m.win0) {
    m.cut0 = state.t;
    D.cutAny = true;
  }
  rs.winT = Math.min(rs.winT, rs.engagedT);
  rs.phase = "free";
  if (b.block) b.block.engaged = false;
  b.down = 0.25;
  if (measured(state)) {
    if (D.side) rs.winSide = D.side;
    shedOff(state, r);
    return;
  }
  r.vx *= keep;
  r.vy *= keep;
}

// One step of a locked-up pair in the measured pocket. The blocker keeps
// his man off the quarterback and, as he slips by, carries him on past.
function holdPair(state, D, r, edge, dt, share = 1) {
  const qb = state.qb;
  const dx = qb.x - r.x;
  const dy = qb.y - r.y;
  const l = hypot(dx, dy) || 1;
  const push = DEFEND.bPush * (state.runBlocking ? 0.5 : 1);
  let wx = (dx / l) * push + qb.vx * 0.2;
  let wy = (dy / l) * push;
  if (edge && goingOut(state, D)) wx = D.side * DEFEND.bPush * 1.5;
  const near = clamp((DEFEND.bRoom + 1 - l) / 1.2, 0, 1) * share;
  if (near > 0) {
    const qs = speedOf(qb);
    // Which way past him: on along the rusher's own rush, or off his path.
    let cx = (-dx / l) * DEFEND.bCarry;
    let cy = (-dy / l) * DEFEND.bCarry;
    if (qs > 1) {
      const ux = qb.vx / qs;
      const uy = qb.vy / qs;
      const across = -dx * -uy + -dy * ux;
      const sg = (D.wash > 0 && D.washTo[r.id]) || (Math.abs(across) < 0.3 ? (r.rush.edge ? -Math.sign(ux || 1) : 1) : Math.sign(across));
      cx = -uy * sg * DEFEND.bCarry - (dx / l) * 0.8;
      cy = ux * sg * DEFEND.bCarry - (dy / l) * 0.8;
    }
    wx = lerp(wx, cx, near);
    wy = lerp(wy, cy, near);
  }
  const w = washOf(state, D, r);
  if (w) {
    wx = lerp(wx, w[0], D.wash);
    wy = lerp(wy, w[1], D.wash);
  }
  easePair(r, wx, wy, DEFEND.bEase * dt);
}

// Whether a rusher still held by his blocker lets a moving quarterback by.
export function freeSlips(state, r, g) {
  if (!measured(state) || !r.rush || r.rush.phase !== "engaged" || g < DEFEND.bSlip) return false;
  const f = state.free;
  const D = f.def;
  if (!D || f.ride || D.sneak || D.long > 0.5) return false;
  const from = D.awake ?? (f.go ? f.go.t : null);
  if (from === null || state.t - from > DEFEND.bSlipFor) return false;
  return speedOf(state.qb) > 1.5;
}

// Whether he is headed out to his side, at any pace.
const goingOut = (state, D) => !!D.side && (state.qb.vx * D.side > DEFEND.containMin || wayOf(state.qb) * D.side > DEFEND.containWay);

const edgeOf = (D, r) => !!D.side && (r.id === D.edge || (!!r.rush.edge && r.rush.side === D.side));

function inLane(state, r, D) {
  const qb = state.qb;
  if (D && D.sneak && Math.abs(qb.x + qb.vx * 0.3 - r.x) < DEFEND.sneakLane) return true;
  const sp = speedOf(qb);
  const climbs = qb.vy > 2.5 || (sp > DEFEND.lookMin && qb.vy > sp * 0.6 && state.los - qb.y < DEFEND.threatSlow);
  return climbs && Math.abs(qb.x + qb.vx * 0.3 - r.x) < DEFEND.lane && gap(qb, r) < DEFEND.laneFrom;
}

// One clock for the contain man against a break from a clean pocket,
// whether or not his block had locked up yet.
const looseAt = (state, D, r) => D.awake + ((D.low ? DEFEND.containLow : DEFEND.containAfter) + (D.dropOut ? DEFEND.graceDropShed : 0) + (measured(state) && !D.low && !D.walked ? DEFEND.bContain : 0)) * vary(r);

function shedTime(state, D, r) {
  const qb = state.qb;
  let k = DEFEND.shed * vary(r) * (measured(state) ? DEFEND.bShed : 1);
  const toward = (r.x - qb.x) * qb.vx > 0 && (Math.abs(qb.vx) > DEFEND.containMin || Math.abs(wayOf(qb)) > DEFEND.containWay);
  const lane = inLane(state, r, D);
  if (lane && D.sneak && (D.escape || !D.ripe)) return (DEFEND.sneakShed + (D.dropOut ? DEFEND.graceDropSneak * slantOut(qb) : 0)) * vary(r);
  const edge = edgeOf(D, r);
  if (edge) k *= DEFEND.shedEdge;
  else if (toward) k *= DEFEND.shedSide;
  if (D.angle > 0) k *= lerp(1, DEFEND.angleShed, D.angle);
  if (D.grace > 0) k *= lerp(1, DEFEND.graceShed, D.grace);
  if (lane) k *= DEFEND.shedLane;
  else if (state.qbRunner) k *= DEFEND.shedLane;
  else if (D.flee > 0 || (qb.vy < -3.6 && -qb.vy > speedOf(qb) * 0.85)) k *= DEFEND.shedDeep;
  else {
    if (!state.scramble && !edge) k *= DEFEND.shedInside;
    if (D.escape || D.angle > 0) k *= DEFEND.shedEscape;
    else if (edge) return Math.max(measured(state) && !D.low ? DEFEND.bWarn : 0, looseAt(state, D, r) - state.t);
  }
  return Math.max(measured(state) && !lane && !state.qbRunner ? DEFEND.bWarn : DEFEND.shedMin, k);
}

// A rusher's step while the ball is held. True when it moved him; false
// leaves him to rushStep.
export function freeRush(state, r, dt) {
  const D = awake(state);
  // The quarterback ran into this block and knocked it loose.
  const loose = state.qbBody && state.qbBody.jar && r.rush.phase === "engaged" ? jarred(state, r) : -1;
  if (!D) {
    const A = defOf(state);
    if (!A || state.phase !== "live") return false;
    if (loose >= 0) r.rush.winT = Math.min(r.rush.winT, r.rush.engagedT + loose);
    return (A.dodge > 0 && dodgeStep(state, A, r, dt)) || (A.wash > 0 && washStep(state, A, r, dt));
  }
  if (state.phase !== "live") return false;
  const rs = r.rush;
  const qb = state.qb;
  const t = state.t;
  if (rs.chaseFake && t < (measured(state) ? 1.2 : 0.9)) return false;
  // (A rusher who read a screen comes back for a quarterback who takes off.)
  const m = man(state, D, r);
  const edge = edgeOf(D, r);
  if (m.on === null) m.on = D.awake + (edge ? DEFEND.edgeRead : DEFEND.rushRead) * vary(r);
  if (t < m.on && !(rs.phase === "engaged" && (inLane(state, r, D) || (edge && !D.escape) || loose >= 0))) return (D.dodge > 0 && dodgeStep(state, D, r, dt)) || (D.wash > 0 && washStep(state, D, r, dt));
  const b = rs.blockerId ? state.byId[rs.blockerId] : null;

  if (b && rs.phase === "engaged") {
    if (m.win0 === null) m.win0 = rs.winT;
    const due = t + (loose >= 0 ? Math.min(loose, shedTime(state, D, r)) : shedTime(state, D, r));
    if (m.shedAt === null || due < m.shedAt) m.shedAt = due;
    const rate = 1 + state.pocketCollapse * 0.8 + state.qbDrift * 0.6 * (rs.edge ? 1 : 0.2);
    rs.engagedT += dt * rate;
    // The count the pictures read runs out when he sheds.
    const left = Math.max(0, m.shedAt - t) * (measured(state) ? 1 + state.pocketCollapse * 0.8 : rate);
    rs.winT = Math.min(m.win0, rs.engagedT + left);
    if (rs.engagedT >= rs.winT - 1e-9 || t >= m.shedAt) {
      shed(state, D, r, b, m, edge || D.flee > 0 ? DEFEND.shedKeep : 0.4);
      return true;
    }
    if (measured(state)) {
      if (D.side) rs.winSide = D.side;
      holdPair(state, D, r, edge, dt);
      return true;
    }
    const dx = qb.x - r.x;
    const dy = qb.y - r.y;
    const l = hypot(dx, dy) || 1;
    const push = DEFEND.push * (state.runBlocking ? 0.5 : 1);
    r.vx = (dx / l) * push + qb.vx * 0.25;
    r.vy = (dy / l) * push;
    if (edge && goingOut(state, D)) r.vx = D.side * DEFEND.pushEdge;
    return true;
  }

  if (b && rs.phase === "approach") {
    const g = gap(b, r);
    // The quarterback is bailing outside before this end is blocked: he
    // widens with him and keeps contain.
    const widen = r.id === D.edge && !D.escape && t >= looseAt(state, D, r) && goingOut(state, D) && (qb.x + qb.vx * 0.5 - r.x) * D.side > -1.5;
    if (widen) {
      rs.phase = "free";
      if (b.block) b.block.engaged = false;
      if (m.win0 === null) m.win0 = rs.winT;
      m.cut0 = t;
      D.cutAny = true;
    } else if (g < DEFEND.engage) {
      rs.phase = "engaged";
      rs.engagedT = 0;
      if (b.block) b.block.engaged = true;
      m.win0 = rs.winT;
      m.shedAt = t + shedTime(state, D, r);
      return true;
    }
    else {
      // His blocker is still between him and the quarterback: go through him.
      const ps = pointSegment(b, r, qb);
      if (!state.qbRunner && !state.scramble && !(D.sneak && inLane(state, r, D))) return false;
      if (!state.qbRunner && !D.sneak && ps.d < DEFEND.slip && ps.t > 0 && ps.t < 0.9) {
        r.faceTarget = null;
        legs(r, b.x, b.y, dt, { arrive: false, speedFrac: 0.92 });
        return true;
      }
      // The quarterback has taken the play away from that block.
      rs.phase = "free";
      if (b.block) b.block.engaged = false;
    }
  }

  r.faceTarget = null;
  const contain = r.id === D.edge && !state.qbRunner;
  chase(state, D, r, dt, { pace: contain ? DEFEND.containPace : DEFEND.rushPace, edge: contain, cut: r.id === D.cut });
  return true;
}

// ---------------------------------------------------------------- pursuit

// Seconds until a pursuer at `s` yd/s meets a carrier holding his course.
function meet(rx, ry, vx, vy, s) {
  const a = vx * vx + vy * vy - s * s;
  const b = 2 * (rx * vx + ry * vy);
  const c = rx * rx + ry * ry;
  if (Math.abs(a) < 1e-6) return b < 0 ? -c / b : Infinity;
  const disc = b * b - 4 * a * c;
  if (disc < 0) return Infinity;
  const q = Math.sqrt(disc);
  const t1 = (-b - q) / (2 * a);
  const t2 = (-b + q) / (2 * a);
  const lo = Math.min(t1, t2);
  const hi = Math.max(t1, t2);
  return lo > 0 ? lo : hi > 0 ? hi : Infinity;
}

// ---------------------------------------------------------------- legs

// The pace a man chases at, on the scale the chase was tuned to.
const topOf = (d) => oldLegs(d).speed;
const decOf = (d) => (d.attrs.body === 2 ? d.attrs.decel * DEFEND.bCoverTurn : oldLegs(d).decel);
const GO = { speed: 0, arrive: true, drive: 1, turn: 1, brake: 1, free: false, planned: false };
const RUN = { speed: 0, cruise: 0, drive: 1, turn: 1, brake: 1, free: true, planned: false };

// steer on whichever legs he has, `speedFrac` of the pace he was tuned to.
function legs(d, tx, ty, dt, opts = {}) {
  if (d.attrs.body !== 2) return steer(d, tx, ty, dt, opts);
  GO.speed = Math.min(d.attrs.speed, topOf(d) * (opts.speedFrac ?? 1));
  GO.arrive = opts.arrive !== false;
  GO.drive = DEFEND.bCover;
  GO.turn = DEFEND.bCoverTurn;
  GO.brake = DEFEND.bCoverTurn * (opts.brakeScale ?? 1);
  GO.free = false;
  GO.planned = false;
  bodySteer(d, tx, ty, dt, GO);
}

// One step of a chaser on his measured body.
function chaseLegs(d, tx, ty, dt, speed, burst, g, run = false) {
  if (d.down > 0) return bodySteer(d, tx, ty, dt);
  const hard = 1 + burst * DEFEND.bBurst;
  GO.speed = Math.min(d.attrs.speed * 1.05, speed);
  GO.arrive = false;
  GO.drive = (run ? DEFEND.bRunDrive : DEFEND.bDrive) * hard;
  GO.turn = (run ? DEFEND.bRunTurn : DEFEND.bTurn) * hard;
  GO.brake = run ? DEFEND.bRunBrake : DEFEND.bBrake;
  GO.free = true;
  GO.planned = g > 8;
  if (run && !GO.planned) {
    // Closing on a runner he carries his speed through a bend.
    const sp = speedOf(d);
    const dx = tx - d.x;
    const dy = ty - d.y;
    GO.planned = sp > 1 && (d.vx * dx + d.vy * dy) > DEFEND.bKeep * sp * hypot(dx, dy);
  }
  bodySteer(d, tx, ty, dt, GO);
}

// The gait a chaser or a defender working off his coverage shows. Read
// from his feet, as integrate() in players.js does: answer keys run
// without p.kin.
function noteGait(state, d) {
  const c = d.cover;
  const L = d.legs;
  if (!c || !L) return;
  const sp = speedOf(d);
  let gait = "run";
  if (sp < 0.4) gait = "still";
  else if (d.faceTarget) {
    const k = (cos(d.facing) * d.vx + sin(d.facing) * d.vy) / sp;
    gait = k > 0.5 ? "run" : k > -0.32 ? "shuffle" : "pedal";
  }
  if (c.openT === null && gait === "run") c.openT = state.t;
  // (Debounced as cover-move.js does.)
  if (gait === L.gait) {
    L.next = gait;
    return;
  }
  if (gait !== L.next) {
    L.next = gait;
    L.nextT = state.t;
  }
  if (state.t - L.nextT < COVER.settle || state.t - L.since < COVER.dwell) return;
  L.gait = gait;
  L.since = state.t;
  if (c.gaits.length < 40) c.gaits.push({ t: state.t, gait });
}

function urgency(state, D) {
  if (state.qbRunner) return 0;
  return Math.max(D.flee * DEFEND.fleeBoost, D.long * DEFEND.longBoost);
}

function chase(state, D, d, dt, { pace = 1, edge = false, cut = false, over = false, fill = 0 } = {}) {
  const qb = state.qb;
  const g = gap(d, qb);
  const tight = Math.max(D.flee, D.long);
  const slip = D.escape || D.angle > 0 ? clamp(1 - (state.t - D.awake) / DEFEND.slipFor, 0, 1) : 0;
  const run = !!state.qbRunner;
  const eased = run ? 0 : DEFEND.sinkLag * D.sink + (D.aid && D.escape ? DEFEND.aidLag * clamp(1 - (state.t - D.awake) / DEFEND.aidFor, 0, 1) : 0);
  const grace = run ? 0 : D.grace;
  const lag = ((run ? DEFEND.runLag : DEFEND.lag) + DEFEND.slipLag * slip + eased + DEFEND.graceLag * grace) * (1 - 0.6 * tight) * clamp(g / 4, 0.3, 1);
  const seen = delayedState(qb, state.t, lag);
  // Past the line a pursuer reads his course more than each cut, and
  // expects a runner who has stopped to come on again.
  const mix = run ? DEFEND.trendMix * clamp((g - 2) / 6, 0, 1) : 0;
  const vx = lerp(seen.vx, D.tvx, mix);
  const vy = run ? Math.max(lerp(seen.vy, D.tvy, mix), 3 * mix) : seen.vy;
  // Rallying to him on a boot or a screen.
  const fit = D.fit && (run || !d.rush) ? fitOf(D, state) : null;
  if (fit) pace = Math.max(pace, fit.pace);
  const bust = run ? busted(state, D) : 0;
  if (bust > 0) pace *= lerp(1, DEFEND.bustPace, bust);
  else if (run && !D.bust && !D.fit) pace *= DEFEND.tightPace * (d.attrs.body === 2 ? DEFEND.bRunPace : 1);
  let frac = Math.min(DEFEND.boostMax, pace + urgency(state, D));
  const body = d.attrs.body === 2;
  const base = topOf(d) * (d.fatigue ?? 1);
  const close = Math.max(DEFEND.fleeClose * D.flee, DEFEND.longClose * D.long);
  if (close > 0 && g > 1e-6) {
    // Running a fleeing quarterback down: close on him whatever his pace.
    const away = Math.max(0, (qb.vx * (qb.x - d.x) + qb.vy * (qb.y - d.y)) / g);
    const need = (away + close) / base;
    frac = Math.max(frac, Math.min(DEFEND.fleeMax, need));
  }
  const s = base * frac;
  const rx = qb.x - d.x;
  const ry = qb.y - d.y;
  let t = meet(rx, ry, vx, vy, s * 0.97);
  const beaten = !Number.isFinite(t);
  if (beaten) t = clamp(g / Math.max(s, 1), 0.3, 1.2);
  t = Math.min(t, DEFEND.lead);
  if (run) t *= lerp(1, DEFEND.jukeLead, D.juke);
  else if (grace > 0) t *= lerp(1, DEFEND.graceLead, grace);
  if (bust > 0) t *= lerp(1, DEFEND.bustLead, bust);
  if (cut && g > 4) t = Math.min(t + DEFEND.cutoff, DEFEND.lead + DEFEND.cutoff);
  if (over && g > 8) t = Math.min(t + DEFEND.overTop * (1 - bust), DEFEND.lead + DEFEND.overTop);
  let tx = qb.x + vx * t;
  let ty = qb.y + vy * t;

  // Contain: keep the outside shoulder, so he has to come back inside.
  if (edge && D.side && g > DEFEND.containFrom && !state.qbRunner) {
    const k = clamp((g - DEFEND.containFrom) / 4, 0, 1) * (1 - tight);
    tx += D.side * DEFEND.contain * k;
  }
  // The pursuers behind the first fill either side of him, so a cut away
  // from one runs into another.
  if (run && fill && g > DEFEND.breakdown) tx += fill * DEFEND.fill * clamp((g - DEFEND.breakdown) / 5, 0, 1);
  if (g < DEFEND.closeIn) {
    tx = qb.x + qb.vx * 0.1;
    ty = qb.y + qb.vy * 0.1;
  }
  if (edge && D.angle > 0 && d.rush.edge) tx += D.side * DEFEND.angleWide * D.angle;
  if (grace > 0 && g > 1e-6) {
    // Overrunning him: a chaser aims past him on the side he came from.
    const qs = speedOf(qb);
    if (qs > 1) {
      const ux = qb.vx / qs;
      const uy = qb.vy / qs;
      const across = -rx * -uy + -ry * ux;
      const w = DEFEND.graceWide * grace * (across < 0 ? -1 : 1) * clamp(qs / 5, 0, 1);
      tx += -uy * w;
      ty += ux * w;
    }
  }
  tx = clamp(tx, 0.2, FIELD_WIDTH - 0.2);
  ty = clamp(ty, END_LINE_OWN + 0.3, END_LINE_OPP - 0.3);

  let f = frac;
  d.faceTarget = null;
  if (body) {
    const more = (fit ? fit.burst : 0) + (run ? DEFEND.runBurst + DEFEND.jukeBurst * D.juke + (D.bust || D.fit ? 0 : DEFEND.tightBurst) : (slip > 0 ? 0 : edge ? DEFEND.containBurst : DEFEND.burst) + Math.max(D.long * DEFEND.longBurst, D.flee * DEFEND.fleeBurst));
    let v = topOf(d) * f;
    if (run && g > 1e-6) {
      const qs = speedOf(qb);
      const head = qs > 1 ? -(qb.vx * rx + qb.vy * ry) / (qs * g) : 0;
      // From behind he has to outrun him.
      if (head < -0.5 && bust <= 0 && !D.bust) v = Math.max(v, -head * qs + DEFEND.bTrail);
    }
    if (g > 1e-6 && !(d.down > 0) && (run || (DEFEND.bEarly > 0 && !d.rush && qb.vy > 2.5 && (state.free.threat !== null || d.y > state.los - 1))) && control(state, D, d, dt, tx, ty, v, more, g, seen, run ? bust : grace)) return;
    if (d.gathering != null) ungather(state, d);
    if (D.men[d.id] && D.men[d.id].ctl) D.men[d.id].ctl = false;
    chaseLegs(d, tx, ty, dt, v, more, g, run);
    return;
  }
  // Meeting a runner head on in space, he gathers so a cut doesn't beat him.
  if (state.qbRunner && g < DEFEND.breakdown && g > 1.5) {
    const qs = speedOf(qb);
    const head = qs > 1 ? -(qb.vx * rx + qb.vy * ry) / (qs * g) : 0;
    if (head > 0.7) f *= DEFEND.gather;
  }
  steer(d, tx, ty, dt, { arrive: false, speedFrac: f });
  const burst = (fit ? fit.burst : 0) + (run ? DEFEND.runBurst + DEFEND.jukeBurst * D.juke + (D.bust || D.fit ? 0 : DEFEND.tightBurst) : (slip > 0 ? 0 : edge ? DEFEND.containBurst : DEFEND.burst) + Math.max(D.long * DEFEND.longBurst, D.flee * DEFEND.fleeBurst));
  if (burst > 0 && !(d.down > 0)) steer(d, tx, ty, dt * burst, { arrive: false, speedFrac: f });
}

// One step of a pursuer about to meet a runner, under control. False while
// he is too far off or has to run him down, and the chase goes on.
// (`far`: the reach on a zone read keep, 0 on a scramble.)
function control(state, D, d, dt, tx, ty, v, more, g, seen, bust, far = 0) {
  if (g > DEFEND.bControlAt + 2) return false;
  const qb = state.qb;
  const m = man(state, D, d);
  const ux = (qb.x - d.x) / g;
  const uy = (qb.y - d.y) / g;
  const nx = -uy;
  const ny = ux;
  const qs = speedOf(qb);
  const into = -(qb.vx * ux + qb.vy * uy); // the runner's speed toward him
  const front = qs > 1 ? into / qs : 0;
  const reach = far || (state.qbRunner || d.y > state.los ? DEFEND.bReach : DEFEND.reach);
  const room = Math.max(0, g - reach);
  const now = into + d.vx * ux + d.vy * uy;
  const when = room / Math.max(now, into + 3, 5);
  const on = !!m.ctl;
  if (into < (on ? -3 : -2) || g > DEFEND.bControlAt + (on ? 2 : 0) || (when > DEFEND.bControl + (on ? 0.4 : 0) && g > 3)) return false;
  const a = d.attrs;
  const cap = Math.min(a.speed * 1.05, v) * (d.fatigue ?? 1) * (d.held ?? 1);
  // The closing speed he allows himself here.
  const side = clamp(1 - front, 0, 1);
  const odd = 1 + (far ? DEFEND.bKeepVary : DEFEND.bCloseVary) * (2 * ((d.ai && d.ai.expand) ?? 0.5) - 1);
  const c0 = lerp(far ? DEFEND.bKeepClose : DEFEND.bClose, DEFEND.bCloseSide, side) * odd;
  const rate = Math.min(c0 + DEFEND.bCloseMost, Math.sqrt(c0 * c0 + 2 * DEFEND.bCloseShed * Math.max(0, room - DEFEND.bSet)));
  // He keeps coming, unless that would make the hit too hard.
  const over = (far ? DEFEND.bKeepOver : DEFEND.bGiveOver) * odd + (rate - c0);
  const least = far ? Math.min(DEFEND.bKeepCome, Math.max(0, over - into)) : Math.min(DEFEND.bCome, Math.max(-DEFEND.bGive, over - into));
  let wn = Math.max(rate - into, least);
  // Across the line between them: on his pursuit angle further off, with
  // the runner as he nears.
  const ax = tx - d.x;
  const ay = ty - d.y;
  const al = hypot(ax, ay) || 1;
  const chaseN = ((ax * ux + ay * uy) / al) * cap;
  const chaseT = ((ax * nx + ay * ny) / al) * cap;
  const withT = seen.vx * nx + seen.vy * ny;
  const w = clamp((DEFEND.bControl - when) / Math.max(0.1, DEFEND.bControl - DEFEND.bMatch), 0, 1) * (1 - 0.6 * bust);
  // Further off he comes no faster than the chase itself would.
  wn = Math.min(wn, lerp(Math.max(chaseN, least), Math.max(wn, least), w));
  let wt = lerp(chaseT, withT, w);
  const top = Math.max(cap, Math.min(a.speed, qs + 1.5) * (d.fatigue ?? 1) * (d.held ?? 1));
  // He can't run with a man crossing faster than he can: chase on.
  if (Math.abs(withT) > top && front < 0.3 && !on) return false;
  // Running with him comes first, short of what it takes to close.
  const most = Math.sqrt(Math.max(0, top * top - Math.min(top, DEFEND.bCome * 2) * Math.min(top, DEFEND.bCome * 2)));
  wt = clamp(wt, -most, most);
  const left = Math.sqrt(Math.max(0, top * top - wt * wt));
  wn = clamp(wn, -left, left);
  m.ctl = true;
  const wx = ux * wn + nx * wt;
  const wy = uy * wn + ny * wt;
  const ws = hypot(wx, wy);
  const sp = speedOf(d);
  const hard = 1 + more * DEFEND.bBurst;
  const speeding = ws > sp && (sp < 1.6 || (wx * d.vx + wy * d.vy) / (ws * sp) > 0.7);
  const lim = speeding ? Math.max(2.5, a.accel * DEFEND.bRunDrive * hard * (1 - sp / (a.speed * 1.03))) : ws > sp * 0.85 ? a.lat * DEFEND.bShuffle : a.decel * DEFEND.bPlant;
  easePair(d, wx, wy, (far ? Math.min(lim, DEFEND.bKeepEase) : lim) * dt);
  if (d.kin) {
    d.kin.want = ws;
    d.kin.asked = true;
  }
  if (front > 0.2 && ws < 4.5) d.faceTarget = { x: qb.x, y: qb.y };
  if (state.breakdowns) {
    if (d.gathering != null) {
      if (front < 0) ungather(state, d);
      else gathers(state, d);
    } else if (front > 0.3 && when < DEFEND.bShow && when > 0.1) gathers(state, d);
  }
  return true;
}

// The same for a pursuer of a quarterback who kept the ball on a zone read,
// which free scrambling leaves out. (tx, ty) and v are his chase's. False
// leaves him to that chase.
export function keepGather(state, d, dt, tx, ty, v) {
  if (!state.rpoRun || !state.qbRunner || state.phase !== "live") return false;
  const K = state.rpoRun.meet || (state.rpoRun.meet = { men: {} });
  const qb = state.qb;
  const g = hypot(qb.x - d.x, qb.y - d.y);
  if (state.solid && !(K.men[d.id] && K.men[d.id].ctl) && overTop(state, d, tx, ty, v, dt)) {
    if (d.gathering != null) ungather(state, d);
    noteGait(state, d);
    return true;
  }
  if (g > 1e-6 && !(d.tackleCd && state.t < d.tackleCd) && control(state, K, d, dt, tx, ty, v, 0, g, qb, 0, DEFEND.bKeepReach)) {
    noteGait(state, d);
    return true;
  }
  const m = K.men[d.id];
  if (m && m.ctl) {
    m.ctl = false;
    if (d.gathering != null) ungather(state, d);
  }
  return false;
}

// Whether `d` has gathered and has that quarterback in reach.
export function keepReaches(state, d) {
  const K = state.rpoRun.meet;
  const m = K && K.men[d.id];
  return !!m && !!m.ctl && !(d.blockedUntil > state.t) && hypot(d.x - state.qb.x, d.y - state.qb.y) <= DEFEND.bKeepReach;
}

// After contact a keeper gets a little less of the usual ground.
export function keepStruggle(state) {
  const T = state.tackle;
  if (!T || T.carrier !== state.qb.id) return;
  T.spot.x = T.at.x + (T.spot.x - T.at.x) * DEFEND.bKeepGain;
  T.spot.y = T.at.y + (T.spot.y - T.at.y) * DEFEND.bKeepGain;
}

// The share of his top speed a runner gathers to before a tackler in his
// path (D.brace, read by free-scramble.js). A cut that takes the man off
// his path lets him go again.
function readBrace(state, D, dt) {
  const qb = state.qb;
  const k = state.free.body;
  const qs = speedOf(qb);
  let most = 0;
  if (qs > 3 && k && DEFEND.bBrace < 1) {
    // Where he is steering counts as much as where he is going.
    let hx = qb.vx / qs + (k.ux || 0);
    let hy = qb.vy / qs + (k.uy || 0);
    const hl = hypot(hx, hy);
    if (hl > 0.3) {
      hx /= hl;
      hy /= hl;
      for (const d of state.defense) {
        if (d.down > 0 || d.blockedUntil > state.t || (d.tackleCd && state.t < d.tackleCd)) continue;
        const dx = d.x - qb.x;
        const dy = d.y - qb.y;
        if (Math.abs(dx) > 9 || Math.abs(dy) > 9) continue;
        const along = dx * hx + dy * hy;
        if (along <= 0.3) continue;
        const m = D.men[d.id];
        if (!d.rush && (!m || m.chase === null)) continue;
        const closing = Math.max(qs * 0.8, qs - (d.vx * hx + d.vy * hy));
        const when = Math.max(0, along - DEFEND.bReach) / closing;
        if (when >= DEFEND.bBraceFor) continue;
        const across = Math.abs(dx * hy - dy * hx + (d.vx * hy - d.vy * hx) * Math.min(when, 0.4));
        const w = clamp((1 - when / DEFEND.bBraceFor) * 2, 0, 1) * clamp(1 - (across - DEFEND.bBraceWide) / 1.2, 0, 1);
        if (w > most) most = w;
      }
    }
  }
  const to = lerp(1, DEFEND.bBrace, most);
  D.brace += clamp(to - D.brace, -1.2 * dt, 1.2 * dt);
}

function ungather(state, d) {
  const b = state.breakdowns && state.breakdowns[d.gathering];
  if (b && b.t1 > state.t) b.t1 = Math.max(state.t, b.t0 + 0.15);
  d.gathering = null;
}

// A tackler gathering before contact, on the record contact.js keeps.
function gathers(state, d) {
  const list = state.breakdowns;
  if (d.gathering == null && list.length < 30) {
    d.gathering = list.length;
    list.push({ id: d.id, t0: state.t, t1: state.t + CONTACT.breakFor });
  }
  if (d.gathering != null && list[d.gathering]) list[d.gathering].t1 = Math.max(list[d.gathering].t1, state.t);
}

// The pressure read once the defense is awake. Inside the pocket it is the
// rush as it stood before he broke, so a break out of a clean pocket doesn't
// read as one forced by pressure. Outside it, running away buys some time,
// never all of it, and blocks about to be shed and defenders coming from
// coverage count.
export function freePressure(state, read) {
  const D = defOf(state);
  if (!D) return read;
  const inside = !state.scramble && !state.qbRunner;
  if (D.awake === null && !(inside && D.cutAny)) return read;
  const qb = state.qb;
  let best = Infinity;
  let from = null;
  const body = measured(state);
  const held = 0.35 + (body ? POCKET.held : 0);
  for (const d of inside ? state.rushers : state.defense) {
    const m = D.men[d.id];
    if (!d.rush && !(m && m.chase !== null)) continue;
    const g = gap(d, qb);
    const away = g > 1e-6 ? Math.max(0, (qb.vx * (qb.x - d.x) + qb.vy * (qb.y - d.y)) / g) : 0;
    const top = Math.max(4, oldLegs(d).speed * 0.9);
    const rs = d.rush;
    let ttc;
    if (inside) {
      ttc = g / Math.max(1, (body ? POCKET.close : top) - away);
      const win = m && m.win0 !== null ? m.win0 : rs.winT;
      const owed = m && m.cut0 ? m.win0 - rs.engagedT - (state.t - m.cut0) : 0;
      if (rs.phase === "engaged") ttc += Math.min(3, Math.max(0, win - rs.engagedT)) * 0.7 + held;
      else if (rs.phase === "approach") ttc += Math.min(3, win) * 0.7 + 0.35;
      else if (owed > 0) ttc += Math.min(3, owed) * 0.7 + held;
    } else {
      ttc = g / Math.max(DEFEND.ttcFloor, top - away * DEFEND.ttcAway) + Math.max(0, d.down);
      if (rs && rs.phase === "engaged") {
        const left = m && m.shedAt !== null ? Math.max(0, m.shedAt - state.t) : Math.min(DEFEND.shed, Math.max(0, rs.winT - rs.engagedT));
        ttc += left * 0.7 + 0.35;
      } else if (rs && rs.phase === "approach") ttc += Math.min(DEFEND.shed, rs.winT) * 0.7 + 0.35;
    }
    if (ttc < best) {
      best = ttc;
      from = d;
    }
  }
  if (!from) return read;
  const level = best < 0.45 ? "hurried" : best < 1.0 ? "muddy" : "clean";
  return { ttc: best, level, angle: atan2(from.y - qb.y, from.x - qb.x), rusherId: from.id };
}

// ---------------------------------------------------------------- coverage

function readCover(state, D) {
  const f = state.free;
  const qb = state.qb;
  const t = state.t;
  const depth = state.los - qb.y;
  const age = t - D.awake;
  const late = clamp(((D.runAt ?? t) - DEFEND.lateFrom - later(state)) / DEFEND.lateOver, 0, 1);
  const quick = lerp(1, DEFEND.lateRead, late) * (D.sneak ? DEFEND.sneakRead : 1) * (D.fit ? fitOf(D, state).run : 1);
  if (D.fit && D.fit !== "boot") loosen(state, D);

  for (const d of state.defense) {
    if (!isCover(d)) continue;
    const m = man(state, D, d);
    if (m.on === null) m.on = D.awake + (kindOf(state, d) === "man" ? DEFEND.manRead : DEFEND.coverRead) * vary(d);
  }

  if (state.qbRunner) {
    for (const d of state.defense) {
      if (!isCover(d)) continue;
      const m = D.men[d.id];
      if (m.chase !== null) continue;
      const kind = kindOf(state, d);
      const sees = !!d.faceTarget || Math.abs(angleDiff(d.facing, atan2(qb.y - d.y, qb.x - d.x))) < 1.3;
      let wait = kind === "man" ? DEFEND.runMan : DEFEND.runZone;
      if (!sees) wait += DEFEND.runZone * 0.5;
      // He had already begun to read the attack on the line.
      const early = f.threat !== null && !aided(D) ? Math.min(wait * 0.5, Math.max(0, D.runAt - f.threat)) : 0;
      wait = (wait * vary(d) + gap(d, qb) * DEFEND.runFar) * quick - early;
      if (D.bust && gap(d, qb) > DEFEND.bustNear) wait += DEFEND.bustRead * vary(d) * busted(state, D);
      else if (!D.fit) wait *= DEFEND.tightRead * (outOfEscape(state) ? DEFEND.bTuckRead : 1);
      if (m.force || t - D.runAt >= wait) go(m, t, "run");
    }
    fillSides(state, D);
    return;
  }

  // Let go of a chase the quarterback has called off.
  let trig = 0;
  let hunt = 0;
  for (const d of state.defense) {
    if (!isCover(d)) continue;
    const m = D.men[d.id];
    if (m.chase === null) continue;
    if (m.why === "trig") {
      if (f.threat !== null || gap(d, qb) < DEFEND.peel) m.until = t + DEFEND.hold;
      else if (t > m.until) {
        m.chase = null;
        m.why = null;
        continue;
      }
      trig++;
    } else hunt++;
  }

  if (D.fit) readFit(state, D, depth);

  const body = measured(state);
  const seen = outOfEscape(state);
  const most = DEFEND.trigMax + (late > 0.6 ? 1 : 0) + (body ? DEFEND.bTrig : 0) + (seen ? DEFEND.bTuckMore : 0);
  if (!D.fit && f.threat !== null && trig < most) {
    const since = t - f.threat;
    const cross = { x: qb.x + qb.vx * clamp(depth / Math.max(qb.vy, 2), 0, 1), y: state.los };
    const cands = [];
    for (const d of state.defense) {
      if (!isCover(d) || d.down > 0) continue;
      const m = D.men[d.id];
      if (m.chase !== null) continue;
      const g = gap(d, qb);
      const more = DEFEND.lateRange * late + (body ? DEFEND.bTrigRange : 0);
      if (g > DEFEND.trigRange + more || d.y - state.los > DEFEND.trigDepth + more) continue;
      const kind = kindOf(state, d);
      const wait = kind === "man" ? DEFEND.trigMan : kind === "deep" ? DEFEND.trigDeep : DEFEND.trigZone;
      if (kind === "man" && depth > DEFEND.trigManDepth + (body ? DEFEND.bTrigMan : 0)) continue;
      if (since < (wait * vary(d) * quick + DEFEND.graceTrig * D.grace) * (body ? DEFEND.bTrigWait : 1) * (seen ? DEFEND.bTuckRead : 1) + (aided(D) ? DEFEND.aidTrig * (body ? DEFEND.bAidTrig * (f.tuck ? DEFEND.bTuckTrig : 1) : 1) : 0)) continue;
      cands.push({ m, k: gap(d, cross) + (kind === "under" ? 0 : 4) });
    }
    cands.sort((a, b) => a.k - b.k);
    for (const c of cands) {
      if (trig >= most) break;
      go(c.m, t, "trig");
      c.m.until = t + DEFEND.hold;
      trig++;
    }
  }

  // A defender the quarterback runs right up to outside the pocket. (On a
  // screen he waits with the rally on an assisted move.)
  if (state.scramble && !(D.aid && onScreen(state, D) && (D.fitAt === null || t - D.fitAt < DEFEND.graceAid))) {
    for (const d of state.defense) {
      if (!isCover(d)) continue;
      const m = D.men[d.id];
      if (m.chase !== null || t < m.on) continue;
      const r = manOf(state, d);
      if (r && r.y - state.los > 6) continue;
      if (gap(d, qb) < DEFEND.peel) {
        go(m, t, "trig");
        m.until = t + DEFEND.hold;
      }
    }
  }

  // Breaking wide from close behind the line, where the rush has no room to
  // turn him in: the nearest defender on that side comes to set the edge.
  if (DEFEND.force > 0 && D.low && state.scramble && D.side && !D.forced && age > DEFEND.force) {
    let pick = null;
    let bk = Infinity;
    const at = { x: qb.x + qb.vx * 0.8, y: state.los };
    for (const d of state.defense) {
      if (!isCover(d) || d.down > 0) continue;
      const m = D.men[d.id];
      if (m.chase !== null || (d.x - state.ballX) * D.side < -2) continue;
      const g = gap(d, at);
      if (g > DEFEND.forceRange) continue;
      const kind = kindOf(state, d);
      if (kind === "man" && age < DEFEND.force * DEFEND.forceMan) continue;
      const k = g + (kind === "under" ? 0 : 5);
      if (k < bk) {
        bk = k;
        pick = m;
      }
    }
    if (pick) {
      pick.force = true;
      D.forced = true;
    }
  }

  // A long chase, or one going deep: a spare defender comes to finish it.
  const due = D.flee > 0.3 ? DEFEND.huntFlee : DEFEND.hunt;
  if (state.scramble && age > due && hunt < DEFEND.huntMax + (D.long > 0.8 ? 1 : 0)) {
    let pick = null;
    let bk = Infinity;
    for (const d of state.defense) {
      if (!isCover(d)) continue;
      const m = D.men[d.id];
      if (m.chase !== null) continue;
      const kind = kindOf(state, d);
      const k = gap(d, qb) + (kind === "under" ? 0 : kind === "deep" ? 12 : 10) + (m.mark ? 5 : 0);
      if (k < bk) {
        bk = k;
        pick = m;
      }
    }
    if (pick) go(pick, t, "hunt");
  }

  if (t >= D.planAt) {
    D.planAt = t + DEFEND.replan;
    plan(state, D);
  }
}

// Plays the defense rallies on: boots, screens, and screens off a deep drift.
function fitKind(state) {
  if (state.drop.boot) return "boot";
  if (!state.screen || state.screen.option) return null;
  return state.drop.setDepth >= DEFEND.scrDeep ? "deep" : "scr";
}

// A called screen on the measured clock.
const onScreen = (state, D) => (D.fit === "scr" || D.fit === "deep") && measured(state);
// The share of the way out left on such a play.
const fitShare = (state, D) => (D.fit === "deep" && measured(state) ? DEFEND.bDeepFit : DEFEND.graceFit);

// The knobs for that kind of play.
function fitOf(D, state) {
  const body = measured(state);
  if (D.fit === "boot") return { read: DEFEND.bootRead, man: DEFEND.bootMan, most: DEFEND.bootMax, range: DEFEND.bootRange, run: DEFEND.bootRun, pace: DEFEND.bootPace, burst: DEFEND.bootBurst };
  if (D.fit === "deep") return { read: DEFEND.scrDeepRead, man: 0, most: DEFEND.scrDeepMax, range: DEFEND.scrRange, run: body ? DEFEND.bDeepRun : DEFEND.scrDeepRun, pace: DEFEND.runPace, burst: DEFEND.scrDeepBurst };
  return { read: DEFEND.scrRead, man: 0, most: DEFEND.scrMax, range: DEFEND.scrRange, run: body ? DEFEND.bScrRun : DEFEND.scrRun, pace: DEFEND.scrPace, burst: DEFEND.scrBurst };
}

// The defenders nearest where he will cross come down to meet him: on a
// boot while he attacks the line, on a screen once he has broken out.
function readFit(state, D, depth) {
  const f = state.free;
  const qb = state.qb;
  const t = state.t;
  const boot = D.fit === "boot";
  if (D.fitAt === null) {
    if (f.threat !== null || (!boot && (state.scramble || t - D.awake >= DEFEND.scrInside))) D.fitAt = t;
    else return;
  } else if (boot && f.threat === null) {
    D.fitAt = null;
    for (const id in D.men) if (D.men[id].why === "fit") Object.assign(D.men[id], { chase: null, why: null });
    return;
  }
  const K = fitOf(D, state);
  let n = 0;
  for (const id in D.men) if (D.men[id].why === "fit") n++;
  if (n >= K.most) return;
  const since = t - D.fitAt - n * DEFEND.fitNext - (D.aid && !boot ? DEFEND.graceAid : 0);
  const cross = { x: qb.x + qb.vx * clamp(depth / Math.max(qb.vy, 3), 0, 1.2), y: state.los + 2 };
  let pick = null;
  let bk = Infinity;
  for (const d of state.defense) {
    if (!isCover(d) || d.down > 0 || d.blockedUntil > t) continue;
    const m = D.men[d.id];
    if (m.why === "fit") continue;
    const g = gap(d, cross);
    if (g > K.range) continue;
    const kind = kindOf(state, d);
    if (since < (K.read + (kind === "man" ? K.man : 0)) * vary(d)) continue;
    const k = g + (kind === "under" ? 0 : 2);
    if (k < bk) {
      bk = k;
      pick = m;
    }
  }
  if (pick) go(pick, t, "fit");
}

// Screen blocks are timed to the catch. With the ball kept, defenders
// work off them and aren't taken again at once.
function loosen(state, D) {
  const t = state.t;
  for (const d of state.defense) {
    if (!(d.blockedUntil > t)) continue;
    const until = D.held[d.id];
    if (until === d.blockedUntil) continue;
    if (until !== undefined && t < until + DEFEND.scrAgain) {
      d.blockedUntil = t;
      continue;
    }
    d.blockedUntil = D.held[d.id] = Math.min(d.blockedUntil, t + DEFEND.scrHold);
  }
}

// Whether a defender rallying to a bubble has seen the quarterback take off.
export function freeRally(state, d) {
  const D = awake(state);
  const m = D && D.men[d.id];
  return !!m && (m.chase !== null || (!!state.qbRunner && state.t - D.runAt > DEFEND.scrRead));
}

// The two nearest pursuers ahead of him after the first take a side each.
function fillSides(state, D) {
  const qb = state.qb;
  const near = [];
  for (const d of state.defense) {
    const m = D.men[d.id];
    if (!m) continue;
    m.fill = 0;
    if (m.chase === null || d.rush || d.down > 0 || d.y < qb.y) continue;
    near.push(d);
  }
  if (near.length < 2) return;
  near.sort((a, b) => gap(a, qb) - gap(b, qb));
  const first = near[0];
  const second = near[1];
  const s2 = second.x === first.x ? (second.x < qb.x ? -1 : 1) : Math.sign(second.x - first.x);
  D.men[second.id].fill = s2;
  if (near[2]) D.men[near[2].id].fill = -s2;
}

// How poorly the defense is still fitting this run, 0 to 1.
const busted = (state, D) => (D.bust ? clamp(Math.min(1 - (state.qb.y - state.los - DEFEND.bustFor) / DEFEND.bustOver, 1 + DEFEND.bustBy + later(state) + (measured(state) ? DEFEND.bBustBy : 0) - state.t), 0, 1) : 0);

const aided = (D) => D.aid && D.escape;
const outOfEscape = (state) => !!state.free.tuck && !!state.escapeDir;

function go(m, t, why) {
  m.chase = t;
  m.why = why;
  m.mark = null;
}

// How far the zones have slid with him.
function slide(state) {
  const qb = state.qb;
  const home = state.drop.boot ? state.dropTarget.x : state.ballX;
  return clamp(qb.x + qb.vx * DEFEND.driftLead - home, -30, 30);
}

function landmark(state, d, m) {
  const z = zoneOf(state, d);
  const deep = z && z.kind === "deep";
  const x0 = z ? z.lx : m.x0;
  const y0 = z ? z.ld : clamp(m.y0 - state.los, 5, 10);
  const sh = clamp(slide(state) * (deep ? DEFEND.driftDeep : DEFEND.drift), -DEFEND.driftMax, DEFEND.driftMax);
  return { x: inField(x0 + sh, 2), y: Math.min(state.los + y0, END_LINE_OPP - 2) };
}

// Who matches whom: deep men take the deepest threats near their slid
// landmark, underneath men the nearest receivers, leaning to his vision.
function plan(state, D) {
  const qb = state.qb;
  const taken = new Set();
  const free = [];
  for (const d of state.defense) {
    if (!isCover(d)) continue;
    const m = D.men[d.id];
    if (m.chase !== null || m.force) continue;
    const r = manOf(state, d);
    if (r) taken.add(r.id);
    else free.push(d);
  }
  const recs = state.receivers.filter((r) => out(r) && !taken.has(r.id));
  const pairs = [];
  for (const d of free) {
    const m = D.men[d.id];
    const deep = kindOf(state, d) === "deep";
    const L = landmark(state, d, m);
    for (const r of recs) {
      const px = r.x + r.vx * 0.5;
      const py = r.y + r.vy * 0.5;
      const dep = py - state.los;
      const g = hypot(px - d.x, py - d.y);
      const fromL = Math.abs(px - L.x);
      if (deep ? dep < DEFEND.deepFloor - 3 : dep > 20) continue;
      if (g > DEFEND.matchArea + (deep ? 6 : 0) && fromL > DEFEND.matchArea * 0.6) continue;
      const far = Math.max(0, hypot(px - qb.x, py - qb.y) - DEFEND.backside);
      let k = g + fromL * 0.5 + far * 0.6;
      if (deep) k -= dep * 0.5;
      if (m.mark === r.id) k -= 4;
      pairs.push({ d, r, k });
    }
  }
  pairs.sort((a, b) => a.k - b.k);
  const got = new Set();
  const has = new Set();
  for (const p of pairs) {
    if (got.has(p.d.id) || has.has(p.r.id)) continue;
    got.add(p.d.id);
    has.add(p.r.id);
    D.men[p.d.id].mark = p.r.id;
  }
  for (const d of free) if (!got.has(d.id)) D.men[d.id].mark = null;
}

// Run with a moving spot: match its pace and close the gap to it.
function track(d, tx, ty, vx, vy, dt, pace) {
  tx = inField(tx, 0.8);
  ty = Math.min(ty, END_LINE_OPP - 0.8);
  const dx = tx - d.x;
  const dy = ty - d.y;
  const g = hypot(dx, dy);
  const top = topOf(d) * pace * (d.fatigue ?? 1);
  if (g > 5) {
    const t = Math.min(0.8, g / top);
    legs(d, inField(tx + vx * t, 0.8), Math.min(ty + vy * t, END_LINE_OPP - 0.8), dt, { arrive: false, speedFrac: pace });
    return;
  }
  const close = Math.min(top, Math.sqrt(2 * decOf(d) * 0.6 * g), g * 4);
  const wx = vx + (g > 1e-6 ? (dx / g) * close : 0);
  const wy = vy + (g > 1e-6 ? (dy / g) * close : 0);
  const w = hypot(wx, wy);
  if (d.attrs.body === 2) {
    if (d.down > 0) return bodySteer(d, tx, ty, dt);
    if (w < 0.05) return bodyBrake(d, dt);
    RUN.speed = Math.min(w, top) / (d.fatigue ?? 1);
    RUN.cruise = Math.max(RUN.speed, d.attrs.speed * 0.8);
    RUN.drive = DEFEND.bCover;
    RUN.turn = DEFEND.bCoverTurn;
    RUN.brake = DEFEND.bCoverTurn;
    RUN.free = false;
    return bodyMove(d, wx, wy, 1, dt, RUN);
  }
  if (w < 0.05) return brake(d, dt);
  steer(d, d.x + wx * 10, d.y + wy * 10, dt, { arrive: false, speedFrac: (Math.min(w, top) / top) * pace });
}

// Eyes on the quarterback while that costs little; otherwise turn and run.
function eyes(state, d, tx, ty) {
  const qb = state.qb;
  const g = hypot(tx - d.x, ty - d.y);
  const look = atan2(qb.y - d.y, qb.x - d.x);
  const run = g > 1.5 ? atan2(ty - d.y, tx - d.x) : atan2(d.vy, d.vx);
  const easy = (g < 1.5 && speedOf(d) < 3) || Math.abs(angleDiff(look, run)) < (d.attrs.body === 2 ? 0.8 : 1.0);
  d.faceTarget = easy ? { x: qb.x, y: qb.y } : null;
}

// A coverage defender's step while the ball is held, asked before the
// engine's own pursuit of a running QB. `kit`: log(state, kind, text),
// coverageStep(state, d, dt).
export function freeCover(state, d, dt, kit) {
  if (!coverStep(state, d, dt, kit)) return false;
  keepInBounds(d, dt);
  noteGait(state, d);
  // In the red zone he pulls up inside the end line, as in defenderStep.
  if (state.los >= 80 && d.vy > 0) d.vy = Math.min(d.vy, Math.sqrt(2 * decOf(d) * Math.max(0, END_LINE_OPP - 0.6 - d.y)));
  return true;
}

// Stay inside the sideline floor coverage.js holds defenders to (0.35 yd).
const FLOOR = 0.4;
function keepInBounds(d, dt) {
  const dec = Math.max(1, decOf(d));
  if (d.vx < 0) d.vx = -Math.min(-d.vx, Math.max(0, (d.x - FLOOR) / dt), Math.sqrt(2 * dec * Math.max(0, d.x - FLOOR)) + 1);
  else if (d.vx > 0) {
    const room = Math.max(0, FIELD_WIDTH - FLOOR - d.x);
    d.vx = Math.min(d.vx, room / dt, Math.sqrt(2 * dec * room) + 1);
  }
}

function coverStep(state, d, dt, kit) {
  const D = awake(state);
  if (!D || !isCover(d)) return false;
  const m = D.men[d.id];
  if (!m) return false;
  const qb = state.qb;
  const t = state.t;
  if (m.chase !== null) {
    chase(state, D, d, dt, { pace: DEFEND.runPace, over: d.y - qb.y > 10, fill: m.fill || 0 });
    return true;
  }
  if (m.force && !state.qbRunner) {
    if (state.free.threat !== null || gap(d, qb) < DEFEND.forceFrom) {
      m.force = false;
      go(m, t, "trig");
      m.until = t + DEFEND.hold;
      chase(state, D, d, dt, { pace: DEFEND.runPace });
      return true;
    }
    const tx = inField(qb.x + qb.vx * 0.7 + D.side * 2, 1.5);
    const ty = state.los + DEFEND.forceHold;
    eyes(state, d, tx, ty);
    legs(d, tx, ty, dt, { speedFrac: 0.9 });
    return true;
  }
  if (state.qbRunner) {
    // Still reading it: carry on as he was.
    if (kit && kit.coverageStep) {
      kit.coverageStep(state, d, dt);
      return true;
    }
    return false;
  }
  if (t < m.on) return false;
  // Inside the pocket the coverage plays on as called until he leaves it.
  if (!state.scramble) return false;
  const a = d.ai.assign;
  // A man whose receiver stayed in may still add on to the rush.
  if (a.t === "man" && (a.addOn || a.addOn === undefined) && !manOf(state, d) && state.byId[a.targetId] && state.byId[a.targetId].status === "blocking") return false;

  const r = manOf(state, d);
  if (r) {
    plaster(state, d, r, dt);
    return true;
  }
  if (a.t === "spy") {
    d.faceTarget = { x: qb.x, y: qb.y };
    legs(d, qb.x + qb.vx * 0.4, Math.max(state.los + 3, qb.y + 6), dt);
    return true;
  }
  const mark = m.mark ? state.byId[m.mark] : null;
  const deep = kindOf(state, d) === "deep";
  const L = landmark(state, d, m);
  if (!mark) {
    // Nobody to take: drift with him, squeezing toward the middle of his vision.
    let tx = L.x;
    let ty = L.y;
    if (!deep) {
      tx = lerp(L.x, inField(qb.x + qb.vx * 0.6, 3), 0.35);
      ty = Math.max(state.los + 4, Math.min(L.y, state.los + 9));
    }
    eyes(state, d, tx, ty);
    legs(d, tx, ty, dt, { speedFrac: DEFEND.driftPace, brakeScale: 0.6 });
    return true;
  }
  const seen = delayedState(mark, t, d.ai.react * DEFEND.matchLag);
  const lx = qb.x - seen.x;
  const ly = qb.y - seen.y;
  const l = hypot(lx, ly) || 1;
  let tx;
  let ty;
  if (deep) {
    tx = seen.x + seen.vx * 0.3 + clamp((L.x - seen.x) * 0.2, -2, 2);
    ty = Math.max(seen.y + seen.vy * 0.3 + DEFEND.deepOver, Math.min(state.los + DEFEND.deepFloor, END_LINE_OPP - 2));
  } else {
    const lean = clamp((qb.x - seen.x) * 0.1, -DEFEND.matchLean, DEFEND.matchLean);
    tx = seen.x + (lx / l) * DEFEND.matchUnder + lean;
    ty = Math.max(state.los + 2, seen.y + (ly / l) * DEFEND.matchUnder);
  }
  eyes(state, d, tx, ty);
  track(d, tx, ty, seen.vx, seen.vy, dt, DEFEND.matchPace);
  return true;
}

// Stay on his hip, between him and the quarterback when under him and on
// top of him when he climbs.
function plaster(state, d, r, dt) {
  const qb = state.qb;
  const seen = delayedState(r, state.t, d.ai.react * DEFEND.plasterLag);
  const lx = qb.x - seen.x;
  const ly = qb.y - seen.y;
  const l = hypot(lx, ly) || 1;
  const climbs = seen.vy > 3;
  const k = DEFEND.plasterGap;
  const tx = seen.x + (lx / l) * k;
  let ty = climbs ? seen.y + k : seen.y + (ly / l) * k;
  ty = Math.max(ty, state.los + 1);
  d.faceTarget = null;
  track(d, tx, ty, seen.vx, seen.vy, dt, DEFEND.plasterPace);
}

// ---------------------------------------------------------------- blockers

// A blocker's step.
export function freeBlock(state, b, dt) {
  const D = awake(state);
  if (!D || !b.block || state.phase !== "live") return false;
  const r = b.block.rusherId ? state.byId[b.block.rusherId] : null;
  if (r && r.rush && r.rush.phase !== "free") return false;
  // A spare blocker gets one chip in, and then the chase has gone by him.
  const helper = b.block.help && !r;
  if (helper ? state.t - D.awake < DEFEND.chipFor : !state.scramble) return false;
  // Beaten: trail the play after his man, as linemen do on a scramble.
  const qb = state.qb;
  const to = r || qb;
  const tx = lerp(b.home.x, to.x, 0.7);
  const ty = clamp(lerp(state.los - 2, to.y, 0.5), state.los - 10, state.los + 1);
  legs(b, tx, ty, dt, { speedFrac: DEFEND.blockTrail });
  return true;
}

// ---------------------------------------------------------------- receivers

// Spots in his vision: [yards toward the side he goes, yards downfield].
const SPOTS = [
  { o: 7, d: 24, k: "rail" },
  { o: 8, d: 6, k: "flat" },
  { o: 2, d: 12.5, k: "mid" },
  { o: -1, d: 25, k: "post" },
  { o: -5, d: 7, k: "trail" },
  { o: -9, d: 15, k: "back" },
];
const RAIL = 0;
const spotDepth = (s) => (s.k === "rail" ? DEFEND.rail : s.k === "post" ? DEFEND.post : s.k === "mid" ? DEFEND.drillMid : s.d);

function frameX(state, D, side, qx = state.qb.x, flow = D.flow) {
  let x = qx + clamp(flow, -8, 8) * DEFEND.drillLead + side * DEFEND.drillSide;
  const e = state.qbEyes;
  // (Eyes locked on a receiver would only chase the spot he is running to.)
  if (state.setup.playerEyes && e && !e.id && !e.fallback && Number.isFinite(e.angle)) {
    const c = cos(e.angle);
    x += clamp(c * 16, -12, 12) * DEFEND.drillEyes;
  }
  return inField(x, 8);
}

const drillTop = () => END_LINE_OPP - DEFEND.drillBack;

// Where a spot sits across the field with the frame at `fx`. Near the
// sideline the frame folds back inside.
function spotX(s, fx, side) {
  let x = fx + side * (s.k === "rail" ? DEFEND.railOut : s.o);
  const e = DEFEND.drillEdge;
  if (x > FIELD_WIDTH - e) x = FIELD_WIDTH - e - (x - (FIELD_WIDTH - e)) * 0.5;
  if (x < e) x = e + (e - x) * 0.5;
  return inField(x, e);
}

function spotAt(state, D, slot) {
  const s = SPOTS[slot];
  const room = drillTop() - state.los;
  const squeeze = room < 24 ? Math.max(0.3, room / 24) : 1;
  return { x: spotX(s, D.frame.x, D.frame.side), y: Math.min(drillTop(), state.los + spotDepth(s) * squeeze) };
}

// Yards of grass over a receiver headed for (x, y), leaving out defenders
// trailing him.
function roomOver(state, r, x, y) {
  let room = 12;
  for (const d of state.defense) {
    if (!isCover(d) || d.y < r.y - 1) continue;
    room = Math.min(room, hypot(d.x + d.vx * 0.6 - x, Math.max(0, d.y + d.vy * 0.6 - y)));
  }
  return room;
}

// Who takes the rail: a receiver on his side. Short goes long and deep
// comes back, unless nobody is over the deep man.
function railMan(state, D, recs) {
  const at = spotAt(state, D, RAIL);
  let pick = null;
  let best = Infinity;
  for (const r of recs) {
    if (r.pos === "RB" || r.pos === "FB") continue;
    const over = r.y - state.los - DEFEND.railFrom;
    const free = over > 0 && roomOver(state, r, lerp(r.x, at.x, 0.5), Math.max(r.y + 8, at.y)) > DEFEND.railRoom;
    let k = Math.abs(r.x + r.vx * 0.6 - at.x) * 0.8 + (free ? 0 : Math.abs(over)) - r.vy * 0.5;
    const was = D.drill[r.id];
    if (was && was.slot === RAIL) k -= 6;
    if (k < best) {
      best = k;
      pick = r;
    }
  }
  return pick;
}

// How deep the rail has climbed by `t`.
const railY = (s, t) => Math.min(s.top, s.y0 + s.climb * Math.max(0, t - s.t0));

function assign(state, D) {
  const recs = state.receivers.filter(out);
  const pairs = [];
  const deep = railMan(state, D, recs);
  if (deep) pairs.push({ r: deep, i: RAIL, k: -Infinity });
  for (const r of recs) {
    if (r === deep) continue;
    const px = r.x + r.vx * 0.6;
    const py = r.y + r.vy * 0.6;
    const dep = r.y - state.los;
    // Short goes long, deep comes back.
    const want = dep < 8 ? dep + DEFEND.drillUp + 3 : dep > 16 ? dep - DEFEND.drillCome : dep;
    SPOTS.forEach((s, i) => {
      if (i === RAIL) return;
      const p = spotAt(state, D, i);
      let k = hypot(p.x - px, p.y - py) + Math.abs(p.y - state.los - want) * 0.8;
      if (s.k === "post") k -= DEFEND.postPull;
      // The spots on his side come first.
      if (s.k === "flat" || s.k === "mid") k -= DEFEND.nearPull;
      if (r.pos === "RB" || r.pos === "FB") k += s.d > 14 ? 8 : -2;
      if (i >= recs.length) k += 6;
      const was = D.drill[r.id];
      if (was && was.slot === i) k -= 3;
      pairs.push({ r, i, k });
    });
  }
  pairs.sort((a, b) => a.k - b.k);
  const used = new Set();
  const done = new Set();
  for (const p of pairs) {
    if (used.has(p.i) || done.has(p.r.id)) continue;
    used.add(p.i);
    done.add(p.r.id);
    const at = spotAt(state, D, p.i);
    const vsMan = state.defense.some((d) => isCover(d) && d.ai.assign.t === "man" && d.ai.assign.targetId === p.r.id);
    const s = (D.drill[p.r.id] = { slot: p.i, x: at.x, y: at.y, wx: 0, wy: 0, look: state.t + DEFEND.drillLook * 0.5, man: vsMan, roam: 1 });
    if (p.i === RAIL) {
      // Read once, so the ball is led where he is going: with grass over
      // him he keeps climbing, capped he works across at the rail's depth.
      const climbs = roomOver(state, p.r, at.x, Math.max(at.y, p.r.y + 6)) > DEFEND.railRoom;
      const top = climbs ? Math.max(at.y, Math.min(drillTop(), state.los + DEFEND.railMax)) : at.y;
      const y0 = climbs ? Math.max(at.y, Math.min(top, p.r.y + 6)) : at.y;
      Object.assign(s, { t0: state.t, y0, top, climb: DEFEND.railClimb, y: y0, now: state.t, climbs });
    }
  }
}

function readDrill(state, D, dt) {
  if (!state.scramble || state.qbRunner) return;
  const t = state.t;
  if (!D.drill) {
    const side = Math.abs(D.flow) > 1.5 ? Math.sign(D.flow) : state.scramble.dir || 1;
    D.frame = { x: frameX(state, D, side), side, flip: 0 };
    D.drill = {};
    assign(state, D);
  }
  const F = D.frame;
  if (D.flow * F.side < -3) F.flip += dt;
  else F.flip = Math.max(0, F.flip - dt);
  if (F.flip > DEFEND.drillFlip) {
    F.side = -F.side;
    F.flip = 0;
    assign(state, D);
  }
  const want = frameX(state, D, F.side);
  F.x += clamp(want - F.x, -DEFEND.drillFollow * dt, DEFEND.drillFollow * dt);

  for (const id in D.drill) {
    const s = D.drill[id];
    const r = state.byId[id];
    const at = spotAt(state, D, s.slot);
    const rail = s.slot === RAIL;
    if (rail) {
      at.y = railY(s, t);
      s.now = t;
    }
    if (t >= s.look) {
      s.look = t + DEFEND.drillLook;
      findWindow(state, D, r, s, at);
    }
    const tx = inField(at.x + s.wx, DEFEND.drillEdge);
    const ty = clamp(at.y + s.wy, Math.min(state.los + 3, drillTop()), drillTop());
    // The spot glides, so nobody jerks after it.
    const dx = tx - s.x;
    const dy = ty - s.y;
    const g = hypot(dx, dy);
    const max = DEFEND.drillFollow * 1.3 * dt;
    const k = g > max ? max / g : 1;
    s.x += dx * k;
    s.y += dy * k;
  }
}

// Slide off the spot into the open grass near it, clear of teammates.
function findWindow(state, D, r, s, at) {
  if (s.slot === RAIL) return seekDeep(state, D, r, s, at);
  if (hypot(r.x - at.x, r.y - at.y) > 10) {
    s.wx = 0;
    s.wy = 0;
    return;
  }
  const w = DEFEND.drillWindow;
  if (s.man) {
    // Against man he keeps moving across the defender's face.
    if (hypot(r.x - s.x, r.y - s.y) < 2.5) s.roam = -s.roam;
    s.wx = s.roam * DEFEND.drillRoam * 2;
    s.wy = 0;
    return;
  }
  let best = -Infinity;
  let bx = s.wx;
  let by = s.wy;
  const opts = [[0, 0], [w, 0], [-w, 0], [0, -w * 0.7], [0, w * 0.7], [w * 0.7, -w * 0.6], [-w * 0.7, -w * 0.6]];
  for (const [ox, oy] of opts) {
    const x = inField(at.x + ox, DEFEND.drillEdge);
    const y = at.y + oy;
    let room = 6;
    for (const d of state.defense) {
      if (!isCover(d)) continue;
      room = Math.min(room, hypot(d.x + d.vx * 0.4 - x, d.y + d.vy * 0.4 - y));
    }
    for (const id in D.drill) {
      if (id === r.id) continue;
      const o = D.drill[id];
      room = Math.min(room, hypot(o.x - x, o.y - y) - (DEFEND.drillSpace - 4));
    }
    const k = room - hypot(ox, oy) * 0.25 + (ox === s.wx && oy === s.wy ? 0.8 : 0);
    if (k > best) {
      best = k;
      bx = ox;
      by = oy;
    }
  }
  s.wx = bx;
  s.wy = by;
}

// Capped and near his depth, the deep man works across into a window.
function seekDeep(state, D, r, s, at) {
  if (s.climbs || at.y - r.y > 4) return;
  let best = -Infinity;
  let bx = s.wx;
  for (let i = -2; i <= 2; i++) {
    const ox = (i / 2) * DEFEND.railSeek;
    const x = inField(at.x + ox, DEFEND.drillEdge);
    let room = 8;
    for (const d of state.defense) {
      if (isCover(d)) room = Math.min(room, hypot(d.x + d.vx * 0.5 - x, d.y + d.vy * 0.5 - at.y));
    }
    for (const id in D.drill) {
      if (id === r.id) continue;
      const o = D.drill[id];
      room = Math.min(room, hypot(o.x - x, o.y - at.y));
    }
    const k = room - Math.abs(ox) * 0.15 + (ox === s.wx ? 1.5 : 0);
    if (k > best) {
      best = k;
      bx = ox;
    }
  }
  s.wx = bx;
}

const drilling = (state, r) => {
  const D = awake(state);
  return D && D.drill && D.drill[r.id] && out(r) ? D.drill[r.id] : null;
};

// One step toward his spot. The live step and the prediction share it.
function drillStep(p, tx, ty, dt, rail, soft) {
  const g = hypot(tx - p.x, ty - p.y);
  const pace = lerp(DEFEND.drillNear, rail ? DEFEND.railPace : DEFEND.drillPace, clamp((g - 2) / 6, 0, 1));
  // (On the measured clock the drill keeps its legs, with some of their snap taken off.)
  if (soft) steer(p, tx, ty, p.down > 0 ? dt : dt * DEFEND.bDrill, { arrive: true, speedFrac: pace, brakeScale: DEFEND.bDrillBrake });
  else steer(p, tx, ty, dt, { arrive: true, speedFrac: pace, brakeScale: 0.7 });
  // Never carried out of bounds.
  const stop = (p.vx * p.vx) / (2 * oldLegs(p).decel);
  if ((p.vx < 0 && p.x - stop < 1) || (p.vx > 0 && p.x + stop > FIELD_WIDTH - 1)) p.vx *= 0.9;
}

// A receiver's step in the scramble drill.
export function freeReceiver(state, r, dt) {
  const s = drilling(state, r);
  if (!s) return false;
  if (r.route.sideline) r.route.sideline = null;
  r.status = "route";
  drillStep(r, s.x, s.y, dt, s.slot === RAIL, measured(state));
  // Settled in his window, he shows the quarterback his numbers.
  const near = hypot(s.x - r.x, s.y - r.y) < 1.5 && speedOf(r) < 2.5;
  r.faceTarget = near ? { x: state.qb.x, y: state.qb.y } : null;
  return true;
}

// Where a receiver in the drill is headed, or null for scrambleTarget.
// Given `T`, `at` is where he will be that many seconds on, run through the
// same steps he takes.
export function freeDrillTarget(state, r, T) {
  const s = drilling(state, r);
  if (!s) return null;
  if (T === undefined) return { x: s.x, y: s.y };
  return { x: s.x, y: s.y, at: drillAhead(r, s, T, measured(state), state) };
}

function drillAhead(r, s, T, soft, state) {
  const p = { x: r.x, y: r.y, vx: r.vx, vy: r.vy, facing: r.facing, faceTarget: null, attrs: oldLegs(r), fatigue: r.fatigue, held: 1, down: r.down, side: r.side };
  const dt = 1 / 60;
  // The frame of spots goes on gliding after the quarterback, who is taken
  // to hold his pace for a moment.
  const D = soft ? awake(state) : null;
  let fx = D ? D.frame.x : 0;
  let flow = D ? D.flow : 0;
  let qx = state.qb.x;
  let sx = s.x;
  for (let t = 0; t < T - 1e-9; t += dt) {
    const h = Math.min(dt, T - t);
    const rail = s.slot === RAIL;
    if (D) {
      const qv = t < DEFEND.bLeadOn ? state.qb.vx : 0;
      qx = inField(qx + qv * h, 0);
      flow += (qv - flow) * Math.min(1, h * 4);
      fx += clamp(frameX(state, D, D.frame.side, qx, flow) - fx, -DEFEND.drillFollow * h, DEFEND.drillFollow * h);
      const most = DEFEND.drillFollow * 1.3 * h;
      sx += clamp(inField(spotX(SPOTS[s.slot], fx, D.frame.side) + s.wx, DEFEND.drillEdge) - sx, -most, most);
    }
    drillStep(p, sx, rail ? Math.max(s.y, railY(s, s.now + t)) : s.y, h, rail, soft);
    p.x += p.vx * h;
    p.y += p.vy * h;
  }
  return { x: clamp(p.x, 0.5, FIELD_WIDTH - 0.5), y: Math.min(p.y, Math.max(r.y, END_LINE_OPP - 1.8)) };
}

// ---------------------------------------------------------------- tackling

// A coverage defender who brings him down behind the line, or null. Once
// he runs, checkSack asks with `kit` and gets runTackle's answer.
export function freeTackler(state, kit) {
  if (kit) return runTackle(state, kit);
  const D = awake(state);
  if (!D) return null;
  let best = null;
  let bg = DEFEND.reach;
  for (const d of state.defense) {
    if (d.rush || d.down > 0) continue;
    const g = gap(d, state.qb);
    if (g <= bg) {
      bg = g;
      best = d;
    }
  }
  return best;
}

// How the tackler meets him: 1 head on, 0 across, -1 from behind.
function meeting(qb, d) {
  const sp = speedOf(qb);
  const g = gap(qb, d);
  if (sp < 0.5 || g < 1e-6) return 1;
  return (qb.vx * (d.x - qb.x) + qb.vy * (d.y - qb.y)) / (sp * g);
}

function crowd(state, d) {
  for (const o of state.defense) if (o !== d && !(o.down > 0) && gap(o, state.qb) < 2.5) return true;
  return false;
}

function missChance(state, D, d, base, side) {
  const qb = state.qb;
  const c = meeting(qb, d);
  let p = base + side * (1 - Math.abs(c));
  if (c < -0.3) p *= DEFEND.missBack;
  if (d.pos === "DL") p += DEFEND.missBig;
  p *= clamp((speedOf(qb) - 1.6) / 4, 0.3, 1.1);
  if (crowd(state, d)) p *= DEFEND.missCrowd;
  for (let i = 0; i < D.escapes; i++) p *= DEFEND.missAgain;
  return p;
}

// The chance a moving QB makes this defender miss behind the line.
export function freeMiss(state, r) {
  const D = awake(state);
  if (!D) {
    const A = defOf(state);
    const f = state.free;
    if (!A || !f.go || !hot(f.go, state) || f.ride || assisted(state) || state.t - f.go.t > 2) return DEFEND.pocketMiss;
    let n = 0;
    for (const d of state.defense) if (d.missed) n++;
    if (measured(state) && A.dodge > 0) {
      let more = DEFEND.bPocket * A.dodge * lerp(1, DEFEND.bHead, clamp((meeting(state.qb, r) - 0.6) / 0.35, 0, 1));
      for (let i = 0; i < n; i++) more *= DEFEND.bPocketAgain;
      return Math.min(DEFEND.graceMax, DEFEND.pocketMiss + more);
    }
    const add = (graceMiss(state, r, A.fit ? fitShare(state, A) : 1, n, DEFEND.graceHead) / Math.max(DEFEND.graceMiss, 1e-6)) * DEFEND.gracePocket * (measured(state) && A.dodged >= DEFEND.bDodgeFor ? DEFEND.bSpent : 1);
    return Math.min(DEFEND.graceMax, DEFEND.pocketMiss + add);
  }
  const p = missChance(state, D, r, DEFEND.miss, DEFEND.missSide) * lerp(1, DEFEND.missLong, D.long);
  const q = clamp(p, 0, DEFEND.missMax);
  const was = D.angle > 0 && !D.escapes ? q + DEFEND.angleMiss * D.angle : q;
  return D.grace > 0 ? Math.max(was, Math.min(DEFEND.graceMax, was + graceMiss(state, r, D.grace, D.escapes, D.dropOut ? DEFEND.graceDropHead : measured(state) ? DEFEND.bHead : DEFEND.graceHead) + (D.escapes < 2 ? DEFEND.graceAngle * D.angle : 0))) : was;
}

// The pace from which he can make a man miss behind the line.
export const freeMissFrom = () => DEFEND.bMissFrom;

// A man he made miss behind the line goes down, on the record.
export function freeMissed(state, r) {
  if (!state.misses) return;
  missed(state, state.qb, r);
  r.down = DEFEND.bDown;
  const miss = state.misses[state.misses.length - 1];
  miss.t1 = state.t + DEFEND.bDown;
  // With the ball in both hands he has no arm free to stiff-arm with.
  if (miss.kind === "stiff") miss.kind = state.moves[state.moves.length - 1].kind = "juke";
}

// The same for a runner, who has his left arm free (the ball is in his right).
function runMissed(state, d) {
  missed(state, state.qb, d);
  const miss = state.misses[state.misses.length - 1];
  const move = state.moves[state.moves.length - 1];
  if (miss.kind === "stiff" && move.side === 1) miss.kind = move.kind = "cut";
}

// A man who missed him and went down slides to a stop.
function groundMisses(state, dt) {
  for (const miss of state.misses) {
    if (miss.carrier !== state.qb.id || state.t > miss.t1) continue;
    const d = state.byId[miss.id];
    if (d && d.down > 0 && d.attrs.body === 2) bodyBrake(d, dt, DEFEND.bDownBrake / Math.max(0.5, d.attrs.decel));
  }
}

// The struggle from contact to the whistle (contact.js), for a quarterback:
// he fights for less ground than a ball carrier, and a sack carries him on
// along his own course.
export function freeStruggle(state) {
  const T = state.tackle;
  if (!T || T.carrier !== state.qb.id) return;
  const qb = state.qb;
  let gx = T.spot.x - T.at.x;
  let gy = T.spot.y - T.at.y;
  const len = hypot(gx, gy);
  if (T.kind === "sack") {
    const sp = speedOf(qb);
    if (sp > 1 && len > 1e-6) {
      const w = DEFEND.bCarryOn * clamp(sp / 6, 0, 1);
      const hx = lerp(gx / len, qb.vx / sp, w);
      const hy = lerp(gy / len, qb.vy / sp, w);
      const l = hypot(hx, hy);
      if (l > 0.2) {
        gx = (hx / l) * len;
        gy = (hy / l) * len;
      }
    }
    gx *= DEFEND.bSackGain;
    gy *= DEFEND.bSackGain;
  } else {
    gx *= DEFEND.bGain;
    gy *= DEFEND.bGain;
  }
  T.spot.x = clamp(T.at.x + gx, Math.min(T.at.x, 0.2), Math.max(T.at.x, FIELD_WIDTH - 0.2));
  T.spot.y = T.kind === "sack" ? Math.min(T.at.y + gy, Math.max(T.at.y, state.los - 0.2)) : T.at.y + gy;
  for (const d of state.defense) if (d.gathering != null) ungather(state, d);
  const f = state.free;
  if (f.def && f.def.brace !== undefined) f.def.brace = 1;
  f.held = 0;
  f.top = 0;
  f.threat = null;
  if (f.body && f.body.move >= 0 && state.moves[f.body.move]) state.moves[f.body.move].t1 = Math.min(state.moves[f.body.move].t1, state.t);
}

// Escapes behind the line: checkSack marks each defender he made miss.
function countEscapes(state, D) {
  let n = 0;
  for (const d of state.defense) if (d.missed) n++;
  if (!state.qbRunner) D.escapes = n;
}

// Tackling a running quarterback. Returns undefined while the defense
// sleeps, else the defender who brought him down ({ by, oob }) or null.
function runTackle(state, kit) {
  const D = awake(state);
  if (!D) return undefined;
  const qb = state.qb;
  const t = state.t;
  const edge = qb.x < DEFEND.squeeze ? -1 : qb.x > FIELD_WIDTH - DEFEND.squeeze ? 1 : 0;
  const body = measured(state);
  const reach = body ? DEFEND.bReach : DEFEND.runReach;
  const dive = body ? DEFEND.bDive : DEFEND.dive;
  for (const d of state.defense) {
    if (d.down > 0) continue;
    const g = gap(d, qb);
    if (g > Math.max(dive, DEFEND.squeezeReach)) continue;
    if (edge && g <= DEFEND.squeezeReach && (qb.x - d.x) * edge > 0 && !(d.blockedUntil > t)) return { by: d, oob: true };
    if (d.tackleCd && t < d.tackleCd) continue;
    let make;
    if (g <= reach) make = 1 - clamp(missChance(state, D, d, DEFEND.runMiss, DEFEND.runMissSide) * (body ? DEFEND.bRunMiss : 1), 0, DEFEND.missMax);
    else if (g < dive && speedOf(d) > (body ? (D.men[d.id] && D.men[d.id].ctl ? DEFEND.bDiveFrom : 4.5) : 5) && !(d.blockedUntil > t)) {
      const closing = (qb.x - d.x) * (qb.vx - d.vx) + (qb.y - d.y) * (qb.vy - d.vy) < -0.5;
      if (closing) continue;
      make = DEFEND.diveMake;
    } else continue;
    if (!D.bust && !D.fit && g <= reach) make = 1 - (1 - make) * DEFEND.tightMiss;
    const bust = busted(state, D);
    if (bust > 0 && D.bustMissed < DEFEND.bustMost) {
      let slipBy = DEFEND.bustMiss * bust;
      for (let i = 0; i < D.bustMissed; i++) slipBy *= DEFEND.bustKeep;
      make = Math.min(make, 1 - slipBy);
    }
    d.tackleCd = t + DEFEND.tackleCd;
    if (state.rng.chance(make)) return { by: d, oob: false };
    d.down = DEFEND.downFor;
    if (body && d.gathering != null) ungather(state, d);
    if (body && D.men[d.id]) D.men[d.id].ctl = false;
    if (state.misses) runMissed(state, d);
    if (bust > 0) D.bustMissed++;
    // A dive that comes up short is no broken tackle.
    if (g > reach) continue;
    D.escapes++;
    kit.log(state, "miss", "Broken tackle!");
  }
  return null;
}
