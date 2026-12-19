import crypto from 'crypto';
import type { CacheStats } from '../src/shared/types.ts';

interface CacheEntry<T> {
  key: string;
  value: T;
  createdAt: number;
  lastAccessAt: number;
}

/**
 * Computes a deterministic content-addressed SHA-256 key from image bytes, seed,
 * and structured pipeline settings.
 */
export function computeContentCacheKey(parts: {
  imageBuffers: Buffer[];
  seed: number;
  settings: Record<string, unknown>;
}): string {
  const hash = crypto.createHash('sha256');
  for (const buf of parts.imageBuffers) {
    hash.update(crypto.createHash('sha256').update(buf).digest());
    hash.update('|');
  }
  hash.update(String(parts.seed));
  hash.update('|');
  hash.update(stableStringify(parts.settings));
  return hash.digest('hex').slice(0, 24);
}

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map(stableStringify).join(',')}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(obj[k])}`).join(',')}}`;
}

export class ContentCacheStore {
  private readonly store = new Map<string, CacheEntry<unknown>>();
  private hits = 0;
  private misses = 0;

  constructor(private readonly maxEntries = 128) {}

  get<T>(key: string): T | null {
    const entry = this.store.get(key);
    if (!entry) {
      this.misses += 1;
      return null;
    }
    this.hits += 1;
    entry.lastAccessAt = Date.now();
    return entry.value as T;
  }

  set<T>(key: string, value: T): void {
    if (this.store.size >= this.maxEntries && !this.store.has(key)) {
      let oldestKey: string | null = null;
      let oldestTime = Infinity;
      for (const [k, v] of this.store.entries()) {
        if (v.lastAccessAt < oldestTime) {
          oldestTime = v.lastAccessAt;
          oldestKey = k;
        }
      }
      if (oldestKey) this.store.delete(oldestKey);
    }
    const now = Date.now();
    this.store.set(key, {
      key,
      value,
      createdAt: now,
      lastAccessAt: now,
    });
  }

  stats(): CacheStats {
    const total = this.hits + this.misses;
    return {
      entries: this.store.size,
      hits: this.hits,
      misses: this.misses,
      hitRate: total > 0 ? Math.round((this.hits / total) * 1000) / 1000 : 0,
    };
  }
}
