// Swaps outside clips into a baked library, without redoing the bake.
//
//   node tools/swap.mjs <clips.glb | folder> [...] [options] [--out new.bin]
//   node tools/swap.mjs --list [lib.bin]
//
// Clips use the shared 28-bone rig and the characters clip extras (loop,
// duration, speed, heading, contact, strides, root_motion). The role of each
// clip comes from its `move` extra or its name: sprint, run, jog, backpedal,
// shuffle -> gait cycle; accel -> drive cycle; kickslide -> kick cycle; start,
// cut*, comeback, stop, turn -> one-shot. Others are skipped, as are clips that
// hold the ball (`ball`) and copies marked `mirrored`, which are made here.
// One-shots may add `planted` (locked steps), `cut_at` or `go` (about when the
// move happens, seconds) and `turn` (radians).
//
//   --as name=role       role of one clip: gait, drive, kick, start, cut, stop, turn, free
//   --replace old=new    retire the library clip `old` in favour of `new`
//   --speed clip=9       play that cycle at 9 yd/s (changes its cadence)
//   --off regex          switch off other clips that match
//   --only regex         consider only matching clip names
//   --add                keep the clips a new one would otherwise retire
//   --raw                import feet as they are, without pinning contacts
//   --map file.json      per-clip settings: { "clip": { "role", "replace", "speed", "rate", "heading", "from", "mid", "full", "window": [t0, t1] } }
//                        or an array of such entries with a `name`
//   --base lib.bin       library to start from (default assets/locomotion.bin)
//
// Retired clips stay in the file switched off, so `--list` still shows them.
// Without --map, a sidecar <glb>.json or clips.json/manifest.json beside the
// glb is read as more extras per clip.
import fs from "node:fs";
import path from "node:path";
import { here, readGlb, loadClips } from "./common.mjs";
import { makeCtx } from "./retarget.mjs";
import { parseLibrary, unpackLibrary, repackLibrary, roleOf, sectorOf, describeSets } from "../library.js";
import { foldRoot, importCycle, importShot, cycleEntry, mirrorCycle, shotEntries } from "./clips.mjs";

const readLib = (f) => { const b = fs.readFileSync(f); return parseLibrary(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)); };
const args = process.argv.slice(2);
const all = (k) => { const o = []; for (let i; (i = args.indexOf(k)) >= 0;) o.push(args.splice(i, 2)[1]); return o; };
const one = (k, d) => all(k)[0] ?? d, on = (k) => { const i = args.indexOf(k); return i >= 0 && !!args.splice(i, 1); };

if (on("--list")) { console.log(describeSets(readLib(args[0] || here("../assets/locomotion.bin")))); process.exit(0); }
const out = one("--out", "swapped.bin"), base = one("--base", here("../assets/locomotion.bin")), keep = on("--add"), pin = !on("--raw");
const off = all("--off").map((r) => new RegExp(r)), only = new RegExp(one("--only", ".")), pairs = (k) => Object.fromEntries(all(k).map((s) => s.split("=")));
const as = pairs("--as"), pace = pairs("--speed"), rep = Object.fromEntries(Object.entries(pairs("--replace")).map(([o, n]) => [n, o]));
if (!args.length && !off.length) { console.error("usage: node tools/swap.mjs <clips.glb | folder> [--out new.bin] [--as clip=role] [--replace old=new] | --list"); process.exit(1); }

const table = (file) => {
  if (!file || !fs.existsSync(file)) return {};
  let j; try { j = JSON.parse(fs.readFileSync(file, "utf8")); } catch { return {}; }
  j = j.clips || j;
  return Array.isArray(j) ? Object.fromEntries(j.filter((c) => c && c.name).map((c) => [c.name, c])) : j;
};
const map = table(one("--map"));
const H = Math.PI / 2;

const ROLES = [[/throw|catch|tackl|getup|punch|block|rush|carry|hold|fall|jump/, null], [/kick/, "kick"], [/start|burst|launch/, "start"], [/stop|decel/, "stop"],
  [/cut|comeback|break|juke|turn_?around/, "cut"], [/turn|open/, "turn"], [/accel/, "drive"], [/drop_?back/, null], [/sprint|run|jog|trot|walk|backpedal|shuffle|strafe|back/, "gait"]];
const CYCLIC = new Set(["gait", "drive", "kick"]);
const roleFor = (c) => { if (c.role) return [...CYCLIC, "start", "cut", "stop", "turn", "free"].includes(c.role) ? c.role : undefined; if (c.ball === true && !c.move) return null; const k = `${c.move || c.name}`.toLowerCase(); const role = ROLES.find(([r]) => r.test(k))?.[1]; return role === undefined && typeof c.cut_at === "number" ? "cut" : role || null; };

