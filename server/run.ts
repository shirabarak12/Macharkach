import type { FastifyRequest } from 'fastify';
import { asUser, type Db, type Tx } from './db';
import { HttpError } from './errors';
import { currentUser } from './sessions';

export type Run = <T>(req: FastifyRequest, fn: (tx: Tx, userId: string) => Promise<T>) => Promise<T>;

/** Runs as the signed-in user, under Row Level Security, in one transaction. */
export const userRunner =
  (pool: Db): Run =>
  async (req, fn) => {
    const user = await currentUser(pool, req);
    if (!user) throw new HttpError(401, 'not_signed_in');
    return asUser(pool, user.id, (tx) => fn(tx, user.id));
  };

export async function first(tx: Tx, sql: string, params: unknown[]) {
  const { rows } = await tx.query(sql, params);
  if (!rows[0]) throw new HttpError(404, 'MK404');
  return rows[0] as Record<string, unknown>;
}
