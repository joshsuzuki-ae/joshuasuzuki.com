# QB1 art-direction lab: sources and licenses

`qb/lab/` is a prototype for picking a visual direction. It is not linked
from the game and should not ship as it is. Nothing here is a paid asset,
and no art was downloaded: every texture, model and sprite is generated in
code at runtime (the field, the crowd, the sky, the ball, the players and
their numbers). The only third-party files are one library and two fonts,
vendored because the site's Content Security Policy allows same-origin
files only and there is no build step.

| File | Size | What | Source | License |
|---|---|---|---|---|
| `vendor/three.module.min.js` | 748,873 bytes (189,805 gzipped) | three.js r187, the WebGL library directions A and B draw with. Direction C uses it only to pre-render its player sprites. | npm `three@0.187.0`, files `build/three.module.js` (sha256 `104f5614…ee341`) and `build/three.core.js` (sha256 `613e370f…78578`), bundled and minified into one ES module with esbuild 0.28.2: `esbuild node_modules/three/build/three.module.js --bundle --minify --format=esm --target=es2020 --legal-comments=inline`. No source changes. sha256 of the vendored file: `ea0b3176…79a2a`. | MIT, `vendor/THREE-LICENSE.txt` |
| `vendor/fonts/barlow-condensed-latin-{600,700,800}-normal.woff2`, `barlow-condensed-latin-700-italic.woff2` | 91,012 bytes | Barlow Condensed, Latin subset: the display face of direction A's broadcast graphics, and the headings on direction C's paper | npm `@fontsource/barlow-condensed@5.3.1` (`files/`), unmodified | SIL Open Font License 1.1, `vendor/fonts/BARLOW-OFL.txt` |
| `vendor/fonts/ibm-plex-mono-latin-{500,600}-normal.woff2` | 30,492 bytes | IBM Plex Mono, Latin subset: direction C's tape data and call sheets | npm `@fontsource/ibm-plex-mono@5.3.2` (`files/`), unmodified | SIL Open Font License 1.1, `vendor/fonts/IBM-PLEX-OFL.txt` |

Direction B uses the device's own system font and adds no font files.

Team colors come from the game's own palette table (`qb/js/render/teams.js`):
colors and city names only, no logos, wordmarks or nicknames.

Real football broadcasts and console football games were looked at for
reference only (camera height, score-bug placement, how a night game is
lit). No frame, model, texture, font or sound from any of them is used.