function* find(p) {
  if (fs.statSync(p).isDirectory()) { for (const e of fs.readdirSync(p).sort()) if (!e.startsWith(".") && e !== "raw" && e !== "jobs") yield* find(path.join(p, e)); }
  else if (p.endsWith(".glb")) yield p;
}

const lib = readLib(base), rig = lib.rig, ctx = makeCtx(rig, loadClips());
let list = unpackLibrary(lib);
const old = list.slice(), retired = new Set(), added = [], mirrors = [];
const seen = new Set();
const group = (c) => c.name.replace(/~$/, "");
function retire(m, why) {
  if (retired.has(m) || (!m.loop && !m.use)) return;
  for (const e of old) if (group(e.meta) === group(m) && e.meta.type !== "idle") {
    if (e.meta.loop) e.meta.role = "off"; else delete e.meta.use;
    retired.add(e.meta);
  }
  console.log(`    replaces ${group(m)} (${why})`);
}

// Retires the cycles that cover the same speed.
function makeRoom(role, speed, sec) {
  const lad = role === "gait" ? lib.sets.ladders[sec] : lib.sets[role], near = (c) => Math.abs(Math.log(c.speed / speed));
  const live = (c) => old.find((e) => e.meta.name === c.name && !retired.has(e.meta))?.meta;
  if (role === "kick") { for (const c of lad) if (live(c)) retire(live(c), `${c.speed} yd/s`); return; }
  const best = [...lad].sort((a, b) => near(a) - near(b))[0];
  if (best && near(best) < 0.15) for (const c of lad) if (live(c) && (c === best || near(c) < 0.1)) retire(live(c), `${c.speed} yd/s`);
}

