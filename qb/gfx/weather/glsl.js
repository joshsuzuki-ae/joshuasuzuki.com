// Editing shader source that another module wrote. A snippet that is no
// longer there throws, so a change upstream is caught by the tests.

export const num = (v) => (Number.isInteger(v) ? v.toFixed(1) : +v.toFixed(5) + (Number.isInteger(+v.toFixed(5)) ? ".0" : ""));
export const v3 = (c, k = 1) => `vec3(${c.map((v) => num(v * k)).join(", ")})`;

export function swap(src, from, to) {
  if (!src.includes(from)) throw new Error(`weather: shader no longer has "${from.slice(0, 60)}"`);
  return src.split(from).join(to);
}
export const before = (src, at, add) => swap(src, at, `${add}\n${at}`);

// Defines `name` anew with the same signature. The old body stays
// reachable as `${name}Was`.
export function wrap(src, name, body) {
  const re = new RegExp(`(\\w+)\\s+${name}\\s*\\(([^)]*)\\)\\s*\\{`);
  const m = re.exec(src);
  if (!m) throw new Error(`weather: shader no longer has ${name}()`);
  let i = m.index + m[0].length;
  for (let depth = 1; depth && i < src.length; i++) depth += src[i] === "{" ? 1 : src[i] === "}" ? -1 : 0;
  return `${src.slice(0, m.index)}${m[1]} ${name}Was(${m[2]}){${src.slice(m.index + m[0].length, i)}\n${m[1]} ${name}(${m[2]}){\n${body}\n}\n${src.slice(i)}`;
}
