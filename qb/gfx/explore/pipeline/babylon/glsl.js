// Lifts the custom GLSL out of a three.js material (whatever its chained
// onBeforeCompile hooks insert) and lays its uniforms out in one vec4 array.
import { THREE } from "../../../render/shared.js";

const C = THREE.ShaderChunk;
const mark = (n) => `\n//@${n}\n`;
const chunks = (src) => [...src.matchAll(/#include <(\w+)>/g)].map((m) => m[1]);
const shape = (src) => chunks(src).map((n) => `${mark(n)}#include <${n}>`).join("\n") + mark("end");
const VT = shape(THREE.ShaderLib.physical.vertexShader), FT = shape(THREE.ShaderLib.physical.fragmentShader);
const LB = C.lights_fragment_begin, DIR = "getDirectionalLightInfo( directionalLight, directLight );";
const [LB0, LB1] = LB.split(DIR);
const PP = C.lights_physical_pars_fragment;

// Cuts `text` into the code standing after each chunk marker.
function sections(text) {
  const out = {}, parts = text.split(/\n\/\/@(\w+)\n/);
  for (let i = 1; i < parts.length; i += 2) out[parts[i]] = parts[i + 1].replace(`#include <${parts[i]}>`, "").trim();
  return out;
}

// three.js names that mean something else, or nothing, inside Babylon.
export const rename = (s, vertex = false) => s.replace(/(?<![.\w])(viewMatrix|projectionMatrix|cameraPosition|modelMatrix|instanceMatrix|transformed|objectNormal|diffuseColor|roughnessFactor|metalnessFactor|normal|nonPerturbedNormal|totalEmissiveRadiance|reflectedLight|material|geometryNormal|geometryViewDir|vViewPosition|outgoingLight|directionalLights|gl_FragColor)\b/g, (w) => (vertex && w === "normal" ? w : `t3_${w}`));

const cache = new Map();

export function lift(material) {
  const sh = { uniforms: {}, vertexShader: VT, fragmentShader: FT, defines: {} };
  material.onBeforeCompile(sh, null);
  let f = sh.fragmentShader, sunScale = "", direct = "";
  const a = f.indexOf(LB0 + DIR);
  if (a >= 0) {
    const s = a + LB0.length + DIR.length, e = f.indexOf(LB1, s);
    sunScale = f.slice(s, e).trim();
    f = f.slice(0, a) + f.slice(e + LB1.length);
  }
  const p = f.indexOf(PP.slice(0, 200));
  if (p >= 0) {
    // Keeps only what was inserted into the standard direct-light function.
    let i = 0;
    while (f[p + i] === PP[i]) i++;
    const tail = PP.slice(i), e = f.indexOf(tail, p + i);
    if (e < 0) throw new Error("unsupported edit of lights_physical_pars_fragment");
    direct = f.slice(p + i, e).trim();
    f = f.slice(0, p) + f.slice(e + tail.length);
  }
  return { uniforms: sh.uniforms, v: sections(sh.vertexShader), f: sections(f), sunScale, direct };
}

// Splits a full ShaderMaterial stage into declarations and the body of main.
export function split(src) {
  src = src.replace(/#include <\w+>/g, "");
  const m = /void\s+main\s*\(\s*(void)?\s*\)\s*\{/.exec(src);
  return { pars: src.slice(0, m.index), body: src.slice(m.index + m[0].length, src.lastIndexOf("}")) };
}

const SW = { float: ".x", vec2: ".xy", vec3: ".xyz", vec4: "" };
const DECL = /(flat\s+varying|uniform|attribute|varying)\s+(?:(?:highp|mediump|lowp)\s+)?(\w+)\s+([\w\s,[\]]+?)\s*;/g;

// Removes declarations from GLSL and collects them. Uniforms are packed as
// vec4 slots; `reads` gives the GLSL that unpacks them into globals.
export function layout() {
  const L = { slots: 0, uniforms: new Map(), samplers: new Map(), attrs: new Map(), varyings: new Map() };
  L.strip = (src) =>
    src.replace(/\/\/[^\n]*/g, "").replace(DECL, (_, kind, type, list) => {
      for (const item of list.split(",")) {
        const [, name, n] = /(\w+)\s*(?:\[(\d+)\])?/.exec(item);
        if (kind === "attribute") L.attrs.set(name, type);
        else if (kind !== "uniform") L.varyings.set(name, `${kind} ${type} ${name};`);
        else if (type.startsWith("sampler")) L.samplers.set(name, type);
        else if (!L.uniforms.has(name)) {
          if (!(type in SW) && type !== "mat4") throw new Error(`unsupported uniform ${type} ${name}`);
          const count = n ? +n : 1, per = type === "mat4" ? 4 : 1;
          L.uniforms.set(name, { name, type, count, array: !!n, at: L.slots });
          L.slots += count * per;
        }
      }
      return "";
    });
  L.globals = (used) => {
    let g = "", load = "", s = "";
    for (const [name, type] of L.samplers) if (used.has(name)) s += `uniform ${type === "sampler2DShadow" ? "highp " : ""}${type} ${name};\n`;
    for (const u of L.uniforms.values()) {
      if (!used.has(u.name)) continue;
      const read = (k) => {
        const i = u.at + k * (u.type === "mat4" ? 4 : 1);
        return u.type === "mat4" ? `mat4(gxU[${i}], gxU[${i + 1}], gxU[${i + 2}], gxU[${i + 3}])` : `gxU[${i}]${SW[u.type]}`;
      };
      g += `${u.type} ${u.name}${u.array ? `[${u.count}]` : ""};\n`;
      for (let k = 0; k < u.count; k++) load += `${u.name}${u.array ? `[${k}]` : ""} = ${read(k)};\n`;
    }
    return { decl: s + g, load };
  };
  return L;
}

export function pack(L, values, out) {
  for (const u of L.uniforms.values()) {
    const holder = values[u.name];
    if (!holder) continue;
    const v = holder.value;
    if (u.array && ArrayBuffer.isView(v)) {
      const per = { float: 1, vec2: 2, vec3: 3, vec4: 4 }[u.type];
      for (let k = 0; k < u.count; k++) for (let c = 0; c < per; c++) out[(u.at + k) * 4 + c] = v[k * per + c];
      continue;
    }
    for (let k = 0; k < u.count; k++) {
      const x = u.array ? v[k] : v, o = (u.at + k) * 4;
      if (typeof x === "number" || typeof x === "boolean") out[o] = +x;
      else if (x.isMatrix4) out.set(x.elements, o);
      else if (x.isColor) { out[o] = x.r; out[o + 1] = x.g; out[o + 2] = x.b; }
      else { out[o] = x.x; out[o + 1] = x.y; if (x.z !== undefined) out[o + 2] = x.z; if (x.w !== undefined) out[o + 3] = x.w; }
    }
  }
}

// The same program for every material whose lifted code is identical.
export function program(key, make) {
  let p = cache.get(key);
  if (!p) cache.set(key, (p = { id: cache.size, ...make() }));
  return p;
}