for (const file of args.flatMap((p) => [...find(p)])) {
  const stem = path.basename(file, ".glb"), dir = path.dirname(file);
  const side = { ...table(path.join(dir, "manifest.json")), ...table(path.join(dir, "clips.json")) };
  const own = table(file.replace(/\.glb$/, ".json"));
  const clips = Object.values(readGlb(file).clips).map((c) => foldRoot(c, rig));
  for (const clip of clips) {
    const name = clips.length === 1 && /^(clip0|animation|take|action|armature)/i.test(clip.name) ? stem : clip.name;
    const c = { ...side[name], ...clip, ...(clips.length === 1 && !own[name] ? own : own[name]), ...map[name], name };
    seen.add(name);
    if (as[name]) c.role = as[name];
    if (rep[name]) c.replace = rep[name];
    if (pace[name]) c.rate = +pace[name];
    const target = c.replace && lib.byName[c.replace];
    if (c.replace && !target) throw new Error(`--replace: no clip ${c.replace}`);
    if (target && !c.role) c.role = target.loop ? roleOf(target) : target.type;
    let role = roleFor(c);
    if (!only.test(name)) continue;
    if (typeof c.mirrored === "string" && !c.role && only.test(c.mirrored) && clips.some((o) => o.name === c.mirrored)) { console.log(`skip ${name}: ${c.mirrored} is mirrored here`); continue; }
    if (!role) { console.log(`skip ${name}${role === undefined ? ": unknown role " + c.role : ": no locomotion role (give one with --as)"}`); continue; }
    if (c.rot.filter(Boolean).length < 15) { console.log(`skip ${name}: tracks do not match the rig's bone names`); continue; }
    const src = c.source || `swapped/${name}`, id = lib.byName[name] ? name + "+swap" : name;
    try {
      if (CYCLIC.has(role)) {
        const what = `${c.move || name}`, inPlace = !c.root_motion && c.loop !== false;
        const guess = /back|drop|kick/.test(what) ? Math.PI : /left/.test(what) ? H : /right/.test(what) ? -H : undefined;
        const axis = role === "kick" ? Math.PI : role === "drive" ? 0 : target ? [0, H, -H, Math.PI][sectorOf(target.dir)] : undefined;
        const k = importCycle(ctx, c, { pin, axis, window: c.window, heading: c.heading ?? (inPlace ? guess ?? axis : undefined) });
        if (k.speed < 0.5) throw new Error("the take hardly travels");
        if (c.rate) { k.dur *= k.speed / c.rate; k.speed = +c.rate; }
        else if (target && Math.abs(Math.log(target.speed / k.speed)) > 0.15) console.log(`note: ${name} runs at ${k.speed.toFixed(1)} yd/s against ${target.speed} for ${target.name}; --speed ${name}=${target.speed} retimes it`);
        const sec = sectorOf(k.heading), fresh = [cycleEntry(id, k, src, role, 0)];
        const twin = added.find((e) => e.meta.loop && e.meta.role === role && sectorOf(e.meta.dir) === sec && Math.abs(e.meta.speed / k.speed - 1) < 0.06);
        if (twin && !keep && !target) throw new Error(`same slot as ${twin.meta.name} (use --add to keep both)`);
        if (sec === 1 || sec === 2) mirrors.push([cycleEntry(id + "~", mirrorCycle(k), src, role, 0), k, target]);
        console.log(`${name}: ${role} ${k.speed.toFixed(2)} yd/s, ${(2 / k.dur).toFixed(2)} steps/s, direction ${Math.round(k.heading * 57.3)}°, contact ${k.duty.toFixed(2)}${Math.abs(k.off) > 0.3 ? `, turned ${Math.round(Math.abs(k.off) * 57.3)}° onto the axis` : ""}`);
        if (target) retire(old.find((e) => e.meta.name === target.name).meta, "asked");
        else if (!keep) makeRoom(role, k.speed, sec);
        added.push(...fresh);
      } else {
        const k = importShot(ctx, c, { pin, type: role, window: c.window });
        // A `turn` leaves a backpedal; one that begins running forward is a cut.
        if (role === "turn" && !c.role && k.frames[Math.round(k.frames.length * 0.1)].v[1] > 1) role = "cut";
        const F = k.frames, swung = F[F.length - 1].root[2] - F[0].root[2];
        if (role === "cut" && Math.abs(c.turn) > 0.5 && Math.abs(c.turn) < 6.3) k.swing = Math.abs(c.turn) * (Math.abs(c.turn) > 3 ? Math.sign(swung) : Math.sign(c.turn));
        if (c.from !== undefined && lib.byName[c.from]?.type !== "idle") { console.log(`    note: no stance ${c.from}; playing ${name} from any stance`); delete c.from; }
        Object.assign(k, { full: c.full ?? ((role === "cut" || role === "start") && k.peak > 6), from: role === "start" ? c.from : undefined, mid: c.mid ?? k.mid });
        const fresh = shotEntries(id, k, role, src, { use: role !== "free" }), m = fresh[0].meta;
        if (!target && (role === "cut" || role === "turn") && Math.abs(m.turn) < 0.5) throw new Error(`turns only ${Math.round(m.turn * 57.3)}°`);
        console.log(`${name}: ${role} ${m.dur.toFixed(2)} s, ${m.vin === undefined ? "peak " + m.peak : m.vin + " -> " + m.vout} yd/s${m.turn === undefined ? "" : ", turn " + Math.round(m.turn * 57.3) + "°"}${k.clock ? ", in step" : ""}`);
        if (target) retire(old.find((e) => e.meta.name === target.name).meta, "asked");
        else if (!keep && (role === "cut" || role === "start")) for (const { meta: o } of old) {
          if (!o.use || o.type !== role || retired.has(o)) continue;
          if (role === "cut" ? Math.abs(Math.abs(o.turn) - Math.abs(m.turn)) < 0.4 && Math.abs(Math.log(o.vin / Math.max(0.5, m.vin))) < 0.3 : c.from ? o.from === c.from : true) retire(o, o.type);
        }
        added.push(...fresh);
      }
    } catch (err) { console.log(`skip ${name}: ${err.message}`); }
  }
}
// A sideways cycle fills the other side too, unless a clip was given for it.
for (const [e, k, target] of mirrors) {
  const sec = sectorOf(e.meta.dir);
  if (!added.some((o) => o.meta.loop && sectorOf(o.meta.dir) === sec && Math.abs(o.meta.speed / k.speed - 1) < 0.1)) { added.push(e); if (target) makeRoom(e.meta.role, target.speed, sec); else if (!keep) makeRoom(e.meta.role, e.meta.speed, sec); }
}
for (const { meta } of old) if (off.some((r) => r.test(meta.name)) && (meta.use || (meta.type === "cycle" && meta.role !== "off"))) retire(meta, "--off");
if (!added.length && !retired.size) { console.error("no clips imported"); process.exit(1); }
const fresh = new Set(added.map((e) => e.meta.name));
list = [...list.filter((e) => !fresh.has(e.meta.name)), ...added];
const buf = repackLibrary(list, rig.rest);
const next = parseLibrary(buf); // fails here if a ladder was emptied
fs.writeFileSync(out, Buffer.from(buf));
for (const k of [...Object.keys(as), ...Object.keys(rep), ...Object.keys(pace)]) if (!seen.has(k)) console.warn(`warning: no clip named ${k} in the input`);
console.log(`\n${describeSets(next)}\n\nwrote ${out}. Measure it: node tools/bench.mjs blend blend,lib=${out}  and  node tools/kinematics.mjs ${out}`);
