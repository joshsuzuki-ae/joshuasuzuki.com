// Films recorded snaps in the renderer prototype with the contact layer
// patched into its characters.js in flight.
// Needs the server from serve.mjs. Writes numbered JPEG frames per shot.
//   PW=<dir with playwright-core> node tools/film.mjs shots.json outDir [every]
// Env: BASE, ONLY=<pattern>, GPU=1 (installed Chrome on the GPU), SIZE=1280x720
// A shot: { name, key, on: [a, b], from, to, ang, turn, dist, z, at, fov, rate, u, cam, every }
// `from` and `to` are seconds after the snap and may run past the whistle.
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";

const { chromium } = createRequire(path.join(process.env.PW || process.cwd(), "x.js"))("playwright-core");
const [, , list, out, preview] = process.argv;
const shots = JSON.parse(fs.readFileSync(list, "utf8")).filter((s) => !process.env.ONLY || new RegExp(process.env.ONLY).test(s.name));
const b = await chromium.launch(process.env.GPU ? { channel: "chrome", args: ["--mute-audio"] } : { executablePath: "/usr/local/bin/google-chrome", args: ["--no-sandbox", "--enable-unsafe-swiftshader", "--use-angle=swiftshader", "--ignore-gpu-blocklist", "--mute-audio"] });
const [W, H] = (process.env.SIZE || "960x540").split("x").map(Number);

function swap(src, a, c) { if (!src.includes(a)) throw new Error(`patch missed ${a}`); return src.replace(a, c); }

for (const sh of shots) {
  const [date, book, idx, mode] = sh.key.split("/");
  const dir = path.join(out, sh.name);
  fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true });
  const ctx = await b.newContext({ viewport: { width: sh.w || W, height: sh.h || H } });
  const p = await ctx.newPage();
  p.on("pageerror", (e) => { console.error("ERR", e.stack); process.exit(1); });
  p.on("console", (m) => { if (m.type() === "error") console.error(m.text()); });
  const patch = (glob, f) => p.route(glob, async (r) => { const res = await r.fetch(); await r.fulfill({ response: res, body: f(await res.text()) }); });
  await patch("**/render/characters.js", (s) => 'import { createContactLayer } from "../explore/contact/renderer-hook.js";\n' +
    swap(swap(s, "const info = new Map()", "const contact = (window.contact = createContactLayer(data.clips));\n  const info = new Map()"),
      "return info;", "contact.update({ state: s, dt, scale, deadFor, lead }, men, info);\n    return info;"));
  await patch("**/render/main.js", (s) => {
    s = swap(s, 'const DATE = "2027-01-12", BOOK = "reid";', `const DATE = "${date}", BOOK = "${book}";`);
    s = swap(s, "book.scenarios[0]", `book.scenarios[${+idx}]`);
    if (mode === "hold") s = swap(s, "thrown = false;", "thrown = true;");
    return swap(s, "state: () => s,", "state: () => s, clock: () => s.t + deadFor,");
  });
  await p.goto(`${process.env.BASE || "http://localhost:8741"}/qb/gfx/render/index.html?manual&ui=0&quality=${sh.q || 0}${sh.cam ? `&cam=${sh.cam}` : ""}`);
  await p.waitForFunction(() => window.gfxReady, null, { timeout: 300000 });
  const t0 = Date.now();
  const log = await p.evaluate(async (sh) => {
    const g = window.gfx, s = g.state(), A = s.byId[sh.on[0]], B = s.byId[sh.on[1]];
    const at = (id) => { const x = window.contact.bodies.get(id); if (x) return [x.x, x.y]; const pl = s.byId[id]; return [pl.x, pl.y]; };
    g.step(0, true);
    let i = 0;
    while (s.phase === "presnap" || g.clock() < sh.from - 1e-6) { g.step(1000 / 60, true); if (++i % 40 === 0) await new Promise((r) => setTimeout(r)); }
    const ang = sh.ang ?? Math.atan2(B.y - A.y, B.x - A.x) + (sh.turn ?? 1.4);
    let c = null;
    window.film = (n, draw = true) => {
      for (let j = 0; j < n; j++) {
        const a = at(A.id), bb = at(B.id), u = sh.u ?? 0.5;
        const m = [a[0] + (bb[0] - a[0]) * u, a[1] + (bb[1] - a[1]) * u];
        const r = (sh.rate ?? 8) / 60;
        c = c ? [c[0] + (m[0] - c[0]) * r, c[1] + (m[1] - c[1]) * r] : m;
        const d = sh.dist || 7;
        if (!sh.cam) g.fixed([c[0] + Math.cos(ang) * d, c[1] + Math.sin(ang) * d, sh.z || 2.4, c[0], c[1], sh.at ?? 0.9, sh.fov || 40]);
        g.step(1000 / 60, !draw || j < n - 1);
      }
      if (!draw) return null;
      const o = [...window.contact.pairs.values()].find((o) => o.a.id === A.id && o.b.id === B.id);
      return { img: g.image(), t: g.clock(), what: o ? o.c.core.clip || o.c.core.move : (window.contact.slots.get(B.id) || {}).kind || "-" };
    };
    return { ang };
  }, sh);
  const n = Math.round((sh.to - sh.from) * 60), every = +preview || sh.every || 1;
  let last = "";
  const notes = [];
  for (let i = 0; i < n; i += every) {
    const r = await p.evaluate((e) => window.film(e), i ? every : 1);
    fs.writeFileSync(path.join(dir, `${String(i).padStart(4, "0")}.jpg`), Buffer.from(r.img.split(",")[1], "base64"));
    if (r.what !== last) { notes.push(`${r.t.toFixed(2)}:${r.what}`); last = r.what; }
  }
  console.log(sh.name, sh.key, "ang", log.ang.toFixed(2), notes.join(" "), `${((Date.now() - t0) / 1000).toFixed(0)}s`);
  await ctx.close();
}
await b.close();
