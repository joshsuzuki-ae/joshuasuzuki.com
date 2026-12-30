// Marks the stage `data-lean` while the lighter weight is on, so the
// stylesheets can leave out small effects there.

export function markLean(stage, weight) {
  if (!stage || !weight) return;
  const mark = () => stage.toggleAttribute("data-lean", !!weight.lean);
  mark();
  if (weight.on) weight.on(mark);
}
