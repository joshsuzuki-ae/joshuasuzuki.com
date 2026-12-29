// Node-side loading of the character files.
import fs from "node:fs";
import { parseGlb } from "../../../render/gltf.js";
import { loadClips } from "../loco.js";

const dir = process.env.CHARS || new URL("../../../render/assets/characters/", import.meta.url).pathname;
export async function glb(name) { const b = fs.readFileSync(`${dir}/${name}.glb`); return parseGlb(b.buffer.slice(b.byteOffset, b.byteOffset + b.length), false); }
export const clips = async () => loadClips((await glb("animations")).clips);
