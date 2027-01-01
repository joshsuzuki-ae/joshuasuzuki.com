// How a free run blocker carries himself in each kind of work.
//   lean, leanGo     torso lean standing and on the move, radians
//   sink, sinkGo     hips lowered
//   guard, guardGo   hands up in front, standing and on the move
//   high, wide, fwd  where the hands ride from the shoulders, arm lengths
//   near, far        distances (body yd) over which he gathers to strike
//   gather           lean added as he gathers
//   chop             feet kept churning when he stands
//   spread           feet set wider
//   pump             drive of the arms in a stride
//   square           how far he turns to his man while moving
//   most             furthest his hips turn off the way he runs, at pace
export const CARRY = {
  fire: { lean: 0.62, leanGo: 0.66, sink: 0.08, sinkGo: 0.07, guard: 0.95, guardGo: 0.9, high: -0.26, wide: -0.08, fwd: 0.56, near: 1.3, far: 2.8, gather: 0.06, chop: 0.5, spread: 0.05, pump: 0.1, square: 0.8, most: 1.3 },
  zone: { lean: 0.58, leanGo: 0.6, sink: 0.08, sinkGo: 0.07, guard: 0.9, guardGo: 0.75, high: -0.28, wide: -0.06, fwd: 0.56, near: 1.3, far: 2.7, gather: 0.06, chop: 0.5, spread: 0.04, pump: 0.16, square: 0.5, most: 1.1 },
  down: { lean: 0.62, leanGo: 0.68, sink: 0.08, sinkGo: 0.07, guard: 0.95, guardGo: 0.9, high: -0.26, wide: -0.08, fwd: 0.56, near: 1.3, far: 2.8, gather: 0.06, chop: 0.5, spread: 0.04, pump: 0.1, square: 0.7, most: 1.2 },
  pull: { lean: 0.5, leanGo: 0.34, sink: 0.07, sinkGo: 0.03, guard: 0.8, guardGo: 0, high: -0.26, wide: -0.06, fwd: 0.58, near: 1.5, far: 3.4, gather: 0.28, chop: 0.3, spread: 0.03, pump: 0.3, square: 0.2, most: 0.5 },
  climb: { lean: 0.5, leanGo: 0.4, sink: 0.07, sinkGo: 0.04, guard: 0.85, guardGo: 0.25, high: -0.26, wide: -0.06, fwd: 0.58, near: 1.4, far: 3.2, gather: 0.14, chop: 0.4, spread: 0.05, pump: 0.24, square: 0.5, most: 0.8 },
  double: { lean: 0.64, leanGo: 0.64, sink: 0.07, sinkGo: 0.07, guard: 1, guardGo: 1, high: -0.2, wide: -0.1, fwd: 0.7, near: 1.6, far: 2.8, gather: 0.02, chop: 1, spread: 0.02, pump: 0.05, square: 1, most: 1.6 },
  stalk: { lean: 0.5, leanGo: 0.3, sink: 0.05, sinkGo: 0.03, guard: 0.9, guardGo: 0, high: -0.3, wide: 0.02, fwd: 0.56, near: 1.4, far: 3, gather: 0.1, chop: 0.8, spread: 0.09, pump: 0.12, square: 0.7, most: 1.2 },
  convoy: { lean: 0.5, leanGo: 0.36, sink: 0.07, sinkGo: 0.03, guard: 0.85, guardGo: 0.1, high: -0.26, wide: -0.04, fwd: 0.58, near: 1.5, far: 3.4, gather: 0.2, chop: 0.4, spread: 0.05, pump: 0.26, square: 0.4, most: 0.7 },
  ease: { lean: 0.2, leanGo: 0.26, sink: 0.02, sinkGo: 0.02, guard: 0.15, guardGo: 0, high: -0.5, wide: 0, fwd: 0.45, near: 1, far: 1.6, gather: 0, chop: 0, spread: 0, pump: 0.08, square: 0.3, most: 0.8 },
};
