import { z } from 'zod';
import type { GoogleEventRow } from '../../shared/calendar';
import { addDays, isValidDay } from '../../shared/zoned';
import type { GoogleClient } from './config';

// The only file that talks to Google (https://developers.google.com/identity/protocols/oauth2/web-server).
// The calendar is read with one GET address; there is no code here that writes to it.
export const CALENDAR_SCOPE = 'https://www.googleapis.com/auth/calendar.events.readonly';
const TIMEOUT_MS = 15_000;
const PAGE = 1000;
const MAX_PAGES = 5;

/** Tests replace Google with a small server of their own. */
const address = (real: string, path: string) => (process.env.GOOGLE_TEST_URL ? `${process.env.GOOGLE_TEST_URL}${path}` : real);
const urls = {
  auth: () => address('https://accounts.google.com/o/oauth2/v2/auth', '/auth'),
  token: () => address('https://oauth2.googleapis.com/token', '/token'),
  revoke: () => address('https://oauth2.googleapis.com/revoke', '/revoke'),
  events: () => address('https://www.googleapis.com/calendar/v3/calendars/primary/events', '/events'),
};

/** "expired": the permission is gone and only the user can give it again. "failed": it may work later. */
export class GoogleError extends Error {
  constructor(
    readonly kind: 'expired' | 'failed',
    message: string,
  ) {
    super(message);
  }
}

async function call(url: string, init: RequestInit): Promise<{ status: number; body: unknown }> {
  try {
    const res = await fetch(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(TIMEOUT_MS) });
    return { status: res.status, body: await res.json().catch(() => null) };
  } catch (err) {
    throw new GoogleError('failed', `no answer (${err instanceof Error ? err.name : 'error'})`);
  }
}
const post = (url: string, fields: Record<string, string>) => call(url, { method: 'POST', body: new URLSearchParams(fields) });

export function consentUrl(client: GoogleClient, o: { redirectUri: string; state: string; nonce: string; challenge: string; calendar: boolean }): string {
  const url = new URL(urls.auth());
  url.search = new URLSearchParams({
    client_id: client.id,
    redirect_uri: o.redirectUri,
    response_type: 'code',
    scope: o.calendar ? `openid email ${CALENDAR_SCOPE}` : 'openid email',
    state: o.state,
    nonce: o.nonce,
    code_challenge: o.challenge,
    code_challenge_method: 'S256',
    hl: 'he',
    // "consent" every time: only then Google surely returns a permission that lasts.
    ...(o.calendar ? { access_type: 'offline', prompt: 'consent select_account' } : { prompt: 'select_account' }),
  }).toString();
  return url.toString();
}

const tokenSchema = z.object({ access_token: z.string(), refresh_token: z.string().optional(), scope: z.string().default(''), id_token: z.string().optional() });
const claimsSchema = z.object({ iss: z.enum(['https://accounts.google.com', 'accounts.google.com']), aud: z.string(), exp: z.number(), nonce: z.string(), sub: z.string().min(1), email: z.string(), email_verified: z.literal(true) });

