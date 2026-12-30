// Images whose pixels are read once, through a 2D canvas. Chrome keeps
// the decoded pixels of an <img> in its cache long after; a bitmap's go
// when it is closed.
import { progressed } from "../render/progress.js";

// What an <img> drawn on a canvas gets: alpha premultiplied and colors
// converted to the canvas's space.
export const AS_IMAGE = { premultiplyAlpha: "premultiply", colorSpaceConversion: "default" };

async function bitmap(href) {
  if (typeof createImageBitmap !== "function") return null;
  try {
    const r = await fetch(href);
    if (!r.ok) return null;
    const b = await createImageBitmap(await r.blob(), AS_IMAGE);
    progressed();
    return b;
  } catch { return null; }
}

// Resolves to read(image), with the image at `href` decoded for just
// that long. Where bitmaps cannot be had, `fallback()` loads it the old
// way and reports any failure.
export async function readOnce(href, read, fallback) {
  const b = await bitmap(href);
  if (!b) return read(await fallback());
  try { return read(b); } finally { b.close(); }
}
