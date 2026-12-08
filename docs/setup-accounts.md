# חיבור החשבונות החיצוניים

M1 נבנה ונבדק בלי חשבונות אמיתיים. כדי שהאפליקציה תעבוד באמת צריך שלושה חשבונות. אפשר לעשות את זה בכל שלב, לפי הסדר הזה.

> אף פעם לא שומרים סיסמאות או מפתחות סודיים ב-Git. רק `VITE_SUPABASE_URL` ו-`VITE_SUPABASE_PUBLISHABLE_KEY` ציבוריים, וגם הם נכנסים ל-`.env.local` או להגדרות Cloudflare, לא לקוד.

## 1. Supabase (מסד נתונים והתחברות)

צריך שני פרויקטים נפרדים: `macharkach-dev` לפיתוח ו-`macharkach-prod` ל-production (architecture.md סעיף 17).

1. נרשמים ב-https://supabase.com ויוצרים פרויקט. אזור מומלץ: הקרוב לישראל (למשל Frankfurt).
2. **Project Settings → API**: את `Project URL` ואת ה-`publishable` key של פרויקט הפיתוח שמים ב-`.env.development` (ערכים ציבוריים בלבד). לעולם לא מעתיקים לשם את ה-`secret` key או את סיסמת מסד הנתונים.
3. יוצרים את הטבלאות. הדרך הפשוטה: **SQL Editor → New query**, מדביקים את כל התוכן של `supabase/setup/all-migrations-m1-m2.sql`, ולוחצים **Run**. מריצים את זה פעם אחת בלבד, על פרויקט ריק.
   (למתקדמים: `npx supabase link --project-ref <project-ref>` ואז `npx supabase db push`. לא לערבב בין שתי הדרכים באותו פרויקט.)
4. **Authentication → Sign In / Providers → Email**: להשאיר את "Confirm email" פעיל.
5. **Authentication → URL Configuration**:
   - Site URL: כתובת האפליקציה (בפיתוח `http://localhost:5173`).
   - Redirect URLs: להוסיף בדיוק את `<כתובת>/auth/callback` ואת `<כתובת>/auth/reset`, לכל סביבה.
6. **Database → Extensions**: מפעילים את `pg_cron`, ואז ב-**SQL Editor** מריצים פעם אחת (ניקוי סל המחזור אחרי 30 יום):
   ```sql
   select cron.schedule('purge-deleted-tasks', '15 3 * * *', 'select private.purge_deleted_tasks()');
   ```
7. (מומלץ לפני בטא) **Authentication → SMTP**: לחבר שירות מייל, כי שירות המייל המובנה מוגבל במספר ההודעות.

## 2. Google (התחברות עם Google)

1. ב-https://console.cloud.google.com יוצרים פרויקט.
2. **APIs & Services → OAuth consent screen**: שם האפליקציה "מחרכך", הרשאות בסיסיות בלבד (email, profile, openid).
3. **Credentials → Create credentials → OAuth client ID → Web application**.
   - Authorized redirect URI: `https://<project-ref>.supabase.co/auth/v1/callback`
4. מעתיקים את Client ID ו-Client Secret אל Supabase: **Authentication → Providers → Google**. (הסוד נשאר רק ב-Supabase.)

חיבור Google Calendar הוא הרשאה נפרדת ויגיע ב-M11.

## 3. Cloudflare (אירוח)

הפרויקט מוגדר כ-**Worker עם קבצים סטטיים** (הקובץ `wrangler.jsonc`).

1. ב-https://dash.cloudflare.com → **Workers & Pages → Create → Import a repository** ובוחרים את ה-repo.
2. Build command: `npm run build` · Deploy command: `npx wrangler deploy`.
3. **Settings → Build → Variables and secrets**: מוסיפים `VITE_SUPABASE_URL` ו-`VITE_SUPABASE_PUBLISHABLE_KEY` (ערכים ציבוריים בלבד).
   - אופציונלי: `VITE_SUPPORT_EMAIL` לקישור "יצירת קשר" במסך אודות.
4. אחרי הפריסה מוסיפים את הכתובת (`https://macharkach.<חשבון>.workers.dev`) ל-Site URL ול-Redirect URLs ב-Supabase.
5. ניתוב SPA מוגדר ב-`wrangler.jsonc` (`not_found_handling`), וכותרות האבטחה ב-`public/_headers`.

## בדיקת smoke אחרי פריסה

1. הרשמה במייל → מגיע מייל אימות → לחיצה על הקישור → מסך הסכמות/היכרות.
2. דילוג על היכרות → בית עם ברכה ומשפט השראה.
3. הגדרות → אודות → חזרה להגדרות.
4. התנתקות → כניסה עם Google → לא מופיע שום מידע מהחשבון הקודם.
5. "שכחת סיסמה?" → מגיע מייל → בחירת סיסמה חדשה → התחברות איתה.
