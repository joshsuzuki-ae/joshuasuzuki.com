// Room in the backfield once bodies are solid: the tuning every backfield
// module reads.

export const ROOM = {
  on: true,
  // The faking back's way out through the line, planned at the snap.
  lane: {
    on: true,
    room: 0.85, // yards he would like from a lineman or rusher
    qb: 1.0, // and from the quarterback
    mate: 1.0, // and from a teammate running a route
    span: 1.8, // seconds past the fake looked at
    hit: 40, // what a yard inside that room costs
    move: 0.35, // what a yard off his drawn way costs
    end: 1.2, // and a yard his spot moves
    late: 0.6, // and a yard his way grows
    lat: 7, // sideways pull he bends out of a gap with
    tries: 7, // ways checked by running them
    shifts: [0.6, 1, 1.5, 2.1, 2.8],
  },
  // Room kept round the quarterback.
  keep: {
    on: true,
    room: 1.25, // yards a teammate keeps off him once the ball is gone
    live: 1.05, // and an idle blocker while he holds it
    push: 3.5, // yd/s away per yard inside that
    most: 2.2, // yd/s at most
    acc: 14, // yd/s per second
    look: 0.6, // seconds ahead a teammate coming at him is seen
    bend: 2.4, // yd/s sideways at most going round him
    hitch: 0.25, // yards beyond touching inside which a pocket step stops short
  },
  // RPOs, zone reads and shovels.
  rpo: {
    on: true,
    gap: 1.0, // yards the back selling the run keeps off a body
    under: 0.85, // yards behind the quarterback he passes on an early keep
    room: 1.0, // yards off the back the crashing end pulls up
    give: 0.8, // share the shovel's end takes going round the man it is flipped to
  },
};

export const roomy = (state) => state.solid === 1 && ROOM.on;
// On the snap itself, once it is under way: never on a copy played out at the snap.
export const solidNow = (state) => !!state.backfield && ROOM.on;
