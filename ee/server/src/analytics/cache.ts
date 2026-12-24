// Small per-process TTL cache for analytics responses. Entries are keyed by workspace + normalized query,
// expire after `ttlMs` of deps.clock time, and the oldest entry is evicted beyond `max` entries.
// Concurrent misses for the same key share one computation.

export interface TtlCache<T> {
  get(key: string, compute: () => Promise<T>): Promise<T>
  clear(): void
}

export function createTtlCache<T>(opts: { ttlMs: number; max: number; now: () => number }): TtlCache<T> {
  const entries = new Map<string, { at: number; value: Promise<T> }>()
  return {
    get(key, compute) {
      const now = opts.now()
      const hit = entries.get(key)
      if (hit && now - hit.at < opts.ttlMs && now >= hit.at) return hit.value
      if (hit) entries.delete(key)
      const value = compute()
      entries.set(key, { at: now, value })
      // A failed computation is not cached.
      value.catch(() => {
        if (entries.get(key)?.value === value) entries.delete(key)
      })
      while (entries.size > opts.max) entries.delete(entries.keys().next().value!)
      return value
    },
    clear: () => entries.clear(),
  }
}