export async function exchangeCode(client: GoogleClient, o: { code: string; verifier: string; redirectUri: string; nonce: string }) {
  const { status, body } = await post(urls.token(), {
    grant_type: 'authorization_code', client_id: client.id, client_secret: client.secret, code: o.code, code_verifier: o.verifier, redirect_uri: o.redirectUri,
  });
  const tokens = tokenSchema.safeParse(body);
  if (status !== 200 || !tokens.success) throw new GoogleError('failed', `code refused: ${status} ${reason(body)}`);
  // It came straight from Google over TLS, so its signature does not need another check; what it says does.
  const payload = tokens.data.id_token?.split('.')[1] ?? '';
  const claims = claimsSchema.safeParse(parseJson(Buffer.from(payload, 'base64url').toString('utf8')));
  if (!claims.success || claims.data.aud !== client.id || claims.data.nonce !== o.nonce || claims.data.exp * 1000 < Date.now()) throw new GoogleError('failed', 'identity not accepted');
  return {
    sub: claims.data.sub,
    email: claims.data.email,
    accessToken: tokens.data.access_token,
    refreshToken: tokens.data.refresh_token ?? null,
    // The user can leave the box of the calendar empty on Google's screen.
    calendar: tokens.data.scope.split(' ').includes(CALENDAR_SCOPE),
  };
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** Google's short code of an error, for the server's log. Never a token. */
function reason(body: unknown): string {
  const e = z.object({ error: z.union([z.string(), z.object({ errors: z.array(z.object({ reason: z.string() })).optional(), status: z.string().optional() })]) }).safeParse(body);
  if (!e.success) return '';
  const { error } = e.data;
  return typeof error === 'string' ? error : (error.errors?.[0]?.reason ?? error.status ?? '');
}

export async function freshAccessToken(client: GoogleClient, refreshToken: string): Promise<string> {
  const { status, body } = await post(urls.token(), { grant_type: 'refresh_token', client_id: client.id, client_secret: client.secret, refresh_token: refreshToken });
  const tokens = tokenSchema.safeParse(body);
  if (status === 200 && tokens.success) return tokens.data.access_token;
  throw new GoogleError(reason(body) === 'invalid_grant' ? 'expired' : 'failed', `refresh refused: ${status} ${reason(body)}`);
}

/** True when Google confirmed, or when the permission was already gone. */
export async function revoke(refreshToken: string): Promise<boolean> {
  try {
    const { status, body } = await post(urls.revoke(), { token: refreshToken });
    return status === 200 || reason(body) === 'invalid_token';
  } catch {
    return false;
  }
}

// ---- Events ----
const when = z.object({ date: z.string().optional(), dateTime: z.string().optional() });
const eventSchema = z.object({
  status: z.string().optional(),
  summary: z.string().optional(),
  eventType: z.string().optional(),
  transparency: z.string().optional(),
  start: when.optional(),
  end: when.optional(),
  attendees: z.array(z.object({ self: z.boolean().optional(), responseStatus: z.string().optional() })).optional(),
});
const pageSchema = z.object({ items: z.array(eventSchema).default([]), nextPageToken: z.string().optional() });
export type GoogleEvent = Omit<GoogleEventRow, 'id'>;

/** Null: not something to show (cancelled, declined, or only a place of work). */
export function toEvent(e: z.infer<typeof eventSchema>): GoogleEvent | null {
  if (e.status === 'cancelled' || e.eventType === 'workingLocation' || e.attendees?.some((a) => a.self && a.responseStatus === 'declined')) return null;
  const base = { title: e.summary?.trim().slice(0, 300) || 'אירוע בלי שם', free: e.transparency === 'transparent' };
  if (e.start?.date && e.end?.date && isValidDay(e.start.date) && isValidDay(e.end.date)) {
    // In Google the end is the day after.
    const last = addDays(e.end.date, -1);
    return { ...base, start_date: e.start.date, end_date: last < e.start.date ? e.start.date : last, starts_at: null, ends_at: null };
  }
  const [start, end] = [Date.parse(e.start?.dateTime ?? ''), Date.parse(e.end?.dateTime ?? '')];
  if (Number.isNaN(start) || Number.isNaN(end) || end < start) return null;
  return { ...base, start_date: null, end_date: null, starts_at: new Date(start).toISOString(), ends_at: new Date(end).toISOString() };
}

/** Events of the main calendar. Repeating ones arrive as separate events, already in their right hours. */
export async function readEvents(accessToken: string, from: Date, to: Date): Promise<GoogleEvent[]> {
  const out: GoogleEvent[] = [];
  let pageToken: string | undefined;
  for (let page = 0; page < MAX_PAGES; page++) {
    const url = new URL(urls.events());
    url.search = new URLSearchParams({
      timeMin: from.toISOString(), timeMax: to.toISOString(), singleEvents: 'true', orderBy: 'startTime', maxResults: String(PAGE), maxAttendees: '1',
      // Descriptions, places and guests are not asked for.
      fields: 'items(status,summary,eventType,transparency,start,end,attendees(self,responseStatus)),nextPageToken',
      ...(pageToken && { pageToken }),
    }).toString();
    const { status, body } = await call(url.toString(), { method: 'GET', headers: { authorization: `Bearer ${accessToken}` } });
    const data = pageSchema.safeParse(body);
    if (status === 401) throw new GoogleError('expired', 'calendar refused: 401');
    if (status !== 200 || !data.success) throw new GoogleError('failed', `calendar refused: ${status} ${reason(body)}`);
    out.push(...data.data.items.flatMap((e) => toEvent(e) ?? []));
    pageToken = data.data.nextPageToken;
    if (!pageToken) break;
  }
  return out;
}
