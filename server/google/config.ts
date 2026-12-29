import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';
import { join } from 'node:path';

export type GoogleClient = { id: string; secret: string };

const file = () => join(process.env.LOCAL_DIR ?? join(import.meta.dirname, '..', '..', 'local'), 'google.txt');

/** Finds the two values in whatever was pasted: two lines, or the whole file that Google offers to download. */
export function parseClient(text: string): GoogleClient | null {
  const id = /[\w-]+\.apps\.googleusercontent\.com/.exec(text)?.[0];
  const secret = /GOCSPX-[\w-]+/.exec(text)?.[0];
  return id && secret ? { id, secret } : null;
}

/** Read for every use, so it works without a restart. The secret never leaves the server. */
export function googleClient(): GoogleClient | null {
  const { GOOGLE_CLIENT_ID: id = '', GOOGLE_CLIENT_SECRET: secret = '' } = process.env;
  if (id.trim() && secret.trim()) return { id: id.trim(), secret: secret.trim() };
  try {
    return parseClient(readFileSync(file(), 'utf8'));
  } catch {
    return null;
  }
}

/** An empty file with an explanation. An existing file is never touched. */
export function prepareGoogleFile(): void {
  if (existsSync(file())) return;
  mkdirSync(join(file(), '..'), { recursive: true });
  const lines = ['כאן מדביקים את שני הפרטים מ-Google, כל אחד בשורה נפרדת, ושומרים: Client ID ואחריו Client secret. הקובץ נשאר רק במחשב הזה.', '', ''];
  writeFileSync(file(), `\uFEFF${lines.join('\r\n')}`, { encoding: 'utf8', flag: 'wx' });
}

// ---- Encryption ----
// The key comes from the client secret, so there is no third secret to keep. A new secret makes the old tokens
// unreadable, and they would not work with it anyway: the user is asked to connect again.
const key = (client: GoogleClient) => Buffer.from(hkdfSync('sha256', client.secret, client.id, 'macharkach google tokens v1', 32));

/** `purpose` is part of the seal: a text sealed for one user or one use does not open as another. */
export function seal(client: GoogleClient, purpose: string, text: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key(client), iv).setAAD(Buffer.from(purpose));
  const body = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64url');
}

export function unseal(client: GoogleClient, purpose: string, sealed: string): string | null {
  try {
    const raw = Buffer.from(sealed, 'base64url');
    const decipher = createDecipheriv('aes-256-gcm', key(client), raw.subarray(0, 12), { authTagLength: 16 }).setAAD(Buffer.from(purpose));
    decipher.setAuthTag(raw.subarray(12, 28));
    return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
}
