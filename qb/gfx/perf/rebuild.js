// Changing from one stadium or look to another.

// Stands in for a kept material's dispose(). It lives out here because a
// function made inside hold() would keep that whole build in memory.
const keptAlive = () => {};

// Keeps compiled programs alive from one build to the next. three.js
// drops a program with the last material that uses it, so one material
// per program stays behind, emptied of all that tied it to its build.
export function createProgramKeeper(renderer) {
  const props = renderer.properties;
  let held = [];
  const letGo = (list) => { for (const m of list) { delete m.dispose; m.dispose(); } };
  const empty = (m) => {
    const p = props.get(m);
    for (const k of ["uniforms", "uniformsList", "environment", "envMap", "fog", "lightProbeGridArray"]) if (k in p) p[k] = null;
    for (const k of ["onBeforeCompile", "customProgramCacheKey", "onBeforeRender"]) if (Object.hasOwn(m, k)) delete m[k];
    for (const k of Object.keys(m)) if (m[k] && m[k].isTexture) m[k] = null;
    m.userData = {};
    if (m.uniforms) m.uniforms = {};
  };
  return {
    get size() { return held.length; },
    // Call before a build is freed, and call what it returns afterwards.
    // Only programs of materials that the build disposes are kept.
    hold(materials) {
      const before = held, kept = [], seen = new Set(), undo = [];
      held = kept;
      for (const m of new Set(materials)) {
        if (!m || !props.has(m)) continue;
        const programs = props.get(m).programs;
        if (!programs || !programs.size) continue;
        const own = Object.hasOwn(m, "dispose") ? m.dispose : null, free = m.dispose;
        const back = () => { if (own) m.dispose = own; else delete m.dispose; };
        undo.push(back);
        m.dispose = function () {
          back();
          const fresh = [...programs.values()].filter((g) => !seen.has(g));
          const listeners = (m._listeners && m._listeners.dispose) || [];
          // Anyone else listening must hear of it now.
          if (!fresh.length || listeners.length !== 1) return free.call(m);
          for (const g of fresh) seen.add(g);
          kept.push(m);
          m.dispose = keptAlive;
        };
      }
      return () => {
        for (const back of undo) back();
        for (const m of kept) { m.dispose = keptAlive; empty(m); }
        letGo(before);
      };
    },
    clear() { letGo(held); held = []; },
  };
}

// Frees a finished build and keeps its programs for the next.
export function freeBuild(b, programs, materials, gone) {
  const release = gone ? () => {} : programs.hold(materials());
  b.free();
  release();
}

// Calls this module takes in a world's life (hooks.js lists them).
export function hooks() {
  return {};
}
