// Canonicalizes slashless directory aliases (e.g. /<prefix>/app -> /<prefix>/app/)
// before mounting relative stylesheets, modulepreloads, and the entry module,
// so S3/CloudFront directory aliases work without 404s or relaxing CSP.
(function () {
  "use strict";

  var p = location.pathname;
  var last = p.slice(p.lastIndexOf("/") + 1);
  if (last && !/\.[^/]+$/.test(last)) {
    location.replace(p + "/" + location.search + location.hash);
    return;
  }

  var script = document.currentScript;
  if (!script) return;

  var head = document.head;
  var list = function (attr) {
    var raw = (script.getAttribute(attr) || "").trim();
    return raw ? raw.split(/\s+/) : [];
  };

  var sheets = list("data-css");
  var preloads = list("data-preload");
  var main = (script.getAttribute("data-main") || "").trim();

  var pendingCss = sheets.length;
  var domDone = document.readyState !== "loading";
  var mounted = false;

  function mountMain() {
    if (mounted || !main || pendingCss > 0 || !domDone) return;
    mounted = true;
    var mod = document.createElement("script");
    mod.type = "module";
    mod.src = main;
    head.appendChild(mod);
  }

  for (var i = 0; i < sheets.length; i++) {
    var css = document.createElement("link");
    css.rel = "stylesheet";
    css.href = sheets[i];
    var done = function () {
      pendingCss -= 1;
      mountMain();
    };
    css.addEventListener("load", done, { once: true });
    css.addEventListener("error", done, { once: true });
    head.appendChild(css);
  }

  for (var j = 0; j < preloads.length; j++) {
    var pre = document.createElement("link");
    pre.rel = "modulepreload";
    pre.href = preloads[j];
    head.appendChild(pre);
  }

  if (!domDone) {
    document.addEventListener(
      "DOMContentLoaded",
      function () {
        domDone = true;
        mountMain();
      },
      { once: true }
    );
  } else {
    mountMain();
  }
})();
