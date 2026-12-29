// Renders recordings from ../film.mjs in headless Chrome.
//   node shot.mjs <spec.json> <out.mp4|.jpg> [spec2 out2 ...]
// Needs playwright-core and ffmpeg. CHROME, OUT (recordings, /tmp/loc),
// QB (the qb folder), FPS (60) and TILE (layout of a multi-frame .jpg) are optional.
import { chromium } from "playwright-core";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { execSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const qb = process.env.QB || fileURLToPath(new URL("../../../../../", import.meta.url)), data = process.env.OUT || "/tmp/loc";
const TYPES = { ".js": "text/javascript", ".html": "text/html", ".json": "application/json" };
const server = http.createServer((q, r) => {
  const u = decodeURIComponent(q.url.split("?")[0]);
  const f = u.startsWith("/loc/") ? path.join(data, u.slice(5)) : path.join(qb, u.replace(/^\/app\//, ""));
  fs.readFile(f, (e, d) => { if (e) { r.writeHead(404); r.end(); return; } r.writeHead(200, { "content-type": TYPES[path.extname(f)] || "application/octet-stream" }); r.end(d); });
}).listen(0, "127.0.0.1");
await new Promise((ok) => server.on("listening", ok));
const port = server.address().port;

const b = await chromium.launch({ executablePath: process.env.CHROME || "/usr/local/bin/google-chrome", args: ["--no-sandbox", "--enable-unsafe-swiftshader", "--use-angle=swiftshader", "--ignore-gpu-blocklist", "--force-color-profile=srgb"] });
const a = process.argv.slice(2);
const dir = `/tmp/frames-${process.pid}`;
try {
  for (let k = 0; k < a.length; k += 2) {
    const spec = a[k], out = a[k + 1];
    const p = await b.newPage({ viewport: { width: 400, height: 300 } });
    p.on("pageerror", (e) => { console.log("ERR", e.message); process.exit(1); });
    p.on("console", (m) => m.type() === "error" && console.log(m.text()));
    await p.goto(`http://127.0.0.1:${port}/app/gfx/explore/locomotion/tools/capture/view.html?s=${spec}`);
    await p.waitForFunction(() => window.ready, null, { timeout: 60000 });
    const n = await p.evaluate(() => window.count);
    fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir);
    const t0 = Date.now();
    for (let i = 0; i < n; i++) {
      const d = await p.evaluate((i) => window.frame(i), i);
      fs.writeFileSync(`${dir}/${String(i).padStart(4, "0")}.jpg`, Buffer.from(d.split(",")[1], "base64"));
    }
    if (out.endsWith(".mp4")) execSync(`ffmpeg -y -loglevel error -framerate ${process.env.FPS || 60} -i ${dir}/%04d.jpg -c:v libx264 -crf 20 -preset medium -pix_fmt yuv420p -movflags +faststart ${out}`);
    else if (n === 1) fs.copyFileSync(`${dir}/0000.jpg`, out);
    else execSync(`ffmpeg -y -loglevel error -i ${dir}/%04d.jpg -vf tile=${process.env.TILE || "4x2"} -frames:v 1 -q:v 3 ${out}`);
    if (process.env.KEEP) execSync(`rm -rf ${process.env.KEEP}; mv ${dir} ${process.env.KEEP}`); else fs.rmSync(dir, { recursive: true, force: true });
    console.log(out, n, Date.now() - t0, "ms");
    await p.close();
  }
} finally { await b.close(); server.close(); }
