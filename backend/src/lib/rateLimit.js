// In-memory fixed-window limiter for this single-process deployment. A multi-instance
// deployment needs a shared store (e.g. Redis or a database table) instead.
export function createLimiter({ limit, windowMs }) {
  const hits = new Map();
  const sweep = setInterval(() => {
    const now = Date.now();
    for (const [key, entry] of hits) if (entry.resetAt <= now) hits.delete(key);
  }, windowMs);
  sweep.unref();

  const current = (key) => {
    const entry = hits.get(key);
    if (!entry || entry.resetAt <= Date.now()) return null;
    return entry;
  };
  return {
    /** Seconds until the key may try again, or 0 if it is not blocked. */
    blockedFor(key) {
      const entry = current(key);
      return entry && entry.count >= limit ? Math.ceil((entry.resetAt - Date.now()) / 1000) : 0;
    },
    hit(key) {
      const entry = current(key) || { count: 0, resetAt: Date.now() + windowMs };
      entry.count += 1;
      hits.set(key, entry);
    },
    reset(key) {
      hits.delete(key);
    },
  };
}
