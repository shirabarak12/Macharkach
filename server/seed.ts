import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { addDays, zonedToUtcIso } from '../shared/zoned';
import { localDay } from '../shared/dates';
import { PRIVACY_VERSION, TERMS_VERSION } from '../shared/legal';
import { asUser, transaction, type Db } from './db';
import { isOnline } from './online';
import { generatePassword, hashPassword } from './password';

export const TZ = 'Asia/Jerusalem';
const ADMIN = { email: 'admin@macharkach.local', name: 'מנהל מערכת' };
type DemoTask = { title: string; category: string; day?: number; time?: string; due?: number; done?: boolean; urgency?: 1 | 2 | 3 };
export const PARTICIPANTS: Array<{ email: string; name: string; tasks: DemoTask[] }> = [
  {
    email: 'dana@macharkach.local',
    name: 'דנה',
    tasks: [
      { title: 'לסיים את המצגת לפגישה', category: 'עבודה וקריירה', day: 0, time: '10:00', due: 1, urgency: 3 },
      { title: 'לקבוע תור לרופא שיניים', category: 'בריאות וכושר', day: 0 },
      { title: 'קניות לסוף השבוע', category: 'קניות וסידורים', due: 2 },
      { title: 'לשלם חשבון חשמל', category: 'כספים ותשלומים', day: 0, done: true },
    ],
  },
  {
    email: 'noam@macharkach.local',
    name: 'נועם',
    tasks: [
      { title: 'להגיש עבודה בסטטיסטיקה', category: 'לימודים והתפתחות מקצועית', due: 3, urgency: 3 },
      { title: 'לקרוא שני פרקים', category: 'לימודים והתפתחות מקצועית', day: 0, time: '18:00' },
      { title: 'אימון ריצה', category: 'בריאות וכושר', day: 1, time: '07:00' },
    ],
  },
  {
    email: 'yael@macharkach.local',
    name: 'יעל',
    tasks: [
      { title: 'אסיפת הורים', category: 'משפחה וחברים', day: 2, time: '19:30' },
      { title: 'לסדר את הארון', category: 'בית ומשק בית' },
      { title: 'מתנה ליום הולדת של אמא', category: 'משפחה וחברים', due: 5 },
    ],
  },
  {
    email: 'omer@macharkach.local',
    name: 'עומר',
    tasks: [
      { title: 'לשלוח הצעת מחיר ללקוח', category: 'עבודה וקריירה', due: 0, urgency: 3 },
      { title: 'לעדכן את האתר', category: 'עבודה וקריירה', due: 4 },
      { title: 'שעה לעצמי עם ספר', category: 'זמן לעצמי', day: 0, time: '21:00' },
    ],
  },
];

type Passwords = { admin: string; participants: string };
const choosePasswords = (): Passwords => ({
  admin: process.env.ADMIN_PASSWORD || generatePassword(),
  participants: process.env.DEMO_PASSWORD || generatePassword(),
});

/** The file stays on this computer: the "local" folder is not saved in Git. Online the passwords are only in Vercel's settings. */
function writeAccountsFile(p: Passwords): string {
  if (isOnline()) return 'Vercel settings';
  const dir = process.env.LOCAL_DIR ?? join(import.meta.dirname, '..', 'local');
  mkdirSync(dir, { recursive: true });
  const file = join(dir, 'demo-accounts.txt');
  const lines = [
    'חשבונות ההדגמה של מחרכך',
    'כתובת המערכת: http://localhost:3000',
    '',
    `מנהל מערכת: ${ADMIN.email}`,
    `סיסמה: ${p.admin}`,
    '',
    'משתתפים (אותה סיסמה לכולם):',
    ...PARTICIPANTS.map((x) => `${x.name}: ${x.email}`),
    `סיסמה: ${p.participants}`,
    '',
    'סיסמה ששונתה במסך ניהול המערכת לא מתעדכנת בקובץ הזה.',
    '',
  ];
  // BOM + CRLF so that Windows Notepad shows the Hebrew correctly.
  writeFileSync(file, `\uFEFF${lines.join('\r\n')}`, 'utf8');
  return file;
}

/** First start only: one administrator, four participants and a few example tasks. */
export async function seedDemo(pool: Db): Promise<string | null> {
  const { rowCount } = await pool.query(`select 1 from auth.users where role = 'admin' limit 1`);
  if (rowCount) return null;
  const p = choosePasswords();
  const [adminHash, userHash] = [await hashPassword(p.admin), await hashPassword(p.participants)];
  const meta = (name: string) =>
    JSON.stringify({ full_name: name, timezone: TZ, terms_version: TERMS_VERSION, privacy_version: PRIVACY_VERSION, adult_confirmed: true });

  // Written before the accounts exist, so there is never an account whose password nobody knows.
  const file = writeAccountsFile(p);
  const ids = await transaction(pool, async (tx) => {
    const add = async (email: string, hash: string, role: string, name: string) => {
      const { rows } = await tx.query<{ id: string }>(
        'insert into auth.users (email, password_hash, role, raw_user_meta_data) values ($1, $2, $3, $4) returning id',
        [email, hash, role, meta(name)],
      );
      const id = rows[0]?.id ?? '';
      await tx.query('update public.profiles set onboarding_done = true where id = $1', [id]);
      return id;
    };
    const out = new Map<string, string>();
    for (const x of PARTICIPANTS) out.set(x.email, await add(x.email, userHash, 'user', x.name));
    await add(ADMIN.email, adminHash, 'admin', ADMIN.name);
    return out;
  });

  const today = localDay(new Date(), TZ);
  for (const person of PARTICIPANTS) {
    await asUser(pool, ids.get(person.email) ?? '', async (tx) => {
      const { rows } = await tx.query<{ id: string; name: string }>('select id, name from public.categories');
      for (const t of person.tasks) {
        const fields = {
          title: t.title,
          category_id: rows.find((c) => c.name === t.category)?.id ?? null,
          status: t.done ? 'completed' : 'not_started',
          urgency: t.urgency ?? null,
          due_date: t.due === undefined ? null : addDays(today, t.due),
          scheduled_date: t.day === undefined || t.time ? null : addDays(today, t.day),
          scheduled_start: t.day === undefined || !t.time ? null : zonedToUtcIso(addDays(today, t.day), t.time, TZ),
          timezone: TZ,
        };
        await tx.query('select public.task_save(null, $1, null, $2)', [JSON.stringify(fields), randomUUID()]);
      }
    });
  }
  return file;
}

/** New passwords for the five demo accounts, e.g. when the file was lost. Tasks are not touched. */
export async function resetDemoPasswords(pool: Db): Promise<string> {
  const p = choosePasswords();
  const [adminHash, userHash] = [await hashPassword(p.admin), await hashPassword(p.participants)];
  await transaction(pool, async (tx) => {
    const { rows } = await tx.query<{ id: string }>(
      `update auth.users set password_hash = case when email = $1 then $2 else $3 end, blocked_at = null
       where email = any($4) returning id`,
      [ADMIN.email, adminHash, userHash, [ADMIN.email, ...PARTICIPANTS.map((x) => x.email)]],
    );
    await tx.query('delete from private.sessions where user_id = any($1)', [rows.map((r) => r.id)]);
  });
  return writeAccountsFile(p);
}
