// The WebGPU engine and its GLSL compilers, fetched only in WebGPU mode.
import { WebGPUEngine } from "./vendor/babylon-webgpu.js";

const at = (n) => ({ jsPath: new URL(`./vendor/wasm/${n}.js`, import.meta.url).href, wasmPath: new URL(`./vendor/wasm/${n}.wasm`, import.meta.url).href });

export const createWebGPU = (canvas, opts) => WebGPUEngine.CreateAsync(canvas, { ...opts, setMaximumLimits: true, glslangOptions: at("glslang"), twgslOptions: at("twgsl") });
