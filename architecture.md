# architecture.md — מחרכך

**גרסה 2.0 | 24.12.2026 | בסיס: PRD.md v2.0**

מסמך תכנון טכני. הוא מחליף את גרסה 1.1, שהתבססה על Supabase ו-Cloudflare. דרישות המוצר נמצאות ב-PRD, והמסמך הזה מגדיר איך לממש אותן. [פתוח] = דבר שיש לבדוק. המסמך הוא תכנון, לא עדות לכך שהדברים נבנו או נבדקו.

## 1. עקרונות

- אותו קוד רץ בשני מקומות: על מחשב אחד בתוך Docker, ובאתר הדגמה ב-Vercel (סעיף 14.1). אין Supabase.
- PostgreSQL הוא מקור האמת, והוא גם אוכף את ההרשאות.
- הדפדפן אינו מהימן: כל בדיקה חשובה נעשית בשרת.
- שומרים את מה שכבר בנוי: המסכים, הטבלאות והפונקציות במסד הנתונים.
- המערכת ממשיכה לעבוד ידנית כשה-AI, Google או האינטרנט אינם זמינים.
- אין כפתור ליכולת שלא מומשה.

## 2. טכנולוגיות

| שכבה | טכנולוגיה | אחריות |
|---|---|---|
| מסכים | React, TypeScript, Vite | אפליקציה בדף אחד, RTL |
| עיצוב | Tailwind CSS, Lucide, משתנים מ-style-guide.html | בהיר, כהה, רכיבים נגישים |
| ניווט ומצב | React Router, TanStack Query | מסכים ומטמון נתונים |
| טפסים | React Hook Form, Zod | בדיקת קלט, גם בשרת |
| יומן | FullCalendar Standard | יום, שבוע, חודש וגרירה |
| גרפים | HTML ו-CSS, בלי ספרייה | מסך התקדמות, עם חלופת טבלה |
| שרת | Node.js 22, TypeScript, Fastify | API, התחברות, AI, Google, הגשת קובצי האפליקציה |
| מסד נתונים | PostgreSQL 16 | נתונים, הרשאות, פונקציות |
| עדכון מיידי | Server-Sent Events, עם LISTEN/NOTIFY של PostgreSQL | רשימות משותפות |
| AI | Gemini API של Google, הספרייה `@google/genai` | פלט מובנה בלבד. אפשר להחליף ספק בקובץ אחד |
| Google | Google Calendar API, קריאה בלבד | אירועים ביומן |
| הרצה | Docker Compose | שני שירותים: `app` ו-`db` |
| בדיקות | Vitest, Playwright, GitHub Actions | יחידה, מסד נתונים, מקצה לקצה |

גרסאות ננעלות ב-lockfile. ספרייה חדשה נוספת רק בשלב שצריך אותה.

## 3. מבנה המערכת

```mermaid
flowchart LR
 B[דפדפן] -->|http://localhost:3000| A[שרת app]
 A --> D[(PostgreSQL db)]
 D -->|NOTIFY| A
 A -->|SSE| B
 A -.אינטרנט.-> O[Gemini API]
 A -.אינטרנט, קריאה בלבד.-> G[Google Calendar API]
```

- השרת מגיש גם את קובצי האפליקציה וגם את ה-API, מאותה כתובת. לכן אין צורך ב-CORS.
- השרת נפתח רק ל-`127.0.0.1`, ולכן אינו נגיש ממכשירים אחרים. מסד הנתונים אינו נחשף ברשת.
- תצוגת הטלפון מודגמת בחלון צר בדפדפן. גישה מטלפון אמיתי אינה חלק מההגשה.
- הנתונים נשמרים ב-volume של Docker, ונשארים אחרי כיבוי המחשב.

## 4. מבנה הקוד

