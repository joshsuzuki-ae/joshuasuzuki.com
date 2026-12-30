// Wording helpers the pieces around play share.
export const clean = (t) => String(t == null ? "" : t).replace(/\s+/g, " ").trim();
export const bare = (t) => (/[^.…]\.$/.test(t) ? t.slice(0, -1) : t);
export const cap = (t) => (t ? t[0].toUpperCase() + t.slice(1) : t);
