import * as THREE from "./vendor/three.module.min.js";

// Flat art on the turf: route lines, rings, the landing spot, coverage after
// the play. One mesh, refilled each frame, drawn after the players so they
// stand in front of it.
// pack: weight-uploads.js, which sends what was drawn in fewer uploads.
export function createTurfArt(maxVerts = 9000, pack = null) {
  const pos = new Float32Array(maxVerts * 3);
  const col = new Float32Array(maxVerts * 4);
  const soft = new Float32Array(maxVerts * 2);
  const idx = new Uint16Array(maxVerts * 3);
  const geo = new THREE.BufferGeometry();
  const aPos = new THREE.BufferAttribute(pos, 3);
  const aCol = new THREE.BufferAttribute(col, 4);
  const aSoft = new THREE.BufferAttribute(soft, 2);
  aSoft.setUsage(THREE.DynamicDrawUsage);
  const aIdx = new THREE.BufferAttribute(idx, 1);
  aPos.setUsage(THREE.DynamicDrawUsage);
  aCol.setUsage(THREE.DynamicDrawUsage);
  aIdx.setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute("position", aPos);
  geo.setAttribute("color", aCol);
  geo.setAttribute("soft", aSoft);
  geo.setIndex(aIdx);
  const packed = pack ? pack(geo) : null;
  const mat = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, toneMapped: false, fog: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  // `soft` runs -1..1 across a blob and is 0 everywhere else, so other art
  // keeps its flat color.
  mat.customProgramCacheKey = () => "turf-art";
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader.replace("void main() {", "attribute vec2 soft;\nvarying vec2 vSoft;\nvoid main() {\nvSoft = soft;");
    shader.fragmentShader = shader.fragmentShader
      .replace("void main() {", "varying vec2 vSoft;\nvoid main() {")
      .replace("#include <color_fragment>", "#include <color_fragment>\ndiffuseColor.a *= 1.0 - smoothstep( 0.15, 1.0, length( vSoft ) );");
  };
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = 5;
  let nv = 0;
  let ni = 0;
  const c = new THREE.Color();
  const Z = 0.03;
  const room = (n) => nv + n < maxVerts && ni + n * 3 < maxVerts * 3;
  const vert = (x, y, a) => {
    pos[nv * 3] = x;
    pos[nv * 3 + 1] = y;
    pos[nv * 3 + 2] = Z;
    col[nv * 4] = c.r;
    col[nv * 4 + 1] = c.g;
    col[nv * 4 + 2] = c.b;
    col[nv * 4 + 3] = a;
    soft[nv * 2] = soft[nv * 2 + 1] = 0;
    return nv++;
  };
  const send = (attribute, count) => {
    attribute.clearUpdateRanges();
    attribute.addUpdateRange(0, count);
    attribute.needsUpdate = true;
  };
  const api = {
    mesh,
    begin() {
      nv = 0;
      ni = 0;
    },
    // A ribbon through `pts` ({x,y}), `w` yards wide; dash: [on, off] yards;
    // arrow: length of the head in yards.
    line(pts, color, w, alpha = 1, dash = null, arrow = 0) {
      if (pts.length < 2 || !room(pts.length * 40)) return;
      const h = w / 2;
      let run = 0;
      for (let i = 0; i < pts.length - 1; i++) {
        const a = pts[i];
        const b = pts[i + 1];
        let dx = b.x - a.x;
        let dy = b.y - a.y;
        const L = Math.hypot(dx, dy);
        if (L < 1e-4) continue;
        dx /= L;
        dy /= L;
        const last = i === pts.length - 2;
        const end = last && arrow ? Math.max(0, L - arrow * 0.8) : L;
        c.set(color);
        const seg = (s0, s1) => {
          const v0 = vert(a.x + dx * s0 - dy * h, a.y + dy * s0 + dx * h, alpha);
          vert(a.x + dx * s0 + dy * h, a.y + dy * s0 - dx * h, alpha);
          vert(a.x + dx * s1 - dy * h, a.y + dy * s1 + dx * h, alpha);
          vert(a.x + dx * s1 + dy * h, a.y + dy * s1 - dx * h, alpha);
          idx[ni++] = v0;
          idx[ni++] = v0 + 1;
          idx[ni++] = v0 + 2;
          idx[ni++] = v0 + 1;
          idx[ni++] = v0 + 3;
          idx[ni++] = v0 + 2;
        };
        if (!dash) seg(0, end);
        else {
          const period = dash[0] + dash[1];
          for (let s = -(run % period); s < end; s += period) {
            const s0 = Math.max(0, s);
            const s1 = Math.min(end, s + dash[0]);
            if (s1 > s0) seg(s0, s1);
          }
          run += L;
        }
        if (!dash && i > 0) api.disc(a.x, a.y, h, color, alpha, 8);
        if (last && arrow) {
          c.set(color);
          const tx = a.x + dx * end;
          const ty = a.y + dy * end;
          const v0 = vert(b.x, b.y, alpha);
          vert(tx - dy * arrow * 0.55, ty + dx * arrow * 0.55, alpha);
          vert(tx + dy * arrow * 0.55, ty - dx * arrow * 0.55, alpha);
          idx[ni++] = v0;
          idx[ni++] = v0 + 1;
          idx[ni++] = v0 + 2;
        }
      }
    },
    disc(x, y, r, color, alpha = 1, n = 20, ry = r) {
      if (!room(n + 3)) return;
      c.set(color);
      const v0 = vert(x, y, alpha);
      for (let i = 0; i <= n; i++) {
        const a = (i / n) * Math.PI * 2;
        vert(x + Math.cos(a) * r, y + Math.sin(a) * ry, alpha);
        if (i) {
          idx[ni++] = v0;
          idx[ni++] = v0 + i;
          idx[ni++] = v0 + i + 1;
        }
      }
    },
    // A feathered dark oval, two triangles: `along` yards each way down the
    // unit vector (dx, dy) and `across` to either side.
    blob(x, y, along, across, dx, dy, alpha) {
      if (!room(4)) return;
      c.setRGB(0.004, 0.008, 0.012);
      const v0 = nv;
      for (let i = 0; i < 4; i++) {
        const u = i === 1 || i === 2 ? 1 : -1;
        const v = i >= 2 ? 1 : -1;
        const n = vert(x + dx * u * along - dy * v * across, y + dy * u * along + dx * v * across, alpha);
        soft[n * 2] = u;
        soft[n * 2 + 1] = v;
      }
      idx[ni++] = v0;
      idx[ni++] = v0 + 1;
      idx[ni++] = v0 + 2;
      idx[ni++] = v0;
      idx[ni++] = v0 + 2;
      idx[ni++] = v0 + 3;
    },
    // `frac` draws only that much of the ring, clockwise from the top.
    ring(x, y, r, w, color, alpha = 1, n = 36, ry = r, frac = 1) {
      if (!room(n * 2 + 4)) return;
      c.set(color);
      const steps = Math.max(1, Math.round(n * frac));
      for (let i = 0; i <= steps; i++) {
        const a = Math.PI / 2 - (i / n) * Math.PI * 2;
        const ca = Math.cos(a);
        const sa = Math.sin(a);
        const v = vert(x + ca * (r - w / 2), y + sa * (ry - w / 2), alpha);
        vert(x + ca * (r + w / 2), y + sa * (ry + w / 2), alpha);
        if (i) {
          // Wound to face up (the ring runs clockwise): art that faces the
          // turf isn't drawn.
          idx[ni++] = v - 2;
          idx[ni++] = v;
          idx[ni++] = v - 1;
          idx[ni++] = v - 1;
          idx[ni++] = v;
          idx[ni++] = v + 1;
        }
      }
    },
    // A filled wedge on the turf from (x, y): the quarterback's eyes when the
    // fog is off.
    wedge(x, y, angle, half, len, color, alpha) {
      if (!room(8)) return;
      c.set(color);
      const v0 = vert(x, y, alpha);
      vert(x + Math.cos(angle - half) * len, y + Math.sin(angle - half) * len, 0);
      vert(x + Math.cos(angle + half) * len, y + Math.sin(angle + half) * len, 0);
      idx[ni++] = v0;
      idx[ni++] = v0 + 1;
      idx[ni++] = v0 + 2;
    },
    // An axis-aligned rectangle on the turf, optionally fading in alpha from
    // y0 to y1 (used by First Person's post-play and replay gain mark).
    rect(x0, y0, x1, y1, color, alpha0 = 1, alpha1 = alpha0) {
      if (!room(6)) return;
      const loX = Math.min(x0, x1);
      const hiX = Math.max(x0, x1);
      const loY = Math.min(y0, y1);
      const hiY = Math.max(y0, y1);
      if (hiX - loX < 1e-4 || hiY - loY < 1e-4) return;
      const aLo = y0 <= y1 ? alpha0 : alpha1;
      const aHi = y0 <= y1 ? alpha1 : alpha0;
      c.set(color);
      const v0 = vert(loX, loY, aLo);
      vert(hiX, loY, aLo);
      vert(loX, hiY, aHi);
      vert(hiX, hiY, aHi);
      idx[ni++] = v0;
      idx[ni++] = v0 + 1;
      idx[ni++] = v0 + 2;
      idx[ni++] = v0 + 1;
      idx[ni++] = v0 + 3;
      idx[ni++] = v0 + 2;
    },
    // Sends the GPU what was drawn, and nothing on a frame without art (the
    // buffers are 306 KB, and most huddles draw none).
    end() {
      geo.setDrawRange(0, ni);
      mesh.visible = ni > 0;
      if (!ni) return;
      if (packed) return packed(nv, ni);
      send(aPos, nv * 3);
      send(aCol, nv * 4);
      send(aSoft, nv * 2);
      aIdx.needsUpdate = true; // (Whole: a partial upload of an index stalls the next frame.)
    },
  };
  return api;
}

// A route drawn only as far downfield as `maxY`: deep routes end in an arrow
// there instead of running to the end zone.
export function clipDepth(pts, maxY) {
  const out = [];
  for (const p of pts) {
    if (p.y <= maxY) {
      out.push(p);
      continue;
    }
    if (out.length) {
      const a = out[out.length - 1];
      const k = (maxY - a.y) / (p.y - a.y || 1);
      if (k > 0.02) out.push({ x: a.x + (p.x - a.x) * k, y: maxY });
    }
    break;
  }
  return out;
}
