// Needs playwright-core on NODE_PATH (or run from a folder that has it).
//   node capture.mjs sheet out.jpg '<json shot>' t0,t1,...   [cols]
//   node capture.mjs clip out.mp4 '<json shot>' t0 t1 [fps]
//   node capture.mjs still out.jpg '<json shot>'
//   node capture.mjs batch jobs.json      [{mode, out, shot, args}] in one page load
// Env: QUERY, W, H, BASE, CHROME
import { createRequire } from "node:module";
import fs from "node:fs"; import os from "node:os"; import path from "node:path"; import { execFileSync } from "node:child_process";
const req = createRequire(path.join(process.env.PW || process.cwd(), "x.js"));
const { chromium } = req("playwright-core");
const [, , mode, out, spec, ...rest] = process.argv;
const W = +(process.env.W || 640), H = +(process.env.H || 400), shot = JSON.parse(spec || "{}");
const b = await chromium.launch({ executablePath: process.env.CHROME || "/usr/local/bin/google-chrome", args: ["--no-sandbox", "--enable-unsafe-swiftshader", "--use-angle=swiftshader", "--ignore-gpu-blocklist", "--mute-audio"] });
try {
  const p = await b.newPage({ viewport: { width: W, height: H } });
  p.on("console", (m) => { if (m.type() === "error") console.error(m.text().slice(0, 2000)); });
  p.on("pageerror", (e) => { console.error("ERR", e.message, e.stack); process.exit(1); });
  await p.goto(`${process.env.BASE || "http://localhost:8741"}/qb/gfx/explore/contact/demo.html?manual&${process.env.QUERY || ""}`);
  await p.waitForFunction(() => window.labReady, null, { timeout: 240000 });
  const grab = async (s, f) => {
    if ((s.approaches || []).length > 1) { await p.evaluate((s) => window.lab.shot(s), s); await p.screenshot({ path: f, type: "jpeg", quality: 90 }); return; }
    const img = await p.evaluate((s) => window.lab.shot(s), s);
    fs.writeFileSync(f, Buffer.from(img.split(",")[1], "base64"));
  };
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cap"));
  const name = (i) => path.join(tmp, String(i).padStart(5, "0") + ".jpg");
  async function job(mode, out, shot, rest) {
    if (mode === "still") await grab(shot, out);
    else if (mode === "sheet") {
      const ts = rest[0].split(",");
      for (let i = 0; i < ts.length; i++) { const [t, a, e] = ts[i].split("@").map(Number); await grab({ ...shot, t, ...(a !== undefined ? { angle: a } : {}), ...(e !== undefined ? { elev: e } : {}) }, name(i)); }
      const cols = +(rest[1] || 4);
      execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-i", path.join(tmp, "%05d.jpg"), "-vf", `tile=${cols}x${Math.ceil(ts.length / cols)}`, "-frames:v", "1", "-q:v", "3", out]);
    } else if (mode === "clip") {
      const [t0, t1, fps = 60] = rest.map(Number), n = Math.round((t1 - t0) * fps);
      for (let i = 0; i < n; i++) await grab({ ...shot, t: t0 + i / fps }, name(i));
      execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-framerate", process.env.OUTFPS || String(fps), "-i", path.join(tmp, "%05d.jpg"), "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "20", "-movflags", "+faststart", out]);
  }
  for (const f of fs.readdirSync(tmp)) fs.rmSync(path.join(tmp, f));
  }
  if (mode === "batch") for (const j of JSON.parse(fs.readFileSync(out, "utf8"))) await job(j.mode, j.out, j.shot, j.args || []);
  else await job(mode, out, shot, rest);
  fs.rmSync(tmp, { recursive: true });
} finally { await b.close(); }
