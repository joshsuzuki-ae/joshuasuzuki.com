// The seconds after the whistle as First Person's replay shows them.
// The page (qb/fp/js/motion/aftermath.js) reaches this as `core.aftermath`
// and tells it, through `tell(news)`, where its replay stands.
export function createAftermath(core) {
  return {
    // Before each frame the page draws. `core` is the one this belongs to.
    tell(news) {},
    // Every frame core.update() is given, held ones too. Returns the frame
    // to animate, which may be a changed copy of `f`.
    frame(f) { return f; },
  };
}
