// The WebGPU engine and its GLSL compilers, fetched only in WebGPU mode.
import { WebGPUEngine } from "./vendor/babylon-webgpu.js";

const at = (n) => ({ jsPath: new URL(`./vendor/wasm/${n}.js`, import.meta.url).href, wasmPath: new URL(`./vendor/wasm/${n}.wasm`, import.meta.url).href });

export async function createWebGPU(canvas, opts) {
  const e = await WebGPUEngine.CreateAsync(canvas, { ...opts, setMaximumLimits: true, glslangOptions: at("glslang"), twgslOptions: at("twgsl") });
  // The lifted GLSL samples textures inside branches, as three.js allows.
  const dev = e._device, make = dev.createShaderModule.bind(dev);
  dev.createShaderModule = (desc) => make(desc.code.includes("derivative_uniformity") ? desc : { ...desc, code: `diagnostic(off, derivative_uniformity);\n${desc.code}` });
  return e;
}