```text
/
  PRD.md  architecture.md  design.md  milestones.md
  style-guide.html  mockups.html
  docker-compose.yml   # app + db
  Dockerfile
  src/                 # מסכים (קיים)
  shared/              # כללים טהורים וחוזי Zod, משותפים למסכים ולשרת (קיים)
  server/
    index.ts           # הפעלה: migrations, חשבונות הדגמה, Fastify, ניקוי יומי
    app.ts             # אבטחה, שגיאות וקובצי האפליקציה
    db.ts              # חיבור, טרנזקציה עם זהות המשתמש
    seed.ts            # חשבונות ונתוני הדגמה
    routes/            # auth, data (פרופיל, משימות, קטגוריות, יומן, ניהול), notes (פתקים, AI ופריקות), planning (תכנון, מצב רוח ופירוק), postpone (דחייה ושכפול יום), progress (התקדמות ותזכורת), groups (קבוצות), google (חיבור, חזרה מ-Google, רענון וניתוק)
    ai/                # מפתח, דגמים, תקרה, הוראות ל-AI; gemini.ts הוא הקובץ היחיד שתלוי בספק
    google/            # client.ts הוא הקובץ היחיד שפונה ל-Google; config.ts פרטים והצפנה; sync.ts הבאת אירועים
  db/
    migrations/
    tests/
  scripts/db/          # גיבוי ושחזור
  docs/demo.md         # תסריט ההצגה; server/demo-data.ts ממלא את חשבונות ההדגמה, רק במחשב
  docs/running.md      # מדריך הפעלה
  tests/e2e/
  .env.example         # שמות משתנים בלבד
```

## 5. מסכים ונתיבים

| PRD | נתיב |
|---|---|
| S01 | /auth |
| S02 | /onboarding |
| S03 | / |
| S04, S05 | /tasks, /tasks/new, /tasks/:id |
| S06, S10 | /calendar, /calendar/new, /calendar/events/:id, /settings/availability, /calendar/duplicate |
| S07 | /brain-dump, /brain-dump/:id, /notes, /notes/trash, /settings/ai |
| S08 | /planning, /tasks/:id/steps (פירוק) |
| S09 | /tasks/postpone?ids=… למשימה אחת או לכמה; בלי ids בוחרים ממשימות היום |
| S11, S12 | /groups, /groups/:id/lists/:listId, /invite/:token |
| S13 | /mood |
| S14 | /progress |
| S15 | /notifications |
| S16, S17 | /settings, /settings/about |
| S18 | /admin |

הגנה על נתיב בדפדפן היא לנוחות בלבד. ההרשאה נבדקת בשרת.

## 6. מסד הנתונים

כל מזהה הוא UUID. לכל טבלה `created_at` ו-`updated_at`, ולישויות שמשתנות גם `version`.

| טבלה | שדות עיקריים |
|---|---|
| auth.users | id, email ייחודי, password_hash, role user/admin, blocked_at. ‏google_sub: חשבון Google שמותר להיכנס איתו |
| private.sessions | token_hash, user_id, expires_at |
| profiles | display_name, onboarding_done, adult_confirmed_at, terms_version, privacy_version |
| preferences | timezone, address_form female/male/plural, theme light/dark/system, ai_enabled, proactive_enabled (הצעת הבוקר), reminder_enabled, life_areas, challenge |
| availability | weekday, start_local, end_local, kind available/break/personal. אין הגדרה: אין הערות על שעות |
| categories | user_id, name, color |
| tasks | owner_id או list_id, title, description, category_id, status, urgency, due_date/due_at, scheduled_date, scheduled_start/end, duration_minutes, parent_id, recurrence_id, occurrence_key, occurrence_detached, completed_at, deleted_at |
| recurrence_rules | frequency, repeat_interval, weekdays, month_day, start_date, until_date, max_count, timezone, template, generated_until, replaced_by, stopped_at |
| task_history | event_type, old_schedule, new_schedule, local_day, operation_id, postponed (נספר כדחייה), reversed_at |
| calendar_events | user_id, title, description, category_id, ימים שלמים (start_date, end_date) או שעות (starts_at, ends_at), timezone, completed_at (סומן שקרה), version. |
| google_connections | user_id, id (חדש בכל חיבור), email, state active/expired, failed, tried_at, synced_at |
| google_events | עותק לקריאה בלבד: title, ימים או שעות, free. נפרד מ-calendar_events, ולכן שום פעולת עריכה אינה מגיעה אליו |
| private.google_tokens | connection_id, refresh_token מוצפן |
| notes | body, version, deleted_at |
| brain_dumps | body, answers, suggestions (הצעות ושאלות), saved (מה שכבר אושר). ללא deleted_at: המחיקה סופית |
| ai_proposals | origin asked/morning, target_day, payload (מזהי משימות, גרסאות, שעות וסיבות), state. נמחקות אחרי יומיים |
| private.ai_usage | user_id, model, tokens, cost. בלי טקסט |
| mood_checks | mood 1–5, load 1–5, local_day |
| groups, memberships, shared_lists | שם, חברים, רשימות |
| invitations | group_id, token_hash, expires_at, consumed_at |
| assignments | task_id, assignee_id, assigned_by, state |
| personal_task_slots | שיבוץ פרטי של משימה משותפת |
| notifications | type, entity_id, read_at, dedupe_key |
| inspiration_messages | טקסט מאושר |

