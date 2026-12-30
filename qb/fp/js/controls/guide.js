// The first-time guide.
export function createGuide(ctx) {
  return {
    status: "new",
    step: null,
    // True while the guide stands in for the old one-line hints.
    owns: false,
    available: false,
    tick(dt) {},
    note(kind, detail) {},
    replay: () => false,
    skip() {},
  };
}
