import { createHash } from 'node:crypto';
import type { Db } from './db';

/** Counts attempts per key inside a time window. In the database, because online there can be several servers at once. */
export class AttemptLimiter {
  constructor(
    private readonly pool: Db,
    private readonly name: string,
    private readonly max: number,
    private readonly windowSeconds: number,
  ) {}

  private key(id: string): string {
    return `${this.name}:${createHash('sha256').update(id).digest('hex')}`;
  }
  /** Counted before the work starts, so many requests at the same moment cannot slip through. */
  async allow(id: string): Promise<boolean> {
    const { rows } = await this.pool.query<{ ok: boolean }>('select private.attempt($1, $2, $3) as ok', [this.key(id), this.max, this.windowSeconds]);
    return rows[0]?.ok === true;
  }
  async clear(id: string): Promise<void> {
    await this.pool.query('delete from private.attempts where key = $1', [this.key(id)]);
  }
}