כללים:
- לכל משימה בדיוק בעלים אחד: משתמש או רשימה משותפת.
- **״מתי״ במסך** נשמר ב-`scheduled_start`, או ב-`scheduled_date` כשאין שעה. **״חייב להסתיים עד״** נשמר ב-`due_date` או ב-`due_at`. ההוספה המהירה שומרת ״מתי״.
- שדה `importance` ירד בשלב 2. טבלת התלויות מתוך M3 אינה נכנסת.
- כל פעם של משימה חוזרת היא שורה רגילה ב-`tasks`. קיימות תמיד הפעם האחרונה שהגיע זמנה ושתי הפעמים הבאות. השאר נוצרות בכניסה הראשונה לרשימה בכל יום, ולכן לא נערמות פעמים שהוחמצו.
- `unique (recurrence_id, occurrence_key)` מונע כפילויות. השעה נשמרת לפי השעון המקומי, גם במעבר לשעון קיץ.
- `month_day` שומר את היום המקורי: סדרה של ה-31 עוברת ליום האחרון של חודש קצר, וחוזרת ל-31 אחריו.
- שינוי של ״הפעם הזאת וכל הבאות״ מסיים את הכלל הישן ופותח כלל חדש. פעמים שהושלמו או ששונו בנפרד (`occurrence_detached`) נשארות.
- תת-משימה היא שורה עם `parent_id`, ברמה אחת. היא לא מופיעה ברשימה הראשית, וחיפוש השם שלה מוצא את המשימה.
- משימה חודשית שהיום שלה אינו קיים בחודש עוברת ליום האחרון.
- מחיקה רכה ל-30 יום, ואחריה ניקוי יומי של השרת.
- כל כתיבה חשובה כוללת `expected_version` ו-`operation_id`. עריכה מקבילה מזוהה, ופעולה שחוזרת אינה מתבצעת פעמיים.

## 7. התחברות והרשאות

- סיסמאות נשמרות עם scrypt ו-salt. ההתחברות יוצרת session אקראי, שרק הגיבוב שלו נשמר. העוגייה היא `HttpOnly` ו-`SameSite=Lax`.
- הודעת השגיאה אחידה ואינה מגלה אם החשבון קיים. ניסיונות חוזרים מוגבלים.
- **זהות מול מסד הנתונים:** כל בקשה רצה בטרנזקציה עם תפקיד מוגבל, והשרת מגדיר בה את מזהה המשתמש. הפונקציה `auth.uid()` קוראת אותו. כך כללי ה-RLS והפונקציות הקיימים ממשיכים לעבוד. בדיקות מסד הנתונים כבר רצות כך על PostgreSQL רגיל.
- השרת לעולם אינו מתחבר כבעל המסד לצורך בקשה של משתמש. מזהה משתמש שמגיע מהדפדפן אינו מקור סמכות.
- כל פעולת שינוי דורשת בקשה מאותה כתובת (בדיקת `Origin`), והשרת עונה רק לשם `localhost` (בדיקת `Host`).

