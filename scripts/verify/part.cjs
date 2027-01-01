"use strict";
// Preloaded into a test file (node --test --require scripts/verify/part.cjs)
// to run one part of it: VERIFY_PART="i/n". Each top-level test runs in
// exactly one of the n parts (plan.cjs places them). The file is not edited.

const Module = require("node:module");
const path = require("node:path");
const { isMainThread } = require("node:worker_threads");
const { placer } = require("./plan.cjs");

const asked = process.env.VERIFY_PART;
// Inside `node --test` only the child that runs the file splits it.
if (asked && isMainThread && process.env.NODE_TEST_CONTEXT) {
  delete process.env.VERIFY_PART;
  const [i, n] = asked.split("/").map(Number);
  if (!(Number.isInteger(i) && Number.isInteger(n) && i >= 0 && i < n)) throw new Error(`VERIFY_PART=${asked}: expected i/n`);
  const file = path.basename(process.argv[1] || "", ".test.js");
  const { place } = placer(file, n);
  const real = require("node:test");
  let seen = 0;
  let inside = 0; // tests declared within a kept suite stay with it
  const mine = (fn, suite) =>
    function (...args) {
      if (inside) return fn(...args);
      seen++;
      const name = typeof args[0] === "string" ? args[0] : `#${seen}`;
      if (place(name) !== i) return Promise.resolve();
      const body = args[args.length - 1];
      if (suite && typeof body === "function") {
        args[args.length - 1] = function (...a) {
          inside++;
          try {
            return body.apply(this, a);
          } finally {
            inside--;
          }
        };
      }
      return fn(...args);
    };
  const test = mine(real);
  Object.assign(test, real);
  test.test = test;
  test.it = mine(real.it);
  test.describe = mine(real.describe, true);
  test.suite = mine(real.suite, true);
  for (const how of ["skip", "todo", "only"]) {
    test[how] = mine(real[how]);
    test.it[how] = mine(real.it[how]);
    test.describe[how] = mine(real.describe[how], true);
    test.suite[how] = mine(real.suite[how], true);
  }

  const load = Module._load;
  Module._load = function (request, ...rest) {
    return request === "node:test" ? test : load.call(this, request, ...rest);
  };

  globalThis.__verifyPart = test;
  const shim = "file:///verify-part-node-test.mjs";
  const names = Object.keys(real).filter((k) => /^[A-Za-z_$][\w$]*$/.test(k) && k !== "default");
  Module.registerHooks({
    resolve(spec, ctx, next) {
      return spec === "node:test" ? { url: shim, shortCircuit: true } : next(spec, ctx);
    },
    load(url, ctx, next) {
      if (url !== shim) return next(url, ctx);
      const source = ["const t = globalThis.__verifyPart;", "export default t;", ...names.map((k) => `export const ${k} = t.${k};`)].join("\n");
      return { format: "module", source, shortCircuit: true };
    },
  });

  // A file that got past this would run whole in every part.
  process.on("exit", (code) => {
    if (!seen && !code) {
      console.error(`ERROR: ${file}: no tests were seen to split (scripts/verify/part.cjs).`);
      process.exitCode = 1;
    }
  });
}
