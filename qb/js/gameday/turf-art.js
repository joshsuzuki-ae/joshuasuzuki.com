import * as THREE from "./vendor/three.module.min.js";

// Flat art on the turf: route lines, rings, the landing spot, coverage after
// the play. One mesh, refilled each frame, drawn after the players so they
// stand in front of it.
export function createTurfArt(maxVerts = 9000) {
  const pos = new Float32Array(maxVerts * 3);
  const col = new Float32Array(maxVerts * 4);
  const idx = new Uint16Array(maxVerts * 3);
  const geo = new THREE.BufferGeometry();
  const aPos = new THREE.BufferAttribute(pos, 3);
  const aCol = new THREE.BufferAttribute(col, 4);
  const aIdx = new THREE.BufferAttribute(idx, 1);
  aPos.setUsage(THREE.DynamicDrawUsage);
  aCol.setUsage(THREE.DynamicDrawUsage);
  aIdx.setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute("position", aPos);
  geo.setAttribute("color", aCol);
  geo.setIndex(aIdx);
  const mat = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, toneMapped: false, fog: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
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
    return nv++;
  };
  const send = (attribute, count) => {
    attribute.clearUpdateRanges();
    attribute.addUpdateRange(0, count);
    attribute.needsUpdate = true;
  };
  const head = (tip, tx, ty, dx, dy, arrow, alpha) => {
    const v0 = vert(tip.x, tip.y, alpha);
    vert(tx - dy * arrow * 0.55, ty + dx * arrow * 0.55, alpha);
    vert(tx + dy * arrow * 0.55, ty - dx * arrow * 0.55, alpha);
    idx[ni++] = v0;
    idx[ni++] = v0 + 1;
    idx[ni++] = v0 + 2;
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
      if (pts.length < 2 || !room(dash ? pts.length * 40 : pts.length * 2 + 4)) return;
      const h = w / 2;
      c.set(color);
      if (!dash) {
        // One ribbon with mitered bends, so no two pieces of it overlap.
        const path = [pts[0]];
        for (let i = 1; i < pts.length; i++) {
          const q = path[path.length - 1];
          if (Math.hypot(pts[i].x - q.x, pts[i].y - q.y) >= 1e-4) path.push(pts[i]);
        }
        if (path.length < 2) return;
        const n = path.length;
        const tip = path[n - 1];
        const prev = path[n - 2];
        const L = Math.hypot(tip.x - prev.x, tip.y - prev.y);
        const ux = (tip.x - prev.x) / L;
        const uy = (tip.y - prev.y) / L;
        const end = arrow ? Math.max(0, L - arrow * 0.8) : L;
        const stop = { x: prev.x + ux * end, y: prev.y + uy * end };
        let last = -1;
        for (let i = 0; i < n; i++) {
          const p = i === n - 1 ? stop : path[i];
          const a = path[Math.max(0, i - 1)];
          const b = path[Math.min(n - 1, i + 1)];
          let dx = 0;
          let dy = 0;
          let mx = 0;
          let my = 0;
          if (i > 0) {
            const l = Math.hypot(path[i].x - a.x, path[i].y - a.y);
            dx = (path[i].x - a.x) / l;
            dy = (path[i].y - a.y) / l;
          }
          if (i < n - 1) {
            const l = Math.hypot(b.x - p.x, b.y - p.y);
            mx = (b.x - p.x) / l;
            my = (b.y - p.y) / l;
          }
          if (i === 0) [dx, dy] = [mx, my];
          if (i === n - 1) [mx, my] = [dx, dy];
          let tx = dx + mx;
          let ty = dy + my;
          const tl = Math.hypot(tx, ty);
          if (tl < 1e-3) [tx, ty] = [mx, my];
          else [tx, ty] = [tx / tl, ty / tl];
          const k = h / Math.max(0.5, tx * mx + ty * my);
          const v = vert(p.x - ty * k, p.y + tx * k, alpha);
          vert(p.x + ty * k, p.y - tx * k, alpha);
          if (last >= 0) {
            idx[ni++] = last;
            idx[ni++] = last + 1;
            idx[ni++] = v;
            idx[ni++] = last + 1;
            idx[ni++] = v + 1;
            idx[ni++] = v;
          }
          last = v;
        }
        if (arrow) head(tip, stop.x, stop.y, ux, uy, arrow, alpha);
        return;
      }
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
        const period = dash[0] + dash[1];
        for (let s = -(run % period); s < end; s += period) {
          const s0 = Math.max(0, s);
          const s1 = Math.min(end, s + dash[0]);
          if (s1 <= s0) continue;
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
        }
        run += L;
        if (last && arrow) head(b, a.x + dx * end, a.y + dy * end, dx, dy, arrow, alpha);
      }
    },
    // A soft round shade on the turf, darkest in the middle.
    shade(x, y, r, alpha, ry = r, n = 12) {
      if (!room(n + 3)) return;
      c.setRGB(0, 0, 0);
      const v0 = vert(x, y, alpha);
      for (let i = 0; i <= n; i++) {
        const a = (i / n) * Math.PI * 2;
        vert(x + Math.cos(a) * r, y + Math.sin(a) * ry, 0);
        if (i) {
          idx[ni++] = v0;
          idx[ni++] = v0 + i;
          idx[ni++] = v0 + i + 1;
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
      send(aPos, nv * 3);
      send(aCol, nv * 4);
      send(aIdx, ni);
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
