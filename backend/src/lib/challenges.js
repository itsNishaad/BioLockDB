// Single-use WebAuthn challenges held in process memory (single-instance deployment).
// take() removes the challenge before verification, so a replayed or parallel response
// can never be verified twice against the same challenge.
const store = new Map();

const sweep = setInterval(() => {
  const now = Date.now();
  for (const [key, entry] of store) if (entry.expiresAt <= now) store.delete(key);
}, 60_000);
sweep.unref();

export const challenges = {
  put(key, challenge, ttlSeconds) {
    store.set(key, { challenge, expiresAt: Date.now() + ttlSeconds * 1000 });
  },
  take(key) {
    return this.claim(key).challenge ?? null;
  },
  /**
   * Like take(), but says why no challenge is available: "expired" (issued, timed out) or
   * "missing" (never issued, already used, or swept after expiry).
   */
  claim(key) {
    const entry = store.get(key);
    store.delete(key);
    if (!entry) return { reason: "missing" };
    if (entry.expiresAt <= Date.now()) return { reason: "expired" };
    return { challenge: entry.challenge };
  },
};
