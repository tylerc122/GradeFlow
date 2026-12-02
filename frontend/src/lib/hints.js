/**
 * Layout hints: tiny numbers remembered between visits so skeletons come out the same size as
 * what replaces them (how many saved classes you had last time). No grade data, just counts.
 * Cleared with everything else on logout (storage.js lists the key).
 */
const KEY = "gf-layout";

function read() {
  try {
    return JSON.parse(localStorage.getItem(KEY) || "{}") || {};
  } catch {
    return {};
  }
}

export function hint(name, fallback) {
  const v = read()[name];
  return Number.isFinite(v) ? v : fallback;
}

export function remember(name, value) {
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...read(), [name]: value }));
  } catch {
    /* private mode */
  }
}