| מידע | קריאה | כתיבה |
|---|---|---|
| משימות פרטיות, יומן, פתקים, מצב רוח, הצעות AI | בעלים בלבד | בעלים בלבד |
| קבוצות, רשימות ומשימות משותפות | חברים | חברים, בשוויון |
| הקצאה | חברים | חבר מקצה; רק המקבל מאשר או דוחה; כל חבר יכול לקחת לעצמו |
| רשימת משתמשים (מייל, שם, סטטוס) | מנהל | מנהל, דרך פעולות ייעודיות |
| אסימונים, sessions, עלויות | שרת בלבד | שרת בלבד |

למנהל אין כלל RLS שנותן גישה לתוכן. פעולות הניהול רצות בפונקציות נפרדות שבודקות את התפקיד. חסימה ואיפוס סיסמה מוחקים את כל ה-sessions של המשתמש.

חשבונות ההדגמה נוצרים בהפעלה הראשונה. הסיסמאות נוצרות אקראית ונכתבות ל-`local/demo-accounts.txt`, או נקבעות מראש ב-`.env`. שני הקבצים אינם ב-Git.

## 8. API

קלט ופלט נבדקים ב-Zod. שגיאות: 400 קלט, 401 לא מחובר, 403 או 404 אין הרשאה, 409 התנגשות, 429 מכסה, 502 ה-AI נכשל, 503 המערכת אינה זמינה. ההודעות בעברית.

| תחום | פעולות |
|---|---|
| auth | signup, login, logout, me |
| admin | users-list, user-create, user-block, user-unblock, password-reset |
| tasks | save, complete, delete, restore, search, subtasks, recurring (יצירה), recurrence (קריאה), recurrence/future, recurrence/stop |
| postpone | today (כמה נדחו היום), suggest, שמירה, undo |
| days | copy |
| plans | קריאה ליום, יצירה, morning, :id/approve, :id/reject; וגם GET top |
| calendar | GET calendar?from&to (אירועים, משימות משובצות ופעמים עתידיות של משימות חוזרות), events/:id, events/save, events/:id/delete, GET/PUT availability. גרירת משימה משתמשת ב-tasks/save |
| google | מצב, available, connect, link, login, callback, refresh, disconnect, unlink |
| notes | search, save, :id/delete, :id/restore, :id/task |
| ai | status, extract, tasks/:id/steps/ask; בהמשך weekly-summary |
| brain-dumps | רשימה, קריאה, :id/approve, מחיקה של אחת או של הכול |
| mood | save, history, delete |
| groups | create, invite, invite-cancel, join, leave, assignment-set, assignment-respond |
| events | זרם SSE של שינויים |

## 9. כללים עסקיים

- **דחייה:** משווים את היום המקומי של ״מתי״ לפני ואחרי. יום מאוחר יותר, או מעבר ל״ללא מועד״, הוא דחייה. שינוי שעה באותו יום אינו דחייה. הכלל חל גם על עריכה ידנית וגרירה. מהדחייה הרביעית ביום נדרש אישור נוסף. שתי דחיות של אותה משימה מביאות הצעה לפירוק. טריגר על `task_history` מחליט אם שינוי הוא דחייה, ולכן כל הדרכים נספרות באותו כלל. אישור תכנון אינו נספר.
- **שכפול יום:** תצוגה מקדימה, ואז יצירה בטרנזקציה אחת. בלי היסטוריה, אירועים, משימות משותפות או מועד אחרון.
- **תזכורת:** הדפדפן בודק פריטים קרובים כשהאפליקציה פתוחה, ומציג הודעה אחת לכל פריט, 15 דקות מראש.
- **התקדמות:** `progress_tasks` מחשבת מהמשימות ומ-`task_history`, כך שמשימה שנדחתה נשארת בחישוב.
- **רצף:** הימים הפעילים נשמרים ב-`active_days` דרך triggers, ולא נמחקים עם משימה שנוקתה מהסל. לכן השיא נשמר.
- **סיכום שבועי:** `weekly_summaries`, אחד לכל שבוע. השרת בודק כל משפט של ה-AI מול המספרים (`checkSummary`).
- **תזכורת:** הדפדפן מודד את הזמן לפי שעון השרת, ומבקש מ-`reminder_claim` רשות להציג. שורה ייחודית ב-`reminders` לכל פריט ושעה מבטיחה הופעה אחת.
- **משימה משותפת:** `shared_tasks` היא המקור. למי שלקח אותה יש עותק ב-`tasks` עם `shared_task_id`, ו-triggers שומרים על שם, מועד, סטטוס ומחיקה זהים.
- **צבעים, לשון פנייה ומצב כהה:** לפי design.md. טקסט שתלוי בלשון פנייה נשמר במקום אחד, בשלוש צורות.

