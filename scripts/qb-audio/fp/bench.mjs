// Offline renders of First Person's sound, measured for loudness, peaks and
// abrupt cuts. Needs puppeteer-core, Chrome and ffmpeg.
//
//   PUPPETEER=/path/to/puppeteer-core node scripts/qb-audio/fp/bench.mjs [--shared] [--out dir] [--only regex]
//
// --shared renders the same scenarios through the shared engine alone, which
// is what First Person sounded like before its own mixer. --heavy holds every
// sound decoded as before the lighter bank; --lean adds the lighter default's
// fades in pause and at the menu.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import { execSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { scenarios as usual } from "./scenarios.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const arg = (k, d) => (process.argv.includes(k) ? process.argv[process.argv.indexOf(k) + 1] : d);
const shared = process.argv.includes("--shared");
const light = !process.argv.includes("--heavy");
const lean = process.argv.includes("--lean");
const out = arg("--out", fs.mkdtempSync(path.join(os.tmpdir(), "fp-audio-")));
const only = new RegExp(arg("--only", "."));
// --scenarios file.mjs renders that file's `scenarios` in place of the usual ones.
const scenarios = arg("--scenarios", "") ? (await import(pathToFileURL(path.resolve(arg("--scenarios"))).href)).scenarios : usual;
fs.mkdirSync(out, { recursive: true });

const spec = process.env.PUPPETEER || "puppeteer-core";
const req = createRequire(path.join(process.cwd(), "x.js"));
const puppeteer = (await import(pathToFileURL(req.resolve(spec)).href)).default;

const TYPES = { ".js": "text/javascript", ".mjs": "text/javascript", ".json": "application/json", ".mp3": "audio/mpeg", ".html": "text/html" };
const server = http.createServer((q, r) => {
  const u = decodeURIComponent(q.url.split("?")[0]);
  if (u === "/") return r.writeHead(200, { "content-type": "text/html" }).end("<!doctype html><title>bench</title>");
  const f = path.join(ROOT, u);
  if (!f.startsWith(ROOT) || !fs.existsSync(f)) return r.writeHead(404).end();
  r.writeHead(200, { "content-type": TYPES[path.extname(f)] || "application/octet-stream" });
  fs.createReadStream(f).pipe(r);
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));

const browser = await puppeteer.launch({ executablePath: process.env.CHROME || "/usr/local/bin/google-chrome", headless: "new", protocolTimeout: 0, args: ["--no-sandbox"] });
const page = await browser.newPage();
page.on("pageerror", (e) => console.error(String(e)));
page.on("console", (m) => m.type() !== "log" && m.type() !== "info" && console.error(m.text()));
await page.goto(`http://127.0.0.1:${server.address().port}/`);
await page.evaluate(async (o) => (await import("/scripts/qb-audio/fp/bench-page.js")).setup(o), { shared, light, lean });

function loud(file, ss, t) {
  const r = execSync(`ffmpeg -hide_banner -nostats -ss ${ss} -t ${t} -i ${file} -af ebur128=peak=true -f null - 2>&1`).toString();
  const s = r.slice(r.lastIndexOf("Summary:"));
  const g = (k) => Number((s.match(new RegExp(k + ":\\s+(-?[\\d.]+|-inf)")) || [])[1]);
  const m = [...r.matchAll(/M:\s*(-?[\d.]+)/g)].map((x) => +x[1]);
  return { I: g("I"), M: Math.max(...m), TP: g("Peak") };
}

const rows = ["| scenario | LUFS | max momentary | true peak | largest step | clipped |", "|---|---|---|---|---|---|"];
const all = {};
for (const s of scenarios) {
  if (!only.test(s.name) || (shared && s.fpOnly)) continue;
  const res = await page.evaluate((s) => window.render(s), s);
  const f = path.join(out, s.name);
  fs.writeFileSync(f + ".raw", Buffer.from(res.pcm, "base64"));
  execSync(`ffmpeg -y -v error -f f32le -ar 48000 -ac 2 -i ${f}.raw -c:a pcm_f32le ${f}.wav && rm ${f}.raw`);
  const L = { ...loud(f + ".wav", ...s.win), step: res.step, clipped: res.clipped, log: res.log, memory: res.memory, voice: res.voice };
  all[s.name] = L;
  rows.push(`| ${s.name} | ${L.I} | ${L.M} | ${L.TP} | ${L.step} | ${L.clipped} |`);
  console.log(rows.at(-1));
  for (const [n, ss, t] of s.parts || []) {
    const P = (all[`${s.name}.${n}`] = loud(f + ".wav", ss, t));
    rows.push(`| ${s.name}.${n} | ${P.I} | ${P.M} | ${P.TP} | | |`);
    console.log(rows.at(-1));
  }
}
fs.writeFileSync(path.join(out, "bench.md"), rows.join("\n") + "\n");
fs.writeFileSync(path.join(out, "bench.json"), JSON.stringify(all, null, 1));
console.log(out);
await browser.close();
server.close();
