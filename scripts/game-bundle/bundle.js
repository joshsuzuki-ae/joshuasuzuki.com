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
const { narrow } = require("./narrow.js");

const GAMES = ["qb", "playbook"];
const PAGES = [
  { page: "qb/index.html", name: "qb1" },
  { page: "qb/fp/index.html", name: "first-person" },
  { page: "playbook/index.html", name: "playbook" },
];
// Modules that ship as a file of their own, fetched by import(). The first
// one a page reaches is its entry's `lazy`; all are in `chunks`.
const LAZY = {
  "qb/js/gameday/index.js": "gameday",
  "qb/gfx/render/world.js": "gfx",
  "qb/gfx/qb1/index.js": "gfx-qb1",
};
// Addresses in developer-only loaders that no host calls:
// qb/gfx/perf/load.js names the models itself, and contact ships through
// qb/gfx/anim/bundled.js. In the bundle they throw.
const UNPLACED = {
  "qb/gfx/anim/body.js": /new URL\(\s*(n)\s*,\s*import\.meta\.url\s*\)/g,
  "qb/gfx/anim/contact.js": /new URL\(\s*("\.\.\/render\/assets\/characters\/animations\.glb")\s*,\s*import\.meta\.url\s*\)/g,
};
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
// A script with one character past Latin-1 is held in memory at two
// bytes a character, so these games' scripts escape such characters.
const ESCAPED = new Set(["qb"]);
const charsetOf = (dir) => (ESCAPED.has(dir.split("/")[0]) ? "ascii" : "utf8");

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
  const base = root;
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

  // Where anim/body.js loads the players' models itself, the ones
  // perf/load.js names are never fetched and need not ship.
  const ownModels = () => {
    const f = abs("qb/gfx/anim/body.js");
    return fs.existsSync(f) && /export\s+(?:async\s+)?(?:function\s+|const\s+|let\s+|\{[^}]*\b)loadPlayerModels\b/.test(fs.readFileSync(f, "utf8"));
  };

  // Points each import.meta.url address at the hashed copy of its target.
  const rewrite = async (file, dir) => {
    let src = read(file).toString("utf8");
    if (UNPLACED[file]) src = src.replace(UNPLACED[file], '((name) => { throw new Error(`unplaced asset ${name}`); })($1)');
    if (file === "qb/gfx/perf/load.js" && ownModels()) src = src.replace(URL_RE, '({ href: "" })');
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

  const options = (entry, plugins, charset) => ({
    absWorkingDir: root,
    entryPoints: [entry],
    bundle: true,
    write: false,
    format: "esm",
    platform: "browser",
    target: "es2022",
    minifyWhitespace: true,
    minifySyntax: true,
    charset,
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

  const build = async (entry, plugins, dir = "") => {
    const charset = charsetOf(dir);
    const r = await esbuild.build(options(entry, plugins, charset));
    if (r.outputFiles.length !== 1) throw new Error(`${entry}: expected one file`);
    if (charset === "ascii") r.text = await narrow(esbuild, r.outputFiles[0].text);
    return r;
  };
  const textOf = (r) => r.text ?? r.outputFiles[0].text;

  const worker = (file) =>
    once(file, async () => {
      const dir = bundlesOf(file);
      const r = await build(abs(file), [loader(dir)], dir);
      const name = emit(dir, posix.basename(file, posix.extname(file)), ".js", textOf(r));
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

  // Finds every lazy module reachable from an entry. One is reached over
  // any number of others; modules it shares with those that lead to it
  // are taken from them, so each exists once.
  const LAZY_DYN = /import\(\s*["'](\.[^"']+)["']\s*\)/g;
  const importsOf = (from) => {
    const hits = new Set();
    for (const f of from) {
      for (const m of read(f).toString("utf8").matchAll(LAZY_DYN)) {
        const target = posix.join(posix.dirname(f), m[1]);
        if (LAZY[target] && fs.existsSync(abs(target))) hits.add(target);
      }
    }
    return hits;
  };
  const staticOf = (file) => once(`graph:${file}`, () => graph(file));

  const entry = async (file, name) => {
    const dir = bundlesOf(file);
    const own = await graph(file);
    const targets = Object.keys(LAZY);
    const direct = importsOf(own);
    const firsts = targets.filter((t) => direct.has(t) && !own.has(t));
    if (!firsts.length) {
      const r = await build(abs(file), [loader(dir)], dir);
      return { file: emit(dir, name, ".js", textOf(r)), lazy: null, chunks: {} };
    }

    const MAIN = "./__ENTRY_BUNDLE__.js";
    const at = (i) => (i ? `./__LAZY_BUNDLE_${i}__.js` : "./__LAZY_BUNDLE__.js");
    const tag = (i) => (i < 0 ? "__s" : `__l${i}s`);
    const root = { file, out: MAIN, tag: tag(-1), own, ids: new Map([...own].sort().map((f, i) => [f, i])), shared: new Map(), uses: new Set(firsts) };
    const chunks = [];

    // Discover in order: the entry's own first, then theirs.
    const queue = firsts.map((t) => ({ t, up: [root] }));
    while (queue.length) {
      const { t, up } = queue.shift();
      const known = chunks.find((c) => c.file === t);
      if (known) {
        // Reached two ways: share only what both ways hold.
        known.up = known.up.filter((u) => up.includes(u));
        continue;
      }
      const all = await staticOf(t);
      const c = { file: t, up, all, uses: new Set() };
      chunks.push(c);
      for (const next of targets) if (next !== t && importsOf(all).has(next) && !all.has(next)) { c.uses.add(next); queue.push({ t: next, up: [...up, c] }); }
    }
    chunks.forEach((c, i) => {
      c.out = at(i);
      c.tag = tag(i);
      c.owner = (dep) => c.up.find((u) => u.own.has(dep)) || null;
      c.own = new Set([...c.all].filter((f) => !c.owner(f)));
      c.ids = new Map([...c.own].sort().map((f, k) => [f, k]));
      c.shared = new Map();
    });
    const linkTo = (c, a) => {
      if (a.kind !== "dynamic-import") return null;
      const dep = rel(path.resolve(a.resolveDir, a.path));
      if (!c.uses.has(dep)) return null;
      return { path: chunks.find((o) => o.file === dep).out, external: true };
    };

    const wrap = async (c, plugins) => {
      if (c !== root && !c.shared.size) return textOf(await build(abs(c.file), plugins, dir));
      let wrapper = `export * from ${JSON.stringify(abs(c.file))};\n`;
      if ((await exportsOf(c.file)).includes("default")) wrapper += `export { default } from ${JSON.stringify(abs(c.file))};\n`;
      for (const [dep, s] of [...c.shared].sort((a, b) => a[1].id - b[1].id)) {
        const names = await s.names;
        wrapper += `export { ${names.map((n) => `${n} as ${c.tag}${s.id}_${n}`).join(", ")} } from ${JSON.stringify(abs(dep))};\n`;
      }
      const r = await build("entry", [
        {
          name: "entry",
          setup(b) {
            b.onResolve({ filter: /^entry$/ }, (a) => (a.kind === "entry-point" ? { path: "entry", namespace: "entry" } : null));
            b.onLoad({ filter: /.*/, namespace: "entry" }, () => ({ contents: wrapper, loader: "js", resolveDir: base }));
          },
        },
        ...plugins,
      ], dir);
      return textOf(r);
    };

    // Deepest first, so a chunk knows what those below it borrow.
    for (const c of [...chunks].reverse()) {
      c.text = await wrap(c, [
        {
          name: "shared",
          setup(b) {
            b.onResolve({ filter: /^\./, namespace: "file" }, async (a) => {
              const link = linkTo(c, a);
              if (link) return link;
              const dep = rel(path.resolve(a.resolveDir, a.path));
              const u = c.owner(dep);
              if (!u) return null;
              if (!u.shared.has(dep)) u.shared.set(dep, { id: u.ids.get(dep), names: exportsOf(dep) });
              return { path: dep, namespace: "shared" };
            });
            b.onResolve({ filter: /__(ENTRY|LAZY)_BUNDLE/ }, (a) => ({ path: a.path, external: true }));
            b.onLoad({ filter: /.*/, namespace: "shared" }, async (a) => {
              const u = c.owner(a.path);
              const s = u.shared.get(a.path);
              const names = await s.names;
              const list = names.map((n) => `${u.tag}${s.id}_${n} as ${n}`).join(", ");
              return { contents: `export { ${list} } from "${u.out}";`, loader: "js" };
            });
          },
        },
        loader(dir),
      ]);
    }
    root.text = await wrap(root, [
      { name: "links", setup(b) { b.onResolve({ filter: /^\./, namespace: "file" }, (a) => linkTo(root, a)); } },
      loader(dir),
    ]);
    for (const c of chunks.slice(0, firsts.length)) {
      if (!root.text.includes(c.out)) throw new Error(`${file}: the lazy module was not split out`);
    }
    const h = hash([root, ...chunks].map((c) => c.text).join("\0"));
    root.name = `${dir}/${name}-${h}.js`;
    for (const c of chunks) c.name = `${dir}/${LAZY[c.file]}-${h}.js`;
    const all = [root, ...chunks];
    for (const c of all) {
      let text = c.text;
      for (const o of all) text = text.split(o.out).join(relTo(dir, o.name));
      files.set(c.name, Buffer.from(text));
    }
    return { file: root.name, lazy: chunks[0].name, chunks: Object.fromEntries(chunks.map((c) => [c.file, c.name])) };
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
      for (const e of r.entries) console.log(`${e.page} -> ${e.file}${e.lazy ? ` (lazy ${Object.values(e.chunks).join(", ")})` : ""}`);
      for (const w of r.workers) console.log(`${w.source} -> ${w.file}`);
      console.log(`${r.files.length} hashed files in ${r.out}`);
    },
    (e) => {
      console.error(e);
      process.exit(1);
    }
  );
}