## 10. AI

1. השרת בודק זהות, העדפת AI ותקרת עלות, ושומר הזמנת עלות לפני הקריאה.
2. נשלח רק המידע הנחוץ, עם הוראות קבועות ומבנה פלט מחייב.
3. הפלט נבדק ב-Zod ובכללים קבועים: מזהים קיימים, זמינות, התנגשויות ומועדים.
4. ההצעה נשמרת בנפרד. המשימות אינן משתנות.
5. באישור נבדקות שוב הגרסאות וההרשאות, ורק מה שנבחר נשמר.

- טקסט של משתמש הוא מידע, לא הוראה. ל-AI אין גישה למסד הנתונים או לכלים.
- תכנון מקבל משימות רלוונטיות, חלונות תפוסים בלי כותרות, ואת דיווח מצב הרוח האחרון של אותו יום, אם יש.
- דירוג התחלתי ל-Top 3, ניתן לכוונון: מועד אחרון 40%, דחיפות 30%, דחיות 15%, משימה משותפת שאושרה 10%, איזון תחומים 5%. מצב רוח ועומס משפיעים על כמות המשימות ביום ועל התאמת השעות, לא על חשיבות המשימה.
- ה-AI בוחר, מסביר ומעריך משך. השרת הוא שמשבץ: שעה תפוסה או מחוץ לזמינות מוחלפת בזמן פנוי, ומשימה שאינה ברשימה נמחקת. בלי תשובה מה-AI, אותם כללים בונים הצעה לבד.
- הצעת תכנון פגה אחרי 30 דקות. הצעות מפריקה אינן פגות, כי הן רק מוסיפות פריטים חדשים.
- **פריקה:** השרת מסיר הצעה שהציטוט שלה אינו נמצא בטקסט, תאריך שעבר, קטגוריה שאינה קיימת וכפילות בתוך הרשימה. משימה פתוחה עם שם דומה מסומנת ככפולה לפי כללים קבועים, ואינה מסומנת לשמירה. שמות המשימות הקיימות אינם נשלחים ל-AI.
- **תקרה: 5 דולר בחודש לכל המערכת**, נאכפת בשרת. בהגעה לתקרה מוצג הסבר, והניהול הידני ממשיך.
- **ספק:** Gemini, במסלול החינמי. הדגמים לפי הסדר: `gemini-3.8-flash`, ואם הוא עמוס או שהמכסה נגמרה, `gemini-3.5-flash-lite`. אפשר לשנות ב-`AI_MODELS`.
- מחירים שנבדקו ב-26.12.2026, למיליון אסימונים (קלט/פלט): 3.8 Flash ‏1.50$/7.50$ מ-1.1.2027, ‏3.5 Flash-Lite ‏0.30$/2.50$. במסלול החינמי אין חיוב, אבל השרת סופר כאילו יש, ולכן התקרה מחמירה.
- במסלול החינמי Google רשאית להשתמש בטקסט לשיפור מוצריה. לכן כותבים בו נתוני דמה בלבד.
- [פתוח] איכות ההצעות בעברית מול Gemini האמיתי נבדקת אחרי חיבור מפתח.

## 11. Google

