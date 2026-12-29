// Downloads the source takes the bake needs into MOCAP (/tmp/mocap).
import fs from "node:fs";
import { execSync } from "node:child_process";
import { CYCLES } from "./recipes.mjs";
import { TAKES } from "./oneshot.mjs";
import { SRC } from "./sources.mjs";

const get = async (url, file) => {
  if (fs.existsSync(file)) return;
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url}: ${r.status}`);
  fs.writeFileSync(file, Buffer.from(await r.arrayBuffer()));
};
fs.mkdirSync(`${SRC}/cmu`, { recursive: true }); fs.mkdirSync(`${SRC}/accad`, { recursive: true });
const ids = [...new Set([...CYCLES, ...TAKES].map((t) => t.src).filter((s) => s && !s.startsWith("Male")))];
for (const id of ids) await get(`https://raw.githubusercontent.com/una-dinosauria/cmu-mocap/master/data/${id.split("_")[0].padStart(3, "0")}/${id}.bvh`, `${SRC}/cmu/${id}.bvh`);
for (const m of ["Male1", "Male2"]) {
  await get(`https://accad.osu.edu/sites/accad.osu.edu/files/${m}_bvh.zip`, `${SRC}/${m}.zip`);
  execSync(`unzip -qoj ${SRC}/${m}.zip '*.bvh' -d ${SRC}/accad`);
}
