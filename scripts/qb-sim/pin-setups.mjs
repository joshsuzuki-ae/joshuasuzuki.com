// Setups shared by scripts/qb-sim.test.js and find-test-pins.mjs.

// Reid's All-Go Special from gun trey, third and 7: snapped in the jet motion,
// H's seam is a flat (pin "motionSeam").
export function motionSetup({ seed, coverage, knobs, book }) {
  return {
    seed, los: 19, ballX: 29.750333333333337, dir: -1, down: 3, togo: 7, formation: "gunTrey", concept: "allGoSpecial", kill: "mesh", coverage,
    terminology: "westCoast", weather: { kind: "clear", mph: 1, wind: { x: 0.35806529854999153, y: 0.07591582939041838 } }, runCredibility: 0.6243637554347514,
    opponent: null, auto: true, formationRepeat: false, noPickOnRightRead: true, knobs, book,
  };
}