- **יומן, קריאה בלבד:** מבקשים מ-Google הרשאת קריאה בלבד. השרת מושך אירועים בכניסה ליומן, ברענון ידני ובמרווחים קבועים כשהאפליקציה פתוחה. אין webhook, כי Google אינה יכולה לפנות למחשב מקומי.
- ההרשאה היא `calendar.events.readonly`. השרת מבקש מ-Google לכל היותר פעם ב-4 דקות לכל משתמש, חוץ מרענון ידני. האירועים הישנים נשארים עד שהגיעו חדשים, וכשל נרשם ומוצג.
- אסימון החיבור נשמר מוצפן (AES-256-GCM), והמפתח נגזר מה-Client secret, כך שאין סוד שלישי לשמור. החלפת ה-secret מחייבת התחברות מחדש. ניתוק מבטל את האסימון ומסיר את אירועי Google מהתצוגה.
- אירועים חוזרים, יום שלם ואזורי זמן נקראים כפי ש-Google מחזירה אותם.
- **כניסה עם Google** משתמשת באותו פרויקט Google, בהרשאת זהות בלבד. היא נפרדת מחיבור היומן, ומופעלת רק מתוך חשבון מחובר.
- הדרך ל-Google וחזרה מוגנת ב-state, nonce ו-PKCE, ששמורים בעוגייה מוצפנת ל-10 דקות. כל הפנייה ל-Google נמצאת בקובץ אחד, `server/google/client.ts`.
- במצב בדיקה (Testing) של Google, הרשאת היומן פגה אחרי 7 ימים. לפני ההצגה מתחברים מחדש.

## 12. שיתוף בזמן אמת

- שינוי ברשימה משותפת שולח NOTIFY עם מזהה הקבוצה והגרסה בלבד. השרת מעביר אותו ב-SSE רק למי שחבר בקבוצה באותו רגע, והדפדפן טוען מחדש.
- אחרי ניתוק, הדפדפן מתחבר לבד וטוען הכול מחדש.
- קישור הזמנה כולל אסימון אקראי חד-פעמי, תקף 7 ימים, ורק הגיבוב שלו נשמר. ההצטרפות דורשת חשבון מחובר.
- עזיבה מבטלת חברות ומעבירה את המשימות הפתוחות לחבר הבא לפי `joined_at`, בטרנזקציה אחת. הוא מקבל עותק חדש, בלי התכנון של העוזב. קבוצה ללא חברים נסגרת.

## 13. אבטחה

- סודות נמצאים רק ב-`.env` ובתיקייה `local`, שאינם נכנסים ל-Git. מפתח ה-AI נמצא ב-`local/ai-key.txt`, פרטי Google ב-`local/google.txt`, ושניהם נשארים בשרת. `.env.example` מכיל שמות בלבד.
- Content-Security-Policy, ללא הצגת HTML של משתמשים, והגבלת קצב להתחברות ול-AI.
- יומני השרת אינם כוללים טקסט של משימות, פריקות, סיסמאות או אסימונים.
- גיבוי: פקודה אחת ששומרת עותק של מסד הנתונים לקובץ, ופקודה שמשחזרת אותו. מגבים לפני כל שלב ולפני ההצגה.
- ניסיונות כניסה וקריאות ל-AI נספרים במסד (`private.attempts`), לפני הפעולה עצמה, כי באתר יכולים לפעול כמה שרתים במקביל.
- באתר בלבד: HTTPS ו-HSTS, עוגיית `Secure`, הרשמה סגורה, והגבלת כניסה גם לפי כתובת IP. פתיחה למשתמשים אמיתיים דורשת בדיקת אבטחה נפרדת.

## 14. הרצה והגדרות

הפעלה: Docker Desktop פתוח, ואז `docker compose up -d --build --wait`. המדריך המלא ב-`docs/running.md`. האפליקציה בכתובת `http://localhost:3000`. השרת מריץ migrations לבד בהפעלה.

| משתנה | שימוש |
|---|---|
| DATABASE_URL, POSTGRES_PASSWORD | מסד הנתונים. יש ערך מקומי קבוע, כי המסד אינו נגיש מחוץ ל-Docker |
| DEMO_PASSWORD, ADMIN_PASSWORD | חשבונות ההדגמה, לא חובה |
| AI_MODELS, AI_MONTHLY_BUDGET_USD | AI, לא חובה. המפתח עצמו בקובץ `local/ai-key.txt` |
| GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET | Google, לא חובה. במחשב הם בקובץ `local/google.txt` (docs/google.md) |

