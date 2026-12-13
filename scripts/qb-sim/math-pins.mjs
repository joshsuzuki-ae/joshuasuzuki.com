// Holds the simulation's six functions (qb/js/sim/math.js) to the recorded
// bits in math-pins.json. No Node imports: scripts/qb-sim-math.test.js runs
// it in verify, and engines-page.mjs runs it in each browser.
export const FUNCTIONS = ["hypot", "atan2", "sin", "cos", "log", "exp"];

const view = new DataView(new ArrayBuffer(8));
// A double from its 64 bits in hex.
export function fromHex(hex) {
  view.setUint32(0, parseInt(hex.slice(0, 8), 16));
  view.setUint32(4, parseInt(hex.slice(8), 16));
  return view.getFloat64(0);
}
// How a double reads in a message (-0 and the non-finite ones named).
export const show = (x) => (Object.is(x, -0) ? "-0" : String(x));

// Every case of `pins` against `math` (an object with the six functions; or
// only those in `names`). Returns how many were checked and the cases whose
// result is not the recorded double, bit for bit (-0 is not 0; any NaN is NaN).
export function checkMathPins(pins, math, names = FUNCTIONS) {
  let checked = 0;
  const wrong = [];
  for (const name of names) {
    for (const kind of ["sim", "edge"]) {
      for (const row of pins[name][kind]) {
        const values = row.split(" ").map(fromHex);
        const want = values.pop();
        const got = math[name](...values);
        checked++;
        if (!Object.is(got, want)) wrong.push(`${name}(${values.map(show).join(", ")}) is ${show(got)}, recorded ${show(want)} (${kind})`);
      }
    }
  }
  return { checked, wrong };
}
