#!/usr/bin/env node
// Builds the deployed copy of QB1, First Person and Playbook Designer.
//
//   node scripts/game-bundle/bundle.js --out <dir> [--prefix p/7k4m9x2v] [--root <repo>]
//
// <dir> gets qb/ and playbook/ as they are in the source, plus <game>/bundles/
// holding every file the pages load under a name that carries a hash of its
// contents, and the three pages rewritten to load those files. The source
// tree is only read.
"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { createRequire } = require("node:module");

const esbuild = createRequire(__filename)("esbuild");

const GAMES = ["qb", "playbook"];
const PAGES = [
  { page: "qb/index.html", name: "qb1" },
  { page: "qb/fp/index.html", name: "first-person" },
  { page: "playbook/index.html", name: "playbook" },
];
const LAZY = { "qb/js/gameday/index.js": "gameday" };
const BUNDLES = "bundles";
const IMMUTABLE = "public, max-age=31536000, immutable";
const NO_STORE = "no-cache, no-store, must-revalidate";
const DEFAULT_PREFIX = "p/7k4m9x2v";

const posix = path.posix;
const hash = (data) => crypto.createHash("sha256").update(data).digest("hex").slice(0, 12);
const clean = (ref) => ref.split(/[?#]/)[0];
const relTo = (fromDir, to) => {
  const r = posix.relative(fromDir, to);
  return r.startsWith("../") ? r : `./${r}`;
};
const gameOf = (file) => (GAMES.includes(file.split("/")[0]) ? file.split("/")[0] : GAMES[0]);
const bundlesOf = (file) => `${gameOf(file)}/${BUNDLES}`;

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

// new URL("...", import.meta.url), with a quoted string or a template.
const URL_RE = /new URL\(\s*(?:"([^"\n]*)"|'([^'\n]*)'|`([^`\n]*)`)\s*,\s*import\.meta\.url\s*,?\s*\)/g;

async function bundleGames({ root, out, prefix = DEFAULT_PREFIX }) {
  root = fs.realpathSync(root);
  out = path.resolve(out);
  prefix = prefix.replace(/^\/+|\/+$/g, "");
  const abs = (rel) => path.join(root, rel);
  const rel = (file) => path.relative(root, file).split(path.sep).join("/");
  const read = (file) => fs.readFileSync(abs(file));
  const sitePath = (file) => `/${prefix ? `${prefix}/` : ""}${file}`;

  const files = new Map(); // output path -> Buffer
  const memo = new Map();
  const once = (key, make) => {
    if (!memo.has(key)) memo.set(key, Promise.resolve().then(make));
    return memo.get(key);
  };
  const emit = (dir, stem, ext, data) => {
    const buf = Buffer.isBuffer(data) ? data : Buffer.from(data);
    const name = `${dir}/${stem}-${hash(buf)}${ext}`;
    files.set(name, buf);
    return name;
  };
  const workers = [];
  const entries = [];

  const exists = (file, from) => {
    if (file.startsWith("../") || !fs.existsSync(abs(file))) throw new Error(`${from}: ${file} does not exist`);
    return fs.statSync(abs(file));
  };

  // A stylesheet, with the files it names hashed too.
  const css = (file) =>
    once(file, async () => {
      const dir = bundlesOf(file);
      const src = read(file).toString("utf8");
      const re = /url\(\s*(["']?)([^"')]+)\1\s*\)|@import\s+(["'])([^"']+)\3/g;
      let text = "";
      let at = 0;
      for (const m of src.matchAll(re)) {
        const ref = m[2] ?? m[4];
        if (/^(data:|#|https?:)/.test(ref)) continue;
        const target = ref.startsWith("/") ? clean(ref).slice(1) : posix.join(posix.dirname(file), clean(ref));
        const hashed = await asset(target, file);
        text += src.slice(at, m.index) + (m[2] !== undefined ? `url("${relTo(dir, hashed)}")` : `@import "${relTo(dir, hashed)}"`);
        at = m.index + m[0].length;
      }
      text += src.slice(at);
      return emit(dir, posix.basename(file, ".css"), ".css", text);
    });

  // A whole folder, for addresses the code builds at run time.
  const folder = (dir) =>
    once(`${dir}/`, () => {
      const list = walk(abs(dir)).filter((f) => !f.endsWith(".md"));
      const h = crypto.createHash("sha256");
      for (const f of list) {
        if (/\.(m?js|css|html)$/.test(f)) throw new Error(`${dir}: a folder of assets holds ${rel(f)}`);
        h.update(path.relative(abs(dir), f)).update("\0").update(fs.readFileSync(f)).update("\0");
      }
      const name = `${bundlesOf(dir)}/${posix.basename(dir)}-${h.digest("hex").slice(0, 12)}`;
      for (const f of list) files.set(`${name}/${path.relative(abs(dir), f).split(path.sep).join("/")}`, fs.readFileSync(f));
      return name;
    });

  const asset = (file, from) => {
    const st = exists(file, from);
    if (st.isDirectory()) throw new Error(`${from}: ${file} is a folder`);
    if (file.endsWith(".css")) return css(file);
    if (/\.m?js$/.test(file)) return worker(file);
    return once(file, () => {
      const ext = posix.extname(file);
      return emit(bundlesOf(file), posix.basename(file, ext), ext, read(file));
    });
  };

  // Points each import.meta.url address at the hashed copy of its target.
  const rewrite = async (file, dir) => {
    const src = read(file).toString("utf8");
    if (!src.includes("import.meta")) return src;
    const here = posix.dirname(file);
    let text = "";
    let at = 0;
    let found = 0;
    for (const m of src.matchAll(URL_RE)) {
      const ref = m[1] ?? m[2] ?? m[3];
      let next;
      const hole = m[3] !== undefined ? ref.indexOf("${") : -1;
      if (hole >= 0) {
        const cut = ref.lastIndexOf("/", hole);
        if (cut < 0) throw new Error(`${file}: cannot place ${ref}`);
        const base = posix.join(here, ref.slice(0, cut));
        if (!exists(base, file).isDirectory()) throw new Error(`${file}: ${base} is not a folder`);
        next = "`" + relTo(dir, await folder(base)) + ref.slice(cut) + "`";
      } else if (ref.endsWith("/")) {
        const base = posix.join(here, ref).replace(/\/$/, "");
        if (!exists(base, file).isDirectory()) throw new Error(`${file}: ${base} is not a folder`);
        next = JSON.stringify(`${relTo(dir, await folder(base))}/`);
      } else {
        next = JSON.stringify(relTo(dir, await asset(posix.join(here, ref), file)));
      }
      text += `${src.slice(at, m.index)}new URL(${next}, import.meta.url)`;
      at = m.index + m[0].length;
      found++;
    }
    text += src.slice(at);
    if ((src.match(/import\.meta/g) || []).length !== found) {
      throw new Error(`${file}: import.meta is used in a way the bundler cannot place`);
    }
    // Hashed copies never change, so the browser's copy is always current.
    return text.replace(/cache:\s*"no-cache"/g, 'cache: "default"');
  };

  const options = (entry, plugins) => ({
    absWorkingDir: root,
    entryPoints: [entry],
    bundle: true,
    write: false,
    format: "esm",
    platform: "browser",
    target: "es2022",
    minifyWhitespace: true,
    minifySyntax: true,
    charset: "utf8",
    legalComments: "inline",
    metafile: true,
    logLevel: "silent",
    plugins,
  });

  const loader = (dir) => ({
    name: "addresses",
    setup(b) {
      b.onLoad({ filter: /\.m?js$/, namespace: "file" }, async (args) => ({
        contents: await rewrite(rel(args.path), dir),
        loader: "js",
      }));
    },
  });

  const build = async (entry, plugins) => {
    const r = await esbuild.build(options(entry, plugins));
    if (r.outputFiles.length !== 1) throw new Error(`${entry}: expected one file`);
    return r;
  };

  const worker = (file) =>
    once(file, async () => {
      const dir = bundlesOf(file);
      const r = await build(abs(file), [loader(dir)]);
      const name = emit(dir, posix.basename(file, posix.extname(file)), ".js", r.outputFiles[0].text);
      workers.push({ source: file, file: name });
      return name;
    });

  const exportsOf = async (file) => {
    const src = read(file).toString("utf8");
    const r = await esbuild.build({
      absWorkingDir: root,
      entryPoints: [abs(file)],
      bundle: /export\s*\*\s*from/.test(src),
      write: false,
      format: "esm",
      metafile: true,
      logLevel: "silent",
    });
    return Object.values(r.metafile.outputs)[0].exports;
  };

  // The modules an entry imports statically.
  const graph = async (file) => {
    const r = await build(abs(file), [
      {
        name: "static",
        setup(b) {
          b.onResolve({ filter: /.*/ }, (a) => (a.kind === "dynamic-import" ? { path: a.path, external: true } : null));
        },
      },
    ]);
    return new Set(Object.keys(r.metafile.inputs));
  };

  const entry = async (file, name) => {
    const dir = bundlesOf(file);
    const own = await graph(file);
    const lazy = [];
    for (const [target, lazyName] of Object.entries(LAZY)) {
      if (!fs.existsSync(abs(target)) || own.has(target)) continue;
      const used = [...own].some((f) => {
        const src = read(f).toString("utf8");
        return [...src.matchAll(/import\(\s*["']([^"']+)["']\s*\)/g)].some((m) => posix.join(posix.dirname(f), m[1]) === target);
      });
      if (used) lazy.push({ target, lazyName });
    }
    if (lazy.length > 1) throw new Error(`${file}: more than one lazy module`);
    if (!lazy.length) {
      const r = await build(abs(file), [loader(dir)]);
      return { file: emit(dir, name, ".js", r.outputFiles[0].text), lazy: null };
    }

    // The lazy file takes the modules the entry already holds from the
    // entry, so both share one copy of each.
    const { target, lazyName } = lazy[0];
    const MAIN = "./__ENTRY_BUNDLE__.js";
    const LAZY_AT = "./__LAZY_BUNDLE__.js";
    const ids = new Map([...own].sort().map((f, i) => [f, i]));
    const shared = new Map();
    const lazyBuild = await build(abs(target), [
      {
        name: "shared",
        setup(b) {
          b.onResolve({ filter: /^\./, namespace: "file" }, async (a) => {
            const dep = rel(path.resolve(a.resolveDir, a.path));
            if (!own.has(dep)) return null;
            if (!shared.has(dep)) shared.set(dep, { id: ids.get(dep), names: exportsOf(dep) });
            return { path: dep, namespace: "shared" };
          });
          b.onResolve({ filter: /__ENTRY_BUNDLE__/ }, () => ({ path: MAIN, external: true }));
          b.onLoad({ filter: /.*/, namespace: "shared" }, async (a) => {
            const s = shared.get(a.path);
            const names = await s.names;
            const list = names.map((n) => `__s${s.id}_${n} as ${n}`).join(", ");
            return { contents: `export { ${list} } from "${MAIN}";`, loader: "js" };
          });
        },
      },
      loader(dir),
    ]);

    let wrapper = `export * from ${JSON.stringify(abs(file))};\n`;
    if ((await exportsOf(file)).includes("default")) wrapper += `export { default } from ${JSON.stringify(abs(file))};\n`;
    for (const [dep, s] of [...shared].sort((a, b) => a[1].id - b[1].id)) {
      const names = await s.names;
      wrapper += `export { ${names.map((n) => `${n} as __s${s.id}_${n}`).join(", ")} } from ${JSON.stringify(abs(dep))};\n`;
    }
    const mainBuild = await build("entry", [
      {
        name: "entry",
        setup(b) {
          b.onResolve({ filter: /^entry$/ }, (a) => (a.kind === "entry-point" ? { path: "entry", namespace: "entry" } : null));
          b.onLoad({ filter: /.*/, namespace: "entry" }, () => ({ contents: wrapper, loader: "js", resolveDir: root }));
          b.onResolve({ filter: /^\./, namespace: "file" }, (a) => {
            if (a.kind !== "dynamic-import" || rel(path.resolve(a.resolveDir, a.path)) !== target) return null;
            return { path: LAZY_AT, external: true };
          });
        },
      },
      loader(dir),
    ]);
    const mainText = mainBuild.outputFiles[0].text;
    const lazyText = lazyBuild.outputFiles[0].text;
    if (!mainText.includes(LAZY_AT)) throw new Error(`${file}: the lazy module was not split out`);
    const h = hash(`${mainText}\0${lazyText}`);
    const mainName = `${dir}/${name}-${h}.js`;
    const lazyFile = `${dir}/${lazyName}-${h}.js`;
    files.set(mainName, Buffer.from(mainText.split(LAZY_AT).join(relTo(dir, lazyFile))));
    files.set(lazyFile, Buffer.from(lazyText.split(MAIN).join(relTo(dir, mainName))));
    return { file: mainName, lazy: lazyFile };
  };

  const boot = emit(`${GAMES[0]}/${BUNDLES}`, "dir-boot", ".js", read("dir-boot.js"));

  const pages = [];
  for (const { page, name } of PAGES) {
    const dir = posix.dirname(page);
    let html = read(page).toString("utf8");
    const tag = html.match(/<script\b[^>]*\bsrc="\/dir-boot\.js(?:\?[^"]*)?"[^>]*>/);
    if (!tag) throw new Error(`${page}: no dir-boot.js script`);
    const attr = (a) => {
      const m = tag[0].match(new RegExp(`\\s${a}="([^"]*)"`));
      return m ? m[1].trim().split(/\s+/).filter(Boolean) : null;
    };
    const resolve = (ref) => (ref.startsWith("/") ? clean(ref).slice(1) : posix.join(dir, clean(ref)));
    const mains = attr("data-main") || [];
    if (mains.length !== 1) throw new Error(`${page}: expected one data-main`);
    const source = resolve(mains[0]);
    const built = await entry(source, name);
    entries.push({ page, source, ...built });

    let next = tag[0].replace(/\bsrc="[^"]*"/, `src="${sitePath(boot)}"`);
    const set = (a, values) => {
      next = next.replace(new RegExp(`(\\s${a}=)"[^"]*"`), `$1"${values.join(" ")}"`);
    };
    for (const a of ["data-css", "data-font-preload"]) {
      const list = attr(a);
      if (!list) continue;
      const done = [];
      for (const ref of list) done.push(relTo(dir, await asset(resolve(ref), page)));
      set(a, done);
    }
    set("data-main", [relTo(dir, built.file)]);
    next = next.replace(/\s*data-preload="[^"]*"/, "");
    html = html.replace(tag[0], () => next);

    const icon = html.match(/<link\b[^>]*\brel="icon"[^>]*>/);
    if (icon) {
      const href = icon[0].match(/\bhref="([^"]*)"/)[1];
      const hashed = await asset(resolve(href), page);
      html = html.replace(icon[0], () => icon[0].replace(/\bhref="[^"]*"/, `href="${sitePath(hashed)}"`));
    }
    pages.push({ page, html });
  }

  if (fs.existsSync(out) && fs.readdirSync(out).length) throw new Error(`${out} is not empty`);
  fs.mkdirSync(out, { recursive: true });
  for (const g of GAMES) fs.cpSync(abs(g), path.join(out, g), { recursive: true });
  for (const [file, data] of files) {
    fs.mkdirSync(path.dirname(path.join(out, file)), { recursive: true });
    fs.writeFileSync(path.join(out, file), data);
  }
  for (const { page, html } of pages) fs.writeFileSync(path.join(out, page), html);

  return { out, prefix, boot, entries, workers, files: [...files.keys()].sort() };
}

module.exports = { bundleGames, GAMES, PAGES, BUNDLES, IMMUTABLE, NO_STORE, DEFAULT_PREFIX };

if (require.main === module) {
  const args = process.argv.slice(2);
  const opt = (k, d) => (args.includes(k) ? args[args.indexOf(k) + 1] : d);
  const out = opt("--out");
  if (!out) {
    console.error("usage: node scripts/game-bundle/bundle.js --out <dir> [--prefix <prefix>] [--root <repo>]");
    process.exit(2);
  }
  const root = opt("--root", path.resolve(__dirname, "../.."));
  if (path.resolve(out) === path.resolve(root)) {
    console.error("--out must not be the source tree");
    process.exit(2);
  }
  bundleGames({ root, out, prefix: opt("--prefix", DEFAULT_PREFIX) }).then(
    (r) => {
      for (const e of r.entries) console.log(`${e.page} -> ${e.file}${e.lazy ? ` (lazy ${e.lazy})` : ""}`);
      for (const w of r.workers) console.log(`${w.source} -> ${w.file}`);
      console.log(`${r.files.length} hashed files in ${r.out}`);
    },
    (e) => {
      console.error(e);
      process.exit(1);
    }
  );
}