הקוד עובר דרך Pull Request ב-GitHub, והבדיקות רצות ב-GitHub Actions.

### 14.1 אתר ההדגמה ב-Vercel

המדריך: `docs/vercel.md`. `server/online.ts` קובע לפי המשתנה `VERCEL` באיזה מקום הקוד רץ.

- `npm run build:vercel` בונה את המסכים, אורז את השרת לפונקציה אחת (`server/vercel.ts`) וכותב את `.vercel/output` בפורמט Build Output. Vercel מגישה את המסכים, ורק `/api` מגיע לשרת.
- עדכון המסד ויצירת חשבונות ההדגמה נעשים בזמן הבנייה, ורק ב-Production. סיסמה חסרה או חלשה עוצרת את הבנייה.
- המסד הוא Neon, דרך מאגר חיבורים. בעל המסד שם אינו superuser, ולכן ה-migration מעניק לו במפורש את התפקיד `authenticated`.
- אין שרת שפועל תמיד, ולכן הניקוי היומי רץ בכל פעם ששרת עולה.
- רק הענף `main` נפרס (`vercel.json`).
- `npm run test:online` בונה את הגרסה הזאת ובודק אותה מול מסד שבעליו אינו superuser.
- סעיף 12: באתר אין SSE. כשהמסך פתוח, הדפדפן של מי שחבר בקבוצה שואל כל 20 שניות את `/api/live/stamp`, וטוען מחדש רק כשהחתימה השתנתה.

## 15. בדיקות

| תחום | מה נבדק |
|---|---|
| התחברות ומנהל | סיסמה שגויה, משתמש חסום, משתמש רגיל שפונה לפעולות ניהול, מנהל שמנסה לקרוא תוכן |
| משימות | שם בלבד, חיפוש, מחיקה ושחזור, חזרתיות, 31 בחודש, עריכה מקבילה |
| יומן | יום שלם, חצות, שעון קיץ, התנגשות, גרירה וחלופה |
| Google | הרשאה שפגה, ניתוק, אירוע חוזר, אין כתיבה |
| AI | עברית, עמימות, פלט לא תקין, prompt injection, תקרה, אישור חלקי, הצעה ישנה |
| מחרכך | דחייה רביעית, אותו יום, דחייה מרובה, ביטול, חצות |
| שיתוף | שני חשבונות ושלישי, קישור שנוצל, עזיבה, לקיחה לעצמי, חיבור מחדש |
| מצב רוח והתקדמות | פרטיות, דילוג, יום חדש, תקופה ריקה, רצף |
| תצוגה | מצב כהה, מקלדת, קורא מסך, ניגודיות, RTL, שלוש לשונות פנייה |

בדיקות ההרשאות רצות בזהות של משתמשים שונים, ולא כבעל המסד. AI ו-Google מדומים בבדיקות האוטומטיות, ונבדקים ידנית מול השירות האמיתי.

## 16. מעבר מ-Supabase (נעשה בשלב 1)

| נשאר | משתנה | יורד |
|---|---|---|
| מסכים, `shared/`, טבלאות, RLS ופונקציות SQL | קובצי ההתחברות, קובצי ה-`api.ts`, `src/lib/supabase.ts`, שרת הבדיקות המדומה, CI | `@supabase/supabase-js`, `wrangler.jsonc`, סביבת Supabase בענן |

אין מידע אמיתי להעביר. פרויקט Supabase והאתר ב-Cloudflare אינם נמחקים בלי אישור של שירה.

## 17. מיתוג ומסך אודות

מסך אודות הוא סטטי. הגרסה מגיעה מנתוני ה-build. הלוגו הוא `public/logo.png`, עם טקסט חלופי בעברית ובלי עיוות. Varela Round נטען מקומית, עם Arial כחלופה.
