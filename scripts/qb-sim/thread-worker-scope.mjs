// A worker thread's stand-in for a Web Worker's global scope (thread-worker.mjs
// imports it ahead of the worker module).
import { parentPort } from "node:worker_threads";

globalThis.self = { postMessage: (msg) => parentPort.postMessage(msg) };
