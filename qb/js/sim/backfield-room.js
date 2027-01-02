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
    // A wheel's corner moves so that its sweep clears the line.
    wheel: {
      on: true,
      room: 1.05, // yards he would like from a lineman or rusher
      deep: 10, // what a yard of depth lost costs
      wide: 2, // and a yard off the width he was drawn to
      turn: 3, // and turning hard out of the fake
      drift: 0.22, // most yards wider for each yard up the field
      tries: 6,
      jolt: 0.8, // most yd/s his speed may change in a tick on the way out
      lat: 1.05, // share of his sideways pull he turns up with past a gap
      pace: 0.06, // most share of his top speed he adds to win depth back
      snug: 0.9, // yards he needs from them in choosing the way out
      ok: 15, // cost of bodies at which a way out will do
      exit: 20, // what a yard of depth is worth in choosing the way out
      feet: 3.5, // yd/s under which he plants and drives out of the mesh
      // Ways out of the mesh from the gun: [degrees off straight ahead of
      // the quarterback they meet at, heading there, yd/s, yards out and
      // up he drives to, seconds he drives for].
      ways: [[55, 40, 3.6, 6, 4, 0.2], [58, 45, 3.8, 6, 3.5, 0.15], [55, 40, 3.4, 6, 2, 0.25], [60, 50, 3.4, 6, 3, 0.25], [60, 50, 3.4, 6, 1, 0.3]],
    },
  },
  // A back's way out of the backfield, chosen again as he goes.
  out: {
    on: true,
    up: 0.6, // how straight upfield a route's first leg runs to count
    deep: 1.5, // yards past the line where he is out
    early: 0.1, // seconds before he goes that he first looks
    every: 0.2, // seconds between looks
    calm: 0.4, // and after one that found nobody near his way
    again: 0.35, // and after he has changed his way
    until: 4, // seconds into the snap he stops looking
    most: 4, // changes of way at most
    see: 0.8, // seconds ahead a body in his way counts
    room: 0.1, // yards beyond touching he would like off a lineman or rusher
    qb: 0.3, // and off the quarterback
    damp: 1.2, // seconds over which a lineman's motion is taken to ease off
    hit: 40, // what a yard inside that room costs
    mind: 6, // cost of bodies in his way he lets pass
    gain: 4, // what a new way must save
    lost: 12, // what getting back on his way is worth once knocked off it
    astray: 1.1, // yards off his way that count as knocked off it
    end: 1.2, // what a yard his spot moves costs
    late: 1, // and a yard his way grows
    turn: 1.2, // and turning against the way he runs
    keep: 4, // and leaving the way he had
    inside: 8, // and each yard a gap lies inside the way he had
    under: 3, // and going out under the end of the line
    tries: 2, // ways checked by running them
    shifts: [0.7, 1.3, 2],
    gap: 0.85, // share of the free gap he keeps off the line
    give: 0.6, // share he takes off a pair in a block
    hold: 0.25, // and off one coming back down on him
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
  // A receiver who sits down after the ball has gone to someone else opens
  // toward where it is going and no longer turns back to the quarterback.
  watch: {
    on: true,
    spin: 5, // rad/s he turns at
    most: 1.3, // most radians he opens from the way he came in
    slack: 0.5, // radians short of square to the play he stops
    near: 2.5, // yards from where it comes down inside which he keeps his facing
  },
  // RPOs, zone reads and shovels.
  rpo: {
    on: true,
    gap: 1.0, // yards the back selling the run keeps off a body
    under: 0.85, // yards behind the quarterback he passes on an early keep
    room: 1.0, // yards off the back the crashing end pulls up
    leave: 3, // yards inside the read end a stalk blocker on a zone read climbs to
    give: 0.8, // share the shovel's end takes going round the man it is flipped to
    by: 1.5, // yards off the quarterback a back lined up behind him under center goes round
    up: 1.2, // yards upfield of his spot a stalk blocker is out by
    aside: 0.35, // seconds a route runner there first steps aside
    hold: 5, // yards along his route he holds that line
  },
  // The shovel's flip goes straight up the field just as the faking back
  // crosses in front of the quarterback. He takes the mesh where he did, so
  // the end being read stays in view, comes to it a little quicker and
  // drives on across until the ball is by behind him. The flip and the man
  // it goes to wait `wait` seconds for that.
  flip: {
    on: true,
    wait: 0.1, // seconds later the flip leaves and its man starts
    speed: 4.5, // yd/s the back arrives at
    vary: 0.15, // yd/s either way
    drive: 0.35, // seconds past the mesh he drives on across
    push: 1.2, // yd/s more he drives for
    up: 0.5, // share of his upfield heading he keeps while he does
    acc: 9, // yd/s per second he drives with
    sell: 1.2, // yards further he carries on before he pulls up
    turn: 0.3, // share of the way upfield he bends while he does
  },
  // The shovel held under screen rules, where the man it goes to crosses
  // behind the line: the end who sat stays upfield of him until he is by.
  letBy: {
    on: true,
    most: 0.9, // seconds past the flip at most
    by: 0.3, // yards past the end that man has to be
    pace: 1.5, // yd/s across below which he is no longer coming
    clear: 1.3, // yards upfield of that man's path the end keeps
    look: 0.3, // seconds ahead he reads that path
    speed: 3, // yd/s he gives ground at
    climb: 1, // yd/s upfield at which the quarterback is coming
    climbIn: 0.5, // or the share of his steering upfield
  },
  // A man snapped in jet motion on one of those under center: the
  // quarterback lets him cross behind him before going back to the mesh.
  jet: {
    on: true,
    most: 0.45, // latest seconds after the snap the quarterback waits
    pace: 4.6, // most yd/s the shorter drop averages
    late: 0.05, // seconds before the mesh that drop ends
    least: 1.8, // yards back the quarterback still goes
  },
};

export const roomy = (state) => state.solid === 1 && ROOM.on;
// On the snap itself, once it is under way: never on a copy played out at the snap.
export const solidNow = (state) => !!state.backfield && ROOM.on;
