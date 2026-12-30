// Checks that every voice and stadium clip decoded on its own (qb/fp/js/audio/voice-cache.js)
// matches the same clip cut from the whole decoded sprite.
//
//   PUPPETEER=/path/to/puppeteer-core node scripts/qb-audio/fp/slices.mjs [--rate 48000] [--every 10] [--only regex]
//   PLAYWRIGHT=/path/to/playwright node scripts/qb-audio/fp/slices.mjs --browser firefox
import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const at = process.argv.indexOf("--rate");
const rate = at > 0 ? Number(process.argv[at + 1]) : 0;
const arg = (k, d) => (process.argv.includes(k) ? process.argv[process.argv.indexOf(k) + 1] : d);
const every = Number(arg("--every", 1));
const other = arg("--browser", "");
const only = arg("--only", ".");
const req = createRequire(path.join(process.cwd(), "x.js"));
const lib = (await import(pathToFileURL(req.resolve(other ? process.env.PLAYWRIGHT || "playwright" : process.env.PUPPETEER || "puppeteer-core")).href)).default;

const TYPES = { ".js": "text/javascript", ".json": "application/json", ".mp3": "audio/mpeg" };
const server = http.createServer((q, r) => {
  const u = decodeURIComponent(q.url.split("?")[0]);
  if (u === "/") return r.writeHead(200, { "content-type": "text/html" }).end("<!doctype html><title>slices</title>");
  const f = path.join(ROOT, u);
  if (!f.startsWith(ROOT) || !fs.existsSync(f)) return r.writeHead(404).end();
  r.writeHead(200, { "content-type": TYPES[path.extname(f)] || "application/octet-stream" });
  fs.createReadStream(f).pipe(r);
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const browser = other ? await lib[other].launch() : await lib.launch({ executablePath: process.env.CHROME || "/usr/local/bin/google-chrome", headless: "new", protocolTimeout: 0, args: ["--no-sandbox"] });
const page = await browser.newPage();
await page.goto(`http://127.0.0.1:${server.address().port}/`);

const rows = await page.evaluate(async ([forced, every, only]) => {
  const { openSprite } = await import("/qb/fp/js/audio/voice-cache.js");
  const markerShift = (buf, marker) => {
    const d = buf.getChannelData(0);
    for (let i = 0; i < buf.sampleRate * 0.6; i++) if (Math.abs(d[i]) > 0.25) return i / buf.sampleRate - marker;
    return 0;
  };
  const out = [];
  const { filled } = await import("/qb/fp/js/audio/packs/index.js");
  const packs = filled().filter((p) => p.lazy ?? p.kind === "stadium").map((p) => [`/qb/fp/audio/${p.name}/`, "bank.json", [p.name], 0]);
  for (const [dir, index, names, own] of [["/qb/audio/", "manifest.json", ["coach", "coach-hot", "qb", "qb-hot", "relay"], 16000], ["/qb/fp/audio/", "bank.json", ["stadium"], 24000], ...packs]) {
    const m = await (await fetch(dir + index)).json();
    const rate = forced || own || m.sprites[names[0]].sr;
    const ctx = new OfflineAudioContext(1, 1, rate);
    const decode = (ab) => ctx.decodeAudioData(ab);
    for (const name of names.filter((n) => new RegExp(only).test(n))) {
      const ab = await (await fetch(dir + m.sprites[name].url)).arrayBuffer();
      const t0 = performance.now();
      const sp = await openSprite(ab, { marker: m.sprites[name].marker, decode, markerShift, make: (ch, n, sr) => ctx.createBuffer(ch, n, sr) });
      const openMs = performance.now() - t0;
      if (!sp) {
        out.push({ name, failed: true });
        continue;
      }
      const t1 = performance.now();
      const whole = await decode(ab.slice(0));
      const fullMs = performance.now() - t1;
      const shift = markerShift(whole, m.sprites[name].marker);
      const w = whole.getChannelData(0);
      const clips = Object.entries(m.clips).filter(([, c]) => c.sprite === name).filter((_, i) => i % every === 0);
      let worst = { snr: Infinity };
      const times = [];
      let maxDiff = 0;
      for (const [id, c] of clips) {
        const t = performance.now();
        const got = await sp.clip(c);
        times.push(performance.now() - t);
        const p = got.buf.getChannelData(0);
        const a = Math.round((c.s + shift) * rate);
        const b = Math.round(got.s * rate);
        const n = Math.floor(c.d * rate);
        let sig = 0;
        let err = 0;
        for (let i = 0; i < n; i++) {
          const d = (w[a + i] || 0) - (p[b + i] || 0);
          sig += (w[a + i] || 0) ** 2;
          err += d * d;
          maxDiff = Math.max(maxDiff, Math.abs(d));
        }
        const snr = err ? 10 * Math.log10(sig / err) : 200;
        if (snr < worst.snr) worst = { snr: +snr.toFixed(1), id };
      }
      times.sort((x, y) => x - y);
      out.push({ name, clips: clips.length, lagMs: +(sp.lag * 1000).toFixed(1), openMs: Math.round(openMs), fullMs: Math.round(fullMs), medianMs: +times[times.length >> 1].toFixed(1), p99Ms: +times[Math.floor(times.length * 0.99)].toFixed(1), worstSnrDb: worst.snr, worst: worst.id, maxDiff: +maxDiff.toFixed(4) });
    }
  }
  return out;
}, [rate, every, only]);
console.table(rows);
await browser.close();
server.close();
if (rows.some((r) => r.failed || r.worstSnrDb < 20)) process.exit(1);
