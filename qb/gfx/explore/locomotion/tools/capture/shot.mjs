// Needs playwright-core. Serves via serve.mjs.
// shot.mjs spec.json out(.mp4|.jpg|.png) [out2...] — pairs
import { chromium } from "playwright-core"; import fs from "fs"; import { execSync } from "child_process";
const b = await chromium.launch({ executablePath: "/usr/local/bin/google-chrome", args: ["--no-sandbox", "--enable-unsafe-swiftshader", "--use-angle=swiftshader", "--ignore-gpu-blocklist", "--force-color-profile=srgb"] });
const a = process.argv.slice(2);
try {
  for (let k = 0; k < a.length; k += 2) {
    const spec = a[k], out = a[k + 1];
    const p = await b.newPage({ viewport: { width: 400, height: 300 } });
    p.on("pageerror", (e) => { console.log("ERR", e.message); process.exit(1); });
    p.on("console", (m) => m.type() === "error" && console.log(m.text()));
    await p.goto(`http://localhost:8731/r/qb/gfx/explore/locomotion/tools/capture/${process.env.PAGE||"view.html"}?s=${spec}`);
    await p.waitForFunction("window.ready", null, { timeout: 60000 });
    const n = await p.evaluate("window.count");
    const dir = `/tmp/frames-${process.pid}`;
    fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir);
    const t0 = Date.now();
    for (let i = 0; i < n; i++) {
      const d = await p.evaluate((i) => window.frame(i), i);
      fs.writeFileSync(`${dir}/${String(i).padStart(4, "0")}.jpg`, Buffer.from(d.split(",")[1], "base64"));
    }
    if (out.endsWith(".mp4")) execSync(`ffmpeg -y -loglevel error -framerate ${process.env.FPS || 60} -i ${dir}/%04d.jpg -c:v libx264 -crf 20 -preset medium -pix_fmt yuv420p -movflags +faststart ${out}`);
    else if (n === 1) fs.copyFileSync(`${dir}/0000.jpg`, out);
    else execSync(`ffmpeg -y -loglevel error -i ${dir}/%04d.jpg -vf tile=${process.env.TILE || "4x2"} -frames:v 1 -q:v 3 ${out}`);
    if (process.env.KEEP) execSync(`rm -rf ${process.env.KEEP}; mv ${dir} ${process.env.KEEP}`);
    console.log(out, n, Date.now() - t0, "ms");
    await p.close();
  }
} finally { await b.close(); }
