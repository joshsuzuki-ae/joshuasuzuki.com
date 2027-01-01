// How a free run blocker carries himself in each kind of work.
//   lean, leanGo     torso lean standing and on the move, radians
//   sink, sinkGo     hips lowered
//   guard, guardGo   hands up in front with nobody near, standing and on the move
//   high, wide, fwd  where the hands ride from the shoulders, arm lengths
//   near, far        distances (body yd) over which he gathers to strike
//   gather           lean added as he gathers
//   chop             feet kept churning when he stands
//   spread           feet set wider
//   pump             drive of the arms in a stride
//   most             furthest his hips turn off the way he runs, at pace
//   back             furthest they do at a walk
export const CARRY = {
  fire: { lean: 0.64, leanGo: 0.66, sink: 0.09, sinkGo: 0.08, guard: 0.2, guardGo: 0, high: -0.3, wide: -0.1, fwd: 0.5, near: 1.2, far: 2.1, gather: 0.1, chop: 0.5, spread: 0.03, pump: 0.26, most: 1.1, back: 1.6 },
  zone: { lean: 0.6, leanGo: 0.62, sink: 0.09, sinkGo: 0.08, guard: 0.2, guardGo: 0, high: -0.3, wide: -0.1, fwd: 0.5, near: 1.2, far: 2.1, gather: 0.1, chop: 0.5, spread: 0.02, pump: 0.28, most: 0.9, back: 1.5 },
  down: { lean: 0.64, leanGo: 0.68, sink: 0.09, sinkGo: 0.08, guard: 0.2, guardGo: 0, high: -0.3, wide: -0.1, fwd: 0.5, near: 1.2, far: 2.1, gather: 0.1, chop: 0.5, spread: 0.03, pump: 0.26, most: 1.1, back: 1.6 },
  pull: { lean: 0.58, leanGo: 0.56, sink: 0.07, sinkGo: 0.06, guard: 0.2, guardGo: 0, high: -0.3, wide: -0.1, fwd: 0.5, near: 1.3, far: 2.3, gather: 0.2, chop: 0.3, spread: 0.02, pump: 0.34, most: 0.5, back: 1.0 },
  climb: { lean: 0.56, leanGo: 0.54, sink: 0.07, sinkGo: 0.06, guard: 0.2, guardGo: 0, high: -0.3, wide: -0.1, fwd: 0.5, near: 1.3, far: 2.3, gather: 0.2, chop: 0.4, spread: 0.02, pump: 0.32, most: 0.5, back: 1.0 },
  double: { lean: 0.7, leanGo: 0.7, sink: 0.1, sinkGo: 0.1, guard: 1, guardGo: 1, high: -0.3, wide: -0.12, fwd: 0.55, near: 1.6, far: 2.8, gather: 0.02, chop: 1, spread: 0, pump: 0.05, most: 1.6, back: 3.2 },
  stalk: { lean: 0.5, leanGo: 0.3, sink: 0.05, sinkGo: 0.03, guard: 0.9, guardGo: 0, high: -0.3, wide: 0.02, fwd: 0.56, near: 1.4, far: 3, gather: 0.1, chop: 0.8, spread: 0.09, pump: 0.12, most: 1.2, back: 3.2 },
  convoy: { lean: 0.5, leanGo: 0.48, sink: 0.07, sinkGo: 0.03, guard: 0.3, guardGo: 0, high: -0.3, wide: -0.08, fwd: 0.52, near: 1.3, far: 2.3, gather: 0.22, chop: 0.4, spread: 0.03, pump: 0.3, most: 0.7, back: 1.6 },
  ease: { lean: 0.2, leanGo: 0.26, sink: 0.02, sinkGo: 0.02, guard: 0, guardGo: 0, high: -0.5, wide: 0, fwd: 0.45, near: 1, far: 1.6, gather: 0, chop: 0, spread: 0, pump: 0.08, most: 0.6, back: 1.5 },
};
