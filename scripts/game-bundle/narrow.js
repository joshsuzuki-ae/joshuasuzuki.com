// Keeps a built script within Latin-1, so that browsers hold its text at
// one byte a character. esbuild's `charset: "ascii"` escapes strings and
// names but leaves regular expressions as written; this escapes those.
"use strict";

const WIDE = /[\u0100-\uffff]/;
const unit = (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`;

// The same pattern with every character past Latin-1 escaped.
function escapePattern(body) {
  let out = "";
  for (let i = 0; i < body.length; i++) {
    let c = body[i];
    if (c === "\\") {
      const d = body[++i];
      // A backslash before such a character only means the character.
      if (!WIDE.test(d)) { out += c + d; continue; }
      c = d;
    }
    out += WIDE.test(c) ? unit(c) : c;
  }
  return out;
}

// Where a pattern that opens at `from` closes, or -1.
function closeOf(text, from) {
  let inClass = false;
  for (let i = from + 1; i < text.length; i++) {
    const c = text[i];
    if (c === "\n") return -1;
    if (c === "\\") i++;
    else if (c === "[") inClass = true;
    else if (c === "]") inClass = false;
    else if (c === "/" && !inClass) return i;
  }
  return -1;
}

// The likeliest regular expression around the character at `at`: the
// nearest slash before it that can open one and whose pattern holds it.
function around(text, at) {
  for (let from = text.lastIndexOf("/", at); from >= 0 && at - from < 4000; from = from ? text.lastIndexOf("/", from - 1) : -1) {
    if (text[from - 1] === "\\") continue;
    const to = closeOf(text, from);
    if (to < at) continue;
    const flags = /^[a-z]*/.exec(text.slice(to + 1, to + 10))[0];
    try { new RegExp(text.slice(from + 1, to), flags); } catch { continue; }
    return { from, to, end: to + 1 + flags.length, flags };
  }
  return null;
}

const splice = (text, spans, put) => {
  let out = "", at = 0;
  spans.forEach((s, i) => { out += text.slice(at, s.from) + put(s, i); at = s.end; });
  return out + text.slice(at);
};

// Whether every span is one whole regular expression in code. esbuild
// keeps a pattern's text as it is and rewrites a string's only in code,
// so the two probes print alike exactly when each span is a pattern.
async function proven(esbuild, text, spans) {
  const print = async (put) => (await esbuild.transform(splice(text, spans, put), { charset: "ascii", legalComments: "inline", logLevel: "silent" })).code;
  try {
    const [a, b] = await Promise.all([print((s, i) => `/__narrow${i}x\u2192/`), print((s, i) => `"\\x41__narrow${i}x"`)]);
    let seen = 0;
    const same = a.replace(/\/__narrow(\d+)x\u2192\//g, (_, i) => (seen++, `"A__narrow${i}x"`));
    return seen === spans.length && same === b;
  } catch {
    return false;
  }
}

// `text` with the wide characters of its regular expressions escaped.
// Whatever cannot be shown to be one stays as it is.
async function narrow(esbuild, text) {
  if (!WIDE.test(text)) return text;
  const spans = [];
  const re = /[\u0100-\uffff]/g;
  for (let m; (m = re.exec(text)); ) {
    const s = around(text, m.index);
    if (!s || (spans.length && s.from < spans[spans.length - 1].end)) continue;
    spans.push(s);
    re.lastIndex = s.end;
  }
  if (!spans.length || text.includes("__narrow")) return text;
  let good = spans;
  if (!(await proven(esbuild, text, spans))) {
    good = [];
    for (const s of spans.slice(0, 8)) if (await proven(esbuild, text, [s])) good.push(s);
  }
  return splice(text, good, (s) => `/${escapePattern(text.slice(s.from + 1, s.to))}/${s.flags}`);
}

module.exports = { narrow };
