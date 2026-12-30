// Floodlight over the crowd and the older stands (surfaces.js).
import { CENTER_X, MID_Y } from "../render/shared.js";
import { num, swap } from "./glsl.js";
import { standsOf, withVenue } from "./venue-uniforms.js";

const Q = `vec2(${num(CENTER_X)}, ${num(MID_Y)})`;

// Floodlight spilling over the stands. `p` is a point in them.
export const spill = (L) => `float wxSpill(vec3 p){
  vec2 q = p.xy - ${Q};
  // Dimmer higher up and further out, with slow swells along the rows.
  float swell = 0.86 + 0.14 * sin(atan(q.y * 0.6, q.x) * 9.0 + 1.0);
  return ${num(L.crowd)} * swell * mix(1.2, 0.42, smoothstep(8.0, 46.0, p.z));
}`;

// The crowd's shaders at night. `v` and `f` must still hold their anchors.
export function lightCrowd(v, f, L) {
  v = swap(v, "void main(){", `${spill(L)}\nvoid main(){`);
  v = swap(v, "float shade = gxBaked(mid + vec3(0.0, 0.0, 0.3), vec3(0.0));", "float shade = wxSpill(mid);");
  v = swap(v, "vL = vec3(dot(uSunDir, right) * flip, uSunDir.z, dot(uSunDir, toCam));", "vL = normalize(vec3(0.25 * flip, 0.75, 0.6));");
  f = swap(f, "vec3 direct = uSunCol * vF.x", `vec3 direct = ${standsOf(L, 1.25)} * (0.35 + 0.65 * vP.a) * vF.x`);
  return [v, withVenue(f, L)];
}
