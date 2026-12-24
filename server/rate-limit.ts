/** Counts failures per key inside a time window. In memory: one server, one computer. */
export class FailureLimiter {
  private readonly hits = new Map<string, { count: number; resetAt: number }>();
  constructor(
    private readonly max: number,
    private readonly windowMs: number,
  ) {}

  blocked(key: string, now = Date.now()): boolean {
    const h = this.hits.get(key);
    return Boolean(h && h.resetAt > now && h.count >= this.max);
  }
  fail(key: string, now = Date.now()): void {
    if (this.hits.size > 1000) for (const [k, v] of this.hits) if (v.resetAt <= now) this.hits.delete(k);
    const h = this.hits.get(key);
    if (h && h.resetAt > now) h.count += 1;
    else this.hits.set(key, { count: 1, resetAt: now + this.windowMs });
  }
  clear(key: string): void {
    this.hits.delete(key);
  }
}
