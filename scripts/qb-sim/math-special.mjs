// The simulation's six functions (qb/js/sim/math.js) at the special values
// the language names for each, and at the limits of each one's range. No
// Node imports: scripts/qb-sim-math.test.js runs it in verify, and
// engines-page.mjs in each browser.
import { FUNCTIONS, show } from "./math-pins.mjs";

// What the language says each function returns at its special values, and
// the limits of each one's range. `PI` and its parts are the doubles nearest
// them. Where the true value is no double (the huge arguments, the ends of
// log and exp), the value here is the double nearest it, worked out exactly.
const PI = Math.PI;
const MAX = Number.MAX_VALUE;
const MIN = Number.MIN_VALUE; // the smallest subnormal
export const SPECIAL = {
  hypot: [
    [[NaN, 1], NaN], [[1, NaN], NaN], [[NaN, NaN], NaN],
    // An infinity wins over a NaN.
    [[Infinity, NaN], Infinity], [[NaN, -Infinity], Infinity], [[Infinity, 1], Infinity], [[1, -Infinity], Infinity], [[-Infinity, -Infinity], Infinity],
    [[0, 0], 0], [[-0, 0], 0], [[0, -0], 0], [[-0, -0], 0],
    [[3, 4], 5], [[-3, 4], 5], [[4, -3], 5], [[0, -7], 7], [[-7, -0], 7],
    // Subnormals, and near overflow where the squares themselves would overflow.
    [[MIN, 0], MIN], [[3 * MIN, 4 * MIN], 5 * MIN], [[3 * 2 ** 1021, 4 * 2 ** 1021], 5 * 2 ** 1021], [[MAX, 0], MAX], [[MAX, MAX], Infinity], [[MAX, MIN], MAX],
  ],
  // atan2(y, x)
  atan2: [
    [[NaN, 1], NaN], [[1, NaN], NaN], [[NaN, NaN], NaN], [[NaN, Infinity], NaN], [[0, NaN], NaN],
    // y is zero: by x's sign and y's.
    [[0, 0], 0], [[0, -0], PI], [[0, 1], 0], [[0, -1], PI], [[0, Infinity], 0], [[0, -Infinity], PI],
    [[-0, 0], -0], [[-0, -0], -PI], [[-0, 1], -0], [[-0, -1], -PI], [[-0, Infinity], -0], [[-0, -Infinity], -PI],
    // x is zero.
    [[1, 0], PI / 2], [[1, -0], PI / 2], [[-1, 0], -PI / 2], [[-1, -0], -PI / 2],
    // x is infinite.
    [[1, Infinity], 0], [[1, -Infinity], PI], [[-1, Infinity], -0], [[-1, -Infinity], -PI],
    // y is infinite.
    [[Infinity, 1], PI / 2], [[Infinity, -1], PI / 2], [[-Infinity, 1], -PI / 2], [[Infinity, 0], PI / 2], [[-Infinity, -0], -PI / 2],
    [[Infinity, Infinity], PI / 4], [[Infinity, -Infinity], 2.356194490192345], [[-Infinity, Infinity], -PI / 4], [[-Infinity, -Infinity], -2.356194490192345],
    // The four quadrants and the axes.
    [[1, 1], PI / 4], [[1, -1], 2.356194490192345], [[-1, -1], -2.356194490192345], [[-1, 1], -PI / 4],
    [[7, 7], PI / 4], [[-2.5, 2.5], -PI / 4], [[3, 0], PI / 2], [[-3, 0], -PI / 2], [[0, 3], 0], [[0, -3], PI],
    // Subnormal and huge.
    [[MIN, MIN], PI / 4], [[MIN, 1], MIN], [[-MIN, 1], -MIN], [[1, MIN], PI / 2], [[MAX, MAX], PI / 4], [[MAX, MIN], PI / 2], [[MIN, MAX], 0], [[MIN, -MAX], PI], [[-MAX, -MAX], -2.356194490192345],
  ],
  sin: [
    [[NaN], NaN], [[0], 0], [[-0], -0], [[Infinity], NaN], [[-Infinity], NaN],
    [[MIN], MIN], [[-MIN], -MIN], [[1e-300], 1e-300], [[2.2250738585072014e-308], 2.2250738585072014e-308],
    // Huge: the remainder by pi/2 needs 2/pi to 1,100 bits.
    [[1e22], -0.8522008497671888], [[-1e22], 0.8522008497671888], [[MAX], 0.004961954789184062], [[2 ** 1000], -0.15920170308624243],
  ],
  cos: [
    [[NaN], NaN], [[0], 1], [[-0], 1], [[Infinity], NaN], [[-Infinity], NaN],
    [[MIN], 1], [[-1e-300], 1],
    [[1e22], 0.523214785395139], [[-1e22], 0.523214785395139], [[MAX], -0.9999876894265599], [[2 ** 1000], 0.9872460775989135],
  ],
  log: [
    [[NaN], NaN], [[1], 0], [[0], -Infinity], [[-0], -Infinity], [[-1], NaN], [[-MIN], NaN], [[-Infinity], NaN], [[Infinity], Infinity],
    // The ends of the range.
    [[MIN], -744.4400719213812], [[2.2250738585072014e-308], -708.3964185322641], [[MAX], 709.782712893384], [[2], 0.6931471805599453], [[0.5], -0.6931471805599453],
  ],
  exp: [
    [[NaN], NaN], [[0], 1], [[-0], 1], [[Infinity], Infinity], [[-Infinity], 0], [[1], Math.E], [[MIN], 1], [[-MIN], 1],
    // Overflow and underflow, each side of the line.
    [[709.782712893384], 1.7976931348622732e308], [[709.7827128933841], Infinity], [[1e300], Infinity],
    [[-745.1332191019411], MIN], [[-745.1332191019412], 0], [[-1e300], 0], [[-708.3964185322641], 2.2250738585072626e-308],
  ],
};

// Every special value against `math` (an object with the six): how many
// were checked, and the ones that are not the value above (-0 is not 0).
export function checkSpecialValues(math) {
  const wrong = [];
  let checked = 0;
  for (const name of FUNCTIONS) {
    for (const [args, want] of SPECIAL[name]) {
      const got = math[name](...args);
      checked++;
      if (!Object.is(got, want)) wrong.push(`${name}(${args.map(show).join(", ")}) is ${show(got)}, not ${show(want)}`);
    }
  }
  return { checked, wrong };
}
