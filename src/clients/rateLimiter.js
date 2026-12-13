/**
 * Priority-Aware Rate-Limited HTTP Queue + In-Memory TTL Cache + Request Coalescing
 * Keeps interactive UI requests snappy while background enrichment stays politely inside public rate limits.
 */
export class ResilientFetcher {
  constructor(name, { minIntervalMs = 2000, maxRetries = 2, timeoutMs = 15000 } = {}) {
    this.name = name;
    this.minIntervalMs = minIntervalMs;
    this.maxRetries = maxRetries;
    this.timeoutMs = timeoutMs;

    this.cache = new Map();       // key -> { data, fetchedAt, expiresAt }
    this.inFlight = new Map();    // key -> Promise
    this.highQueue = [];
    this.lowQueue = [];
    this.draining = false;
    this.lastRequestAt = 0;

    this.stats = {
      requests: 0,
      cacheHits: 0,
      staleHits: 0,
      retries: 0,
      rateLimited: 0,
      errors: 0
    };
  }

  getStats() {
    return {
      name: this.name,
      cacheEntries: this.cache.size,
      ...this.stats
    };
  }

  async fetchJson(cacheKey, url, {
    ttlMs = 120_000,
    fetchOptions = {},
    forceRefresh = false,
    priority = 'high',
    maxRetries = this.maxRetries
  } = {}) {
    const now = Date.now();
    const existing = this.cache.get(cacheKey);

    if (!forceRefresh && existing && now < existing.expiresAt) {
      this.stats.cacheHits += 1;
      return { data: existing.data, cached: true, stale: false, fetchedAt: existing.fetchedAt };
    }

    if (this.inFlight.has(cacheKey)) {
      return this.inFlight.get(cacheKey);
    }

    const promise = this._enqueue(priority, async () => {
      try {
        const data = await this._fetchWithRetry(url, fetchOptions, maxRetries);
        const fetchedAt = Date.now();
        this.cache.set(cacheKey, {
          data,
          fetchedAt,
          expiresAt: fetchedAt + ttlMs
        });
        return { data, cached: false, stale: false, fetchedAt };
      } catch (err) {
        this.stats.errors += 1;
        // Graceful degradation: serve last live-fetched snapshot if upstream momentarily throttles
        if (existing) {
          this.stats.staleHits += 1;
          return {
            data: existing.data,
            cached: true,
            stale: true,
            fetchedAt: existing.fetchedAt,
            warning: err.message
          };
        }
        throw err;
      } finally {
        this.inFlight.delete(cacheKey);
      }
    });

    this.inFlight.set(cacheKey, promise);
    return promise;
  }

  _enqueue(priority, task) {
    return new Promise((resolve, reject) => {
      const item = { task, resolve, reject };
      if (priority === 'low') this.lowQueue.push(item);
      else this.highQueue.push(item);
      this._drain();
    });
  }

  async _drain() {
    if (this.draining) return;
    this.draining = true;
    try {
      while (this.highQueue.length > 0 || this.lowQueue.length > 0) {
        const next = this.highQueue.length > 0 ? this.highQueue.shift() : this.lowQueue.shift();
        const wait = Math.max(0, this.minIntervalMs - (Date.now() - this.lastRequestAt));
        if (wait > 0) {
          await sleep(wait);
        }
        this.lastRequestAt = Date.now();
        try {
          const val = await next.task();
          next.resolve(val);
        } catch (err) {
          next.reject(err);
        }
      }
    } finally {
      this.draining = false;
    }
  }

  async _fetchWithRetry(url, fetchOptions, maxRetries) {
    let attempt = 0;
    let lastError = null;

    while (attempt <= maxRetries) {
      this.stats.requests += 1;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), this.timeoutMs);

      try {
        const res = await fetch(url, {
          ...fetchOptions,
          signal: controller.signal
        });
        clearTimeout(timer);

        if (res.status === 429) {
          this.stats.rateLimited += 1;
          const retryAfterSec = Number(res.headers.get('retry-after')) || (4 * (attempt + 1));
          lastError = new Error(`HTTP 429 rate limited from ${this.name} (${url})`);
          if (attempt < maxRetries) {
            this.stats.retries += 1;
            await sleep(Math.min(retryAfterSec * 1000, 12_000));
            this.lastRequestAt = Date.now();
            attempt += 1;
            continue;
          }
          throw lastError;
        }

        if (!res.ok) {
          const snippet = (await res.text().catch(() => '')).slice(0, 200);
          throw new Error(`HTTP ${res.status} from ${this.name}: ${snippet}`);
        }

        return await res.json();
      } catch (err) {
        clearTimeout(timer);
        lastError = err;
        if (attempt < maxRetries && !String(err.message).includes('HTTP 404')) {
          this.stats.retries += 1;
          await sleep(1500 * (attempt + 1));
          attempt += 1;
          continue;
        }
        throw lastError;
      }
    }
    throw lastError;
  }
}

export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
