// Canonicalizes slashless directory aliases (e.g. /<prefix>/app -> /<prefix>/app/)
// before emitting relative stylesheets, modulepreloads, and entry modules.
// Writing the tags into the parser stream while the document is loading keeps
// <link rel="stylesheet"> parser-inserted and render-blocking across Chrome,
// Firefox, and Safari/WebKit without relying on blocking="render" or relaxing
// CSP, while keeping slashless URLs free of speculative 404s and unstyled paints.
(function () {
  "use strict";

  var p = location.pathname;
  var last = p.slice(p.lastIndexOf("/") + 1);
  if (last && !/\.[^/]+$/.test(last)) {
    if (document.documentElement) document.documentElement.style.display = "none";
    location.replace(p + "/" + location.search + location.hash);
    return;
  }

  var script = document.currentScript;
  if (!script) return;

  var list = function (attr) {
    var raw = (script.getAttribute(attr) || "").trim();
    return raw ? raw.split(/\s+/) : [];
  };

  var sheets = list("data-css");
  var fonts = list("data-font-preload");
  var preloads = list("data-preload");
  var mains = list("data-main");

  // data-boot-fail: the selector of the page's static loading text. If the
  // entry module fails, or that text is still up long after, it says so and
  // offers a reload. The page marks itself booted (data-booted on <html>).
  var failAt = script.getAttribute("data-boot-fail");
  if (failAt && typeof window !== "undefined" && window.addEventListener) {
    var failed = false;
    var fail = function () {
      var el = document.querySelector(failAt);
      if (failed || !el || document.documentElement.hasAttribute("data-booted")) return;
      failed = true;
      var again = document.createElement("button");
      again.type = "button";
      again.className = "boot-retry";
      again.textContent = "Reload";
      again.addEventListener("click", function () {
        location.reload();
      });
      el.textContent = "Couldn't load the game. ";
      el.appendChild(again);
      if (el.parentNode && el.parentNode.setAttribute) el.parentNode.setAttribute("role", "alert");
    };
    window.addEventListener(
      "error",
      function (e) {
        var t = e.target;
        if (t && t.tagName === "SCRIPT" && t.type === "module") fail();
        else if (e.error && !/ResizeObserver/.test(e.message || "")) setTimeout(fail, 0);
      },
      true
    );
    setTimeout(fail, 30000);
  }

  if (document.readyState === "loading" && typeof document.write === "function") {
    var esc = function (s) {
      return s
        .replace(/&/g, "&amp;")
        .replace(/"/g, "&quot;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;");
    };
    var out = "";
    for (var i = 0; i < sheets.length; i++) {
      out += '<link rel="stylesheet" href="' + esc(sheets[i]) + '">';
    }
    for (var f = 0; f < fonts.length; f++) {
      out += '<link rel="preload" as="font" type="font/woff2" href="' + esc(fonts[f]) + '" crossorigin>';
    }
    for (var j = 0; j < preloads.length; j++) {
      out += '<link rel="modulepreload" href="' + esc(preloads[j]) + '">';
    }
    for (var k = 0; k < mains.length; k++) {
      out += '<script type="module" src="' + esc(mains[k]) + '"><\/script>';
    }
    if (out) document.write(out);
    return;
  }

  var head = document.head;
  if (!head) return;

  var pendingCss = sheets.length;
  var mounted = false;

  function mountMain() {
    if (mounted || pendingCss > 0) return;
    mounted = true;
    for (var m = 0; m < mains.length; m++) {
      var mod = document.createElement("script");
      mod.type = "module";
      mod.src = mains[m];
      head.appendChild(mod);
    }
  }

  for (var s = 0; s < sheets.length; s++) {
    var css = document.createElement("link");
    css.rel = "stylesheet";
    css.href = sheets[s];
    var done = function () {
      pendingCss -= 1;
      mountMain();
    };
    css.addEventListener("load", done, { once: true });
    css.addEventListener("error", done, { once: true });
    head.appendChild(css);
  }

  for (var fp = 0; fp < fonts.length; fp++) {
    var fontPre = document.createElement("link");
    fontPre.rel = "preload";
    fontPre.as = "font";
    fontPre.type = "font/woff2";
    fontPre.href = fonts[fp];
    fontPre.crossOrigin = "anonymous";
    head.appendChild(fontPre);
  }

  for (var r = 0; r < preloads.length; r++) {
    var pre = document.createElement("link");
    pre.rel = "modulepreload";
    pre.href = preloads[r];
    head.appendChild(pre);
  }

  mountMain();
})();
