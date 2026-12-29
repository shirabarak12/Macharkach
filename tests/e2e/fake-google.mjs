// Stands in for Google: its consent screen, its tokens and one calendar for every email address.
// A test controls an account with POST /control. Everything the app asks for is written down in GET /log?email=.
import { createHash, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';

const CALENDAR = 'https://www.googleapis.com/auth/calendar.events.readonly';
const accounts = new Map();
const codes = new Map();
const account = (email) => {
  if (!accounts.has(email)) accounts.set(email, { events: [], mode: 'ok', refresh: null, log: [] });
  return accounts.get(email);
};
const byToken = (token) => [...accounts].find(([, a]) => a.refresh && token === a.refresh);
const b64 = (x) => Buffer.from(JSON.stringify(x)).toString('base64url');

export function startFakeGoogle(port) {
  createServer((req, res) => {
    let raw = '';
    req.on('data', (d) => (raw += d));
    req.on('end', () => {
      const url = new URL(req.url, 'http://x');
      const q = url.searchParams;
      const json = (status, body) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
      if (url.pathname === '/control') {
        const { email, ...change } = JSON.parse(raw);
        Object.assign(account(email), change);
        return json(200, {});
      }
      if (url.pathname === '/log') return json(200, account(q.get('email')).log);
      if (url.pathname === '/auth') {
        const hidden = [...q].map(([k, v]) => `<input type="hidden" name="${k}" value="${v}">`).join('');
        const box = q.get('scope').includes(CALENDAR) ? '<label><input type="checkbox" name="calendar" checked> See events</label>' : '';
        res.writeHead(200, { 'content-type': 'text/html' });
        return res.end(`<form action="/choose">${hidden}<label>Email <input name="email"></label>${box}<button>Allow</button><button name="error" value="access_denied">Deny</button></form>`);
      }
      if (url.pathname === '/choose') {
        const back = new URL(q.get('redirect_uri'));
        back.searchParams.set('state', q.get('state'));
        if (q.get('error')) back.searchParams.set('error', q.get('error'));
        else {
          const code = randomUUID();
          codes.set(code, Object.fromEntries(q));
          back.searchParams.set('code', code);
        }
        return res.writeHead(302, { location: back.toString() }).end();
      }
      const form = new URLSearchParams(raw);
      if (url.pathname === '/token') {
        if (form.get('client_secret') !== process.env.GOOGLE_CLIENT_SECRET) return json(401, { error: 'invalid_client' });
        if (form.get('grant_type') === 'refresh_token') {
          const [email, a] = byToken(form.get('refresh_token')) ?? [];
          if (!a || a.mode === 'expired') return json(400, { error: 'invalid_grant' });
          if (a.mode === 'down') return json(503, { error: 'backend_error' });
          return json(200, { access_token: `access:${email}`, scope: CALENDAR });
        }
        const c = codes.get(form.get('code'));
        codes.delete(form.get('code'));
        const challenge = createHash('sha256').update(form.get('code_verifier') ?? '').digest('base64url');
        if (!c || c.redirect_uri !== form.get('redirect_uri') || c.code_challenge !== challenge) return json(400, { error: 'invalid_grant' });
        const claims = { iss: 'https://accounts.google.com', aud: c.client_id, exp: Math.floor(Date.now() / 1000) + 3600, nonce: c.nonce, sub: `sub:${c.email}`, email: c.email, email_verified: true };
        const calendar = c.calendar === 'on';
        if (calendar) account(c.email).refresh = `refresh:${randomUUID()}`;
        return json(200, {
          access_token: `access:${c.email}`,
          scope: calendar ? `openid email ${CALENDAR}` : 'openid email',
          id_token: `x.${b64(claims)}.x`,
          ...(c.access_type === 'offline' && { refresh_token: account(c.email).refresh ?? 'none' }),
        });
      }
      if (url.pathname === '/revoke') {
        const [, a] = byToken(form.get('token')) ?? [];
        if (!a) return json(400, { error: 'invalid_token' });
        a.log.push('revoke');
        a.refresh = null;
        return json(200, {});
      }
      if (url.pathname === '/events') {
        const a = account((req.headers.authorization ?? '').replace('Bearer access:', ''));
        a.log.push(`${req.method} events`);
        // Two pages, like a long calendar.
        const first = !q.get('pageToken');
        return json(200, { items: first ? a.events.slice(0, 1) : a.events.slice(1), ...(first && a.events.length > 1 && { nextPageToken: 'next' }) });
      }
      json(404, {});
    });
  }).listen(port, '127.0.0.1');
}
