import { ZodError } from 'zod';

export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
  ) {
    super(code);
  }
}

// PostgreSQL / application error codes that the client is allowed to see (architecture §8).
const STATUS: Record<string, number> = {
  MK400: 400,
  MK404: 404,
  MK409: 409,
  MK422: 422,
  MK425: 422,
  MK426: 422,
  '42501': 403,
  P0002: 404,
  '40P01': 409, // two people changed the same shared task at once
  '23505': 409,
  '23514': 400,
  '23502': 400,
  '22001': 400,
  '22003': 400,
  '22007': 400,
  '22008': 400,
  '22023': 400,
  '22P02': 400,
};

// The database is starting, restarting or cannot be reached.
const NOT_READY = new Set(['ECONNREFUSED', 'ECONNRESET', 'ENOTFOUND', 'EAI_AGAIN', '57P01', '57P02', '57P03']);

/** Only a status and a code leave the server, never database text. */
export function toHttp(err: unknown): { status: number; code: string } {
  if (err instanceof HttpError) return { status: err.status, code: err.code };
  if (err instanceof ZodError) return { status: 400, code: 'invalid_input' };
  const { code, statusCode } = err as { code?: unknown; statusCode?: unknown };
  if (typeof code === 'string' && STATUS[code]) return { status: STATUS[code], code };
  if ((typeof code === 'string' && NOT_READY.has(code)) || (err instanceof Error && /^Connection terminated|^timeout exceeded when trying to connect/.test(err.message)))
    return { status: 503, code: 'not_ready' };
  if (typeof statusCode === 'number' && statusCode >= 400 && statusCode < 500) return { status: statusCode, code: 'bad_request' };
  return { status: 500, code: 'server_error' };
}
