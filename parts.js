// Discord's free limit is 20 MiB. Stay a little under it.
export const LIMIT = 20_000_000;

// Groups chunks (in order) into as few files as possible, each under the limit.
export function groupParts(sizes, limit = LIMIT) {
  const parts = [];
  let total = Infinity;
  sizes.forEach((size, i) => {
    if (total + size > limit) { parts.push([]); total = 0; }
    parts.at(-1).push(i);
    total += size;
  });
  return parts;
}
