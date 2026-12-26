import { connectionLost } from './connection';

/** Error from the local server. `code` is a stable identifier; the screens choose the Hebrew text. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
  ) {
    super(code);
  }
}

export const SIGNED_OUT_EVENT = 'macharkach:signed-out';

/** All data goes through the local server at the same address. The session is an HttpOnly cookie. */
export async function api<T>(method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method,
      credentials: 'same-origin',
      ...(signal && { signal }),
      ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
    });
  } catch {
    if (signal?.aborted) throw new ApiError(0, 'cancelled');
    connectionLost();
    throw new ApiError(0, 'server_unreachable');
  }
  // The server is up, but its database is not ready yet.
  if (res.status === 503) {
    connectionLost();
    throw new ApiError(503, 'server_unreachable');
  }
  const data: unknown = await res.json().catch(() => null);
  if (res.ok) return data as T;
  const code = typeof data === 'object' && data !== null && 'code' in data ? String(data.code) : 'server_error';
  // The session ended on the server (expired, blocked or password reset): go back to sign-in.
  if (res.status === 401 && code === 'not_signed_in') window.dispatchEvent(new Event(SIGNED_OUT_EVENT));
  throw new ApiError(res.status, code);
}
