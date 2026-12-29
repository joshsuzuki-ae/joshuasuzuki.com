// The job loop of ../main.js: a test harness server hands out tasks, so any
// browser can run the same list.
export function jobClient(base) {
  if (base === null) return null;
  const post = (path, body) => fetch(`${base}/${path}`, { method: "POST", body }).then((r) => r.json());
  addEventListener("error", (e) => post("fail", String(e.message)));
  addEventListener("unhandledrejection", (e) => post("fail", String((e.reason && e.reason.stack) || e.reason)));
  const numbered = (out, i, ext) => `file/${out}-${String(i).padStart(3, "0")}.${ext}`;
  return {
    fail: (e) => post("fail", e),
    async run(d, info) {
      for (let task; (task = await post("next", JSON.stringify(info))); ) {
        let r = {};
        if (task.do === "shot") { r = await d.shot(task.shot, { settle: task.settle, type: task.type }); await post(`file/${task.out}`, r.img); delete r.img; }
        if (task.do === "clip") await d.clip(task.shot, task, (img, i) => post(numbered(task.out, i, "jpg"), img));
        if (task.do === "pan") await d.pan(task.shot, task, (img, i) => post(numbered(task.out, i, "png"), img));
        if (task.do === "bench") r = await d.bench(task.shot, task);
        if (task.do === "raf") {
          await d.bench(task.shot, { frames: 10, warmup: 10 });
          const ts = [];
          await new Promise((done) => {
            const go = (t) => { d.step(1000 / 60); ts.push(t); if (ts.length < (task.frames || 120)) requestAnimationFrame(go); else done(); };
            requestAnimationFrame(go);
          });
          const iv = ts.slice(1).map((t, i) => t - ts[i]).sort((a, b) => a - b);
          r = { fps: (1000 * (ts.length - 1)) / (ts.at(-1) - ts[0]), median: iv[iv.length >> 1], p95: iv[Math.floor(iv.length * 0.95)] };
        }
        await post(`done/${task.id}`, JSON.stringify(r));
      }
    },
  };
}
