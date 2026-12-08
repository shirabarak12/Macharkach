# architecture.md — מחרכך

**גרסה 1.1 | 02.12.2026 | בסיס: PRD.md v1.2 וה-Technology Stack המאושר**

מסמך תכנון טכני לבנייה באמצעות Claude Code. אינו קוד שבוצע או תשתית שנבדקה. דרישות המוצר נשארות ב-PRD; מסמך זה מגדיר את מימושן. [החלטה טכנית] מציינת בחירה משלימה שנעשתה במסגרת הסמכות שניתנה בהנחיות המרצה; [פתוח] מציין תנאי שיש לאמת. אין במסמך אבני דרך, משימות פיתוח או לוחות זמנים. Core, Smart ו-Plus הם גבולות גרסאות כפי שאושרו ב-PRD, לא תוכנית עבודה.

## 1. עקרונות וגבולות

PWA בעברית RTL, Mobile First, רספונסיבית, עבור בטא של 10–30 בוגרים. שלושת תרחישי הליבה: פריקת מחשבות, תכנון יום, ריכוז משימות ויומן; שיתוף הוא חלק מ-Core. מקור האמת הוא PostgreSQL. אין AI אוטונומי, צ'אט פתוח, ייעוץ מקצועי, ניהול מטרות, סליקה או אינטגרציות מוצר מלבד Google Calendar. אין צורך בשרת עצמאי. המערכת ממשיכה לעבוד ידנית בכשל AI. אין לחשוף יכולת שלא מומשה באמצעות כפתור פעיל לכאורה.

## 2. Technology Stack

| שכבה | טכנולוגיה | אחריות |
|---|---|---|
| Client | React, TypeScript, Vite | SPA, strict TypeScript, build סטטי |
| UI | Tailwind CSS, shadcn/ui, Lucide | רכיבים נגישים, RTL, משתני עיצוב מתוך style-guide.html |
| Navigation | React Router | מסכים ונתיבים מוגנים |
| State | TanStack Query, React state | מטמון שרת, invalidation, מצב טופס מקומי |
| Forms | React Hook Form, Zod | אימות קלט ופלט; אימות חוזר בשרת |
| Calendar | FullCalendar Standard, date-fns | יום/שבוע/חודש, גרירה וחלופה נגישה |
| Backend | Supabase Edge Functions, PostgreSQL RPC | לוגיקה רגישה, טרנזקציות ואינטגרציות |
| DB | Supabase PostgreSQL | נתונים רלציוניים, RLS, constraints |
| Auth | Supabase Auth | Google login, email/password, reset |
| Realtime | Supabase Realtime | עדכון רשימות משותפות |
| Storage | Supabase Storage | אחסון פרטי זמני רק אם נדרש לתמלול |
| AI | OpenAI API | פלט מובנה, חילוץ, תכנון, תמלול ב-Smart |
| Integration | Google Calendar API | OAuth נפרד וסנכרון דו-כיווני |
| PWA | vite-plugin-pwa, Workbox | manifest, app shell, service worker |
| Offline (Plus) | Dexie.js / IndexedDB | מטמון פרטי ותור פעולות |
| Push (Smart) | Web Push + VAPID | תזכורות בכפוף להרשאה |
| Analytics UI | Recharts | התקדמות ב-Smart |
| Hosting | Cloudflare Pages | HTTPS, SPA, deploy מ-GitHub |
| Quality | Vitest, Playwright | בדיקות יחידה ו-E2E |
| Development | GitHub, Claude Code | ניהול גרסאות וסיוע בכתיבת קוד |

[החלטה טכנית] גרסאות יציבות ותואמות יינעלו ב-lockfile; אין להמציא מספרי גרסאות. מודל GPT-6 Luna הוצע במחקר כמועמד בלבד: מזהה API, זמינות, מחיר ותמיכה בפלט מובנה ובעברית טעונים אימות מול חשבון הספק; `OPENAI_MODEL` ניתן להגדרה ללא שינוי לוגיקה. אין להניח שמנוי ChatGPT או Claude Code מכסה API. תמלול דורש מודל נפרד מאומת. ספריות עתידיות נטענות רק כשנדרשות.

## 3. מבנה מערכת וגבולות אמון

```mermaid
flowchart TD
 U[Browser / PWA] --> C[Cloudflare Pages: React SPA]
 C --> A[Supabase Auth]
 C --> D[PostgREST / RPC with JWT and RLS]
 C --> F[Edge Functions with verified JWT]
 D --> P[(PostgreSQL)]
 F --> P
 P --> R[Realtime authorized channels]
 R --> C
 F --> O[OpenAI API]
 F --> G[Google Calendar API]
 G --> W[Google webhook / sync worker]
 W --> P
 P --> J[Scheduled jobs / outbox]
 J --> F
 F --> N[Web Push Smart]
 C --> L[IndexedDB Plus]
```

הלקוח אינו מהימן. מפתח publishable של Supabase ציבורי בכוונה; RLS חובה. סודות AI, OAuth, VAPID private key ו-service role לעולם לא בלקוח. קריאות רגילות דרך SDK עם JWT; פעולות מרובות ישויות דרך RPC טרנזקציוני; קריאות חיצוניות דרך Edge Functions. worker משתמש בהרשאות מוגבלות ככל האפשר; service role עוקף RLS ולכן אינו משמש כתחליף לבדיקת הרשאה. Google/OpenAI אינם מקבלים JWT של המשתמש. כל פעולה חיצונית נשמרת ב-outbox עם סטטוס אמיתי, ולא כחלק מטרנזקציה ארוכה מול ספק.

## 4. מבנה מאגר קוד [החלטה טכנית]

```text
/
  PRD.md
  architecture.md
  wireframes.png
  style-guide.html
  mockups.png
  design.md
  milestones.md
  src/
    app/                 # router, providers, auth guards
    components/ui/       # shadcn primitives
    features/            # auth, home, tasks, calendar, brain-dump,
                         # planning, postpone, templates, groups,
                         # notifications, mood, progress, settings, about
    lib/                 # supabase client, query keys, dates, errors
    domain/              # pure scheduling and validation rules
    styles/              # tokens, RTL, global CSS
    pwa/                 # service worker integration
  shared/                # Zod contracts, types, pure rules shared with server
  supabase/
    migrations/          # schema, policies, functions, indexes
    functions/           # authenticated endpoints and workers
    tests/               # database/RLS tests
  tests/e2e/
  public/                # icons, manifest assets
  .env.example           # placeholders only
  package.json
  package-lock.json
```

אין לשכפל כללי דחייה או תכנון בין הלקוח לשרת; מודול טהור משותף ככל שמתאים ל-Deno ול-Vite, אך השרת הוא הסמכות. טיפוסי DB נוצרים מהסכמה. הפרדת רכיב תצוגה, hook, service ו-domain. אין שימוש ב-any כברירת מחדל.

## 5. מסכים ונתיבים

| PRD | Route מוצע | מודול / גרסה |
|---|---|---|
| S01 | /auth, /auth/reset, /auth/callback | Auth Core |
| S02 | /onboarding | Core; ניתן לדלג מלבד הסכמות |
| S03 | / | Dashboard Core; רכיבי Smart מותנים |
| S04 | /tasks | Tasks Core; חיפוש, סינון, סל מחזור |
| S05 | /tasks/:id, /tasks/new | Task editor Core |
| S06 | /calendar | Calendar Core |
| S07 | /brain-dump | Core טקסט ופתקים; קול Smart |
| S08 | /planning | AI Core; התאמת מצב רוח Smart |
| S09 | /tasks/:id/postpone | Core; גם modal לפעולה מרובה |
| S10 | /templates | Core |
| S11 | /groups | Core |
| S12 | /groups/:id/lists/:listId | Core |
| S13 | /mood | Smart |
| S14 | /progress | Smart |
| S15 | /notifications | עדכוני שיתוף Core; תזכורות Smart |
| S16 | /settings | Core; dark mode Plus |
| S17 | /settings/about | Core; תוכן סטטי |

Guard בנתיב הוא UX בלבד, לא הרשאה. אחרי התחברות טוענים profile/preferences; לאחר יציאה מנקים Query cache ונתונים מקומיים. בית: ברכה והשראה, פעולת תכנון, Top 3, לו״ז, פעולות מהירות, יתר משימות ושיתוף בהמשך גלילה. רכיבי מצב רוח והתקדמות רק ב-Smart. `lang=he`, `dir=rtl`, CSS logical properties, focus management, labels, keyboard, reduced motion, הגדלת טקסט. FullCalendar locale he ו-RTL, בדיקת תמיכה באזורי זמן; אם נדרשת ספריית timezone נוספת יש לאמת התאמה ורישיון. אין לגרור כדרך היחידה לשינוי. צבעי קטגוריה אינם סימן יחיד. Wireframes הם המחשה; PRD גובר על טקסט שגוי או רכיב לא מאושר בתמונה.

## 6. סכמת מידע לוגית-פיזית [החלטה טכנית]

כל PK מסוג UUID אלא אם צוין; `created_at`, `updated_at` מסוג timestamptz; ישויות משתנות כוללות `version bigint` עולה. FK עם מדיניות מחיקה מפורשת; אין cascade ממחיקת משתמש אל משימות קבוצתיות. `auth.users` מנוהלת ב-Supabase. שדות חובה מסומנים !; יתר השדות nullable לפי ההקשר. מזהי משתמש אינם כתובות מייל. טבלאות פנימיות וסודות ב-schema פרטי שאינו חשוף ב-PostgREST.

| טבלה | שדות עיקריים וקשרים |
|---|---|
| profiles | id PK/FK auth.users, display_name, onboarding_done, adult_confirmed_at, terms_version, privacy_version |
| preferences | user_id PK, timezone IANA!, ai_enabled, proactive_enabled, challenge, notification_settings jsonb, quiet_hours, theme |
| availability | id, user_id!, weekday 0–6, start_local, end_local, kind available/break; בדיקת חפיפה |
| categories | id, user_id!, name!, color, icon, archived_at; unique name normalized per user |
| groups | id, name!, membership_revision, deleted_at |
| memberships | group_id + user_id PK, joined_at, state; כולם שווים |
| shared_lists | id, group_id!, name!, deleted_at |
| invitations | id, group_id!, inviter_id, token_hash unique, target_email_hash optional, expires_at, consumed_at, revoked_at |
| group_actions | id, group_id!, kind remove_member/delete_group, target_user_id, membership_revision, expires_at, state |
| group_votes | action_id + voter_id PK, approved, voted_at |
| tasks | id, owner_id nullable, list_id nullable, title!, description, category_id, status, urgency, importance, due_date, due_at, scheduled_start, scheduled_end, duration_minutes, timezone, parent_id, recurrence_id, occurrence_key, completed_at, deleted_at, created_by nullable, version |
| task_dependencies | task_id + prerequisite_id PK; ללא מעגלים וללא מעבר גבול הרשאה |
| recurrence_rules | id, scope, frequency, interval, weekdays, until_date, timezone, anchor_local; version |
| assignments | id, task_id!, assignee_id!, assigned_by, state pending/accepted/declined/cancelled, responded_at; לכל היותר הקצאה פעילה אחת למשימה |
| personal_task_slots | id, task_id!, user_id!, start_at, end_at, timezone, version; שיבוץ פרטי למשימה משותפת מאושרת |
| comments | id, task_id!, author_id nullable, body!, deleted_at |
| calendar_events | id, user_id!, title, start_at/end_at או start_date/end_date_exclusive, timezone, source local/google, writable, recurrence metadata, deleted_at, version |
| calendar_connections | id, user_id!, provider_account_id, state, scopes, selected_calendar_ids, last_sync_at; ללא אסימונים חשופים |
| private.oauth_tokens | connection_id PK, encrypted_refresh_token, encrypted_access_token optional, expires_at, key_version |
| calendar_links | id, connection_id!, calendar_id!, google_event_id!, event_id או task_id או personal_slot_id, etag, last_synced_snapshot, sync_state; unique external identity |
| private.calendar_sync_state | connection_id + calendar_id PK, sync_token, channel_id, resource_id, channel_secret_hash, channel_expiry |
| private.sync_jobs | id, operation_id unique, connection_id, entity_id, expected_version, operation, attempts, next_attempt_at, state, error_code |
| sync_conflicts | id, user_id!, link_id!, local_snapshot, remote_snapshot, state, resolved_at |
| brain_dumps | id, user_id!, source_text, state draft/analyzed/approved, deleted_at |
| notes | id, user_id!, dump_id nullable, body!, deleted_at, version |
| ai_proposals | id, user_id!, kind, payload jsonb, base_versions jsonb, state, expires_at, approved_at, model_id, schema_version |
| templates | id, user_id!, name!, version, deleted_at |
| template_items | id, template_id!, title!, description, category_id, duration, relative_day, local_time, due_rule, source_task_id nullable |
| mood_checks | id, user_id!, mood 1–5, overload 1–5, recorded_at; Smart |
| notifications | id, user_id!, type, entity_id, safe_payload, read_at, dedupe_key unique per user |
| reminders | id, user_id!, entity_id, kind, fire_at, state, revision; Smart |
| private.push_subscriptions | id, user_id!, endpoint, p256dh, auth_secret, revoked_at; Smart |
| task_history | id, task_id nullable, actor_id nullable, event_type, old_schedule, new_schedule, local_day, operation_id, reversed_at |
| activity_events | id, user_id!, kind, local_day, entity_id nullable, operation_id; ללא תוכן גולמי |
| private.ai_usage | id, user_id, request_id unique, model, input_tokens, output_tokens, reserved_cost, actual_cost, state |
| private.idempotency | user_id + operation_id PK, action, payload_hash, result_ref, expires_at |
| inspiration_messages | id, text!, active; מאגר מאושר מראש |

### 6.1 אילוצים, אינדקסים ומחיקה

- tasks: בדיוק אחד owner_id או list_id; title trimmed nonempty; duration חיובי; end > start; due_date (יום שלם) ו-due_at אינם שניהם מלאים. משימה משותפת אינה מכילה שיבוץ אישי; personal_task_slots נפרדת. קטגוריה פרטית אינה נחשפת לקבוצה; תצוגת קטגוריה אישית לשיתוף באמצעות מיפוי פרטי אם נדרש. תת-משימה ותלות באותו scope בלבד; בדיקת מעגל באמצעות recursive CTE ב-RPC עם נעילה מתאימה. קטגוריות ברירת מחדל הן 12 הקטגוריות שב-PRD; מחיקה מעבירה לכללי או משאירה ללא קטגוריה לאחר אישור.
- אינדקסים: tasks(owner_id,status,scheduled_start), tasks(list_id,status), tasks(owner_id,due_at), memberships(user_id,group_id), calendar_events(user_id,start_at), notifications(user_id,read_at), task_history(actor_id,local_day), sync_jobs(state,next_attempt_at), reminders(state,fire_at). partial indexes לנתונים לא מחוקים; אינדקסים לכל FK שמשמש RLS. חיפוש עברית באמצעות ILIKE escaped ו-pg_trgm אם זמין; pagination עם cursor יציב.
- מחיקה רכה למשימות ופתקים ל-30 יום לפי PRD, שחזור בהרשאה תקפה, purge מבוקר לאחר התקופה. שחזור אינו מחזיר הקצאה או אירוע חיצוני ללא אישור. תבניות שנמחקו אינן מוחקות מופעים. מדיניות שמירת שאר הישויות וגיבויים פתוחה; אין לקבוע הבטחת מחיקה אצל ספק חיצוני ללא בדיקה.
- כל פעולת כתיבה קריטית משתמשת ב-expected_version וב-operation_id. נעילה טרנזקציונית של רשומות רלוונטיות, increment version, history ואירוע outbox באותה טרנזקציה. שימוש חוזר במזהה עם payload שונה נדחה. אין דריסה שקטה.

## 7. הרשאות ואימות

| ישות | קריאה | כתיבה |
|---|---|---|
| פרופיל והעדפות | בעלים; לחבר קבוצה רק projection של שם תצוגה | בעלים |
| משימות פרטיות, יומן, פתקים, פריקות, מצב רוח, תבניות | בעלים בלבד | בעלים בלבד |
| קבוצות ורשימות | חברות פעילה | חברים שווים, פעולות רגישות דרך RPC |
| משימות משותפות והערות | חברי הקבוצה בלבד | חברים שווים; עריכת הערה עצמית [החלטה טכנית] |
| הקצאות | חברי הקבוצה | חבר מקצה; רק המקבל מאשר/דוחה |
| שיבוץ אישי למשימה משותפת | המשתמש בלבד | המשתמש בלבד, חברות והקצאה מאושרת |
| התראות והצעות AI | בעלים בלבד | יצירה בשרת; קריאה/אישור לפי פעולה |
| סודות, usage, outbox | אין גישה ישירה מהלקוח | worker/שרת בלבד |

RLS מופעלת לכל טבלה חשופה; policies נפרדות SELECT/INSERT/UPDATE/DELETE עם USING ו-WITH CHECK. אין UPDATE ישיר לשדות בעלות, חברות, סטטוס הצעה, הקצאה או קישור חיצוני. helper לבדיקת חברות עם search_path קבוע, הרשאות execute מצומצמות והימנעות מרקורסיה ב-RLS; security definer רק כשנדרש, בדיקת auth.uid() מפורשת. views עם security_invoker או RPC שמחזיר שדות מורשים בלבד. Realtime משתמש בערוצים פרטיים והרשאות; עם שינוי חברות מבטלים subscription, מנקים cache ומבצעים refetch. אין לשדר תוכן אישי בערוץ קבוצתי. אירועי שינוי מכילים מזהה/גרסה מינימליים; אין להסתמך על payload מחיקה של Realtime לצורך אבטחה.

Auth: Supabase Google OAuth ו-email/password; אימות מייל, איפוס סיסמה, הודעות כלליות למניעת enumeration. הסכמת 18+ ותנאים נרשמות בגרסה ותאריך. OAuth login אינו הרשאה ליומן; חיבור Calendar הוא consent נפרד. PKCE/state, redirect allowlist, HTTPS. JWT נבדק בשרת כולל תוקף וזהות; אין לקבל user_id מהגוף כסמכות. [פתוח] SMTP מתאים לבטא, deliverability, הגבלות מסלול חינמי. יציאה מבטלת סשן מקומי ומנקה cache; מחיקת חשבון דורשת אימות מחודש, ביטול גישה מיידי וטיפול אסינכרוני בנתונים.

## 8. חוזי API ופעולות

[החלטה טכנית] פעולות CRUD פשוטות דרך Supabase SDK בכפוף ל-RLS; פעולות להלן הן חוזים לוגיים של Edge Functions או RPC, לא נתיבים שכבר קיימים. קלט ופלט Zod; UUID, אורכי טקסט, enums, תאריכים, הרשאות ומגבלות batch מאומתים בשרת. envelope: `{data, requestId}` או `{error:{code,message,retryable,details},requestId}`. שגיאות 400 validation, 401 auth, 403 forbidden (או 404 למניעת חשיפה), 409 conflict/stale, 429 quota, 503 provider unavailable. הודעות בעברית ללא stack trace. כל mutation מקבלת operationId וגרסאות לפי צורך.

| פעולה | קלט עיקרי | פלט / תנאי |
|---|---|---|
| task-save / task-complete / task-delete / task-restore | id, fields, expectedVersion | task/version; היסטוריה, הרשאה |
| task-recurrence / dependency-set | rule / prerequisite IDs | מופעים או תלות תקינים |
| postpone-preview | taskIds, target | warnings, dailyCount, versions |
| postpone-apply / postpone-undo | preview, confirmation, operationId | applied IDs, count, versions |
| template-preview / template-apply | source, target, selected items, preserveTimes | הצעה ואז יצירה אטומית |
| group-create / invite-create / invite-accept | name / token | membership/list; token חד-פעמי |
| assignment-set / assignment-respond | taskId, assignee / decision | state, notification |
| group-action-request / vote / leave | groupId, target, revision | state; אכיפה אטומית |
| ai-extract / ai-plan / ai-breakdown | dumpId או day/task IDs | proposal בלבד |
| ai-approve / ai-reject | proposalId, selected/edited items, versions | שמירה רק לאחר אישור |
| calendar-connect / callback / disconnect | OAuth state / code | connection status |
| calendar-sync / calendar-export / conflict-resolve | connection, entity, choice | queued/synced/conflict |
| google-webhook / sync-worker | provider headers / job | אימות, enqueue, no user data response |
| reminder-save / push-register | entity, offset / subscription | Smart, owner only |
| export-data / delete-ai-history / delete-account | scope, reauth לפי צורך | export או job status |

דוגמת בקשת אישור AI: `{ "proposalId":"uuid", "selectedIds":["item-1"], "edits":[], "operationId":"uuid" }`. השרת טוען את ההצעה המקורית, מאמת בעלות, תוקף, שינויים וגרסאות; אין לקבל SQL או פעולות חופשיות מהלקוח. פעולות מקומיות אטומיות; סנכרון חיצוני מדווח בנפרד. Retry אוטומטי רק לפעולות idempotent או לקריאה.

## 9. לוגיקת משימות, דחייה ותבניות

- רק שם חובה. סטטוס not_started/in_progress/completed; דחייה היא אירוע. [החלטה טכנית] urgency/importance סולם 1–3, null נחשב ניטרלי לצורך דירוג בלבד. משך חסר מוצע 30 דקות, לא נשמר כאמת ללא אישור. תאריך יעד נפרד משיבוץ. חיפוש/סינון מצטברים; מצבי ריק ושגיאה.
- חזרתיות: כלל יומי/שבועי/חודשי עם interval, תאריך סיום אופציונלי; מופעים נוצרים בחלון מוגבל לפי צורך, unique(rule_id, occurrence_key). שינוי מופע יחיד או סדרה עתידית; היסטוריה נשמרת. [פתוח] מדיניות יום 31 בחודש: ברירת מחדל מוצעת דילוג על חודש חסר יום, מוצגת למשתמש. תלות לא מושלמת מסומנת וחוסמת שיבוץ מוקדם מהתלות; אין השלמה אוטומטית.
- דחייה: preview מחשב שינוי מאוחר יותר או מעבר ללא מועד, דדליין וסף 3 ביום מקומי. apply נועל מונה משתמש ליום ובודק מחדש גרסאות וסף. רביעית ומעלה מחייבת אישור נוסף, לא חסימה. batch נספר לפי משימות שהשתנו. שינוי ידני מאוחר יותר נספר גם הוא. Undo עם expected_version מחזיר מועד ומסמן history reversed; אם חל שינוי נוסף מציג קונפליקט. דחייה חוזרת מציעה פירוק; [החלטה טכנית] סף הצעה ראשוני שתי דחיות לאותה משימה, configurable.
- תבניות: snapshot פרטי של שדות משימה וזמן יחסי; אין העתקת היסטוריה/סטטוס/אירוע חד-פעמי. preview בודק כפילות, חפיפה, יעד חד-פעמי והקצאה; apply יוצר מזהים חדשים בטרנזקציה. משימה משותפת אינה מוקצית מחדש ללא אישור המקבל. שינוי תבנית לא משפיע על מופעים קיימים.
- השראה: מאגר טקסט מאושר, בחירה יציבה לפי יום מקומי, ללא AI או Push. אין הבטחות או שיפוט.

## 10. AI היברידי

```mermaid
sequenceDiagram
 participant U as User
 participant F as Edge Function
 participant D as Database
 participant M as AI API
 U->>F: Request extraction or planning
 F->>D: Verify identity, consent, quota and allowed context
 F->>M: Minimal data and structured schema
 M-->>F: Candidate output
 F->>F: Validate schema and deterministic constraints
 F->>D: Store proposal, not task changes
 F-->>U: Editable proposal and warnings
 U->>F: Explicit approval with edits
 F->>D: Recheck versions and permissions; atomic apply
 F-->>U: Result or conflict
```

AI אינו מקבל כלי כתיבה, SQL, OAuth tokens או service role. קלט משתמש הוא מידע לא מהימן, לא הוראות מערכת. prompt קבוע מגדיר סיוע ארגוני בלבד, איסור המצאת משימות, ציון אי-ודאות, עברית, ללא אבחון/ייעוץ מקצועי. אין לשלוח היסטוריה מלאה או פרטי אירוע אם מספיק busy interval. פריקה שולחת רק טקסט שנבחר; תכנון שולח משימות מורשות וחלונות זמינות; סיכום שולח מדדים מצטברים. אין מידע פרטי של חברים. יש לסנן logs ולא לשמור raw prompt אצל המוצר לצורכי telemetry.

חוזה חילוץ מוצע: `{schemaVersion:1, tasks:[{id,title,sourceSpan,categorySuggestion,dueDate,scheduledAt,urgency,estimatedMinutes,needsClarification}], notes:[{id,text,sourceSpan}], questions:[{itemId,question}]}`. sourceSpan מצביע על קלט מקור; תאריך יחסי מפוענח לפי timezone ותאריך בקשה. אין להמציא תאריך/קטגוריה קיימת; הצעה מסומנת. כפילות נבדקת מול משימות מורשות לפי שם מנורמל ומועד; לא מוחקים אוטומטית. שמירה חלקית רק לפריטים שנבחרו; כשל אינו מאבד טיוטה. תמלול Smart בהסכמה, ללא שמירת הקלטה גולמית כברירת מחדל.

חוזה תכנון: `{schemaVersion:1, topTaskIds:[], slots:[{taskId,start,end,reason,estimatedDuration}], unscheduled:[{taskId,reason}], warnings:[]}`. IDs חייבים להשתייך לקלט. המודל מציע פירוק/משך/נימוק; scheduler דטרמיניסטי בודק זמינות, חפיפות, תלויות, דדליין, הקצאה מאושרת וגרסאות. אין שיבוץ ללא חלון זמינות מוגדר. [החלטה טכנית] דירוג בסיסי מנורמל: דדליין 30%, דחיפות 20%, חשיבות 20%, דחיות 10%, תלות 10%, שיתוף מאושר 5%, איזון 5%; משך, שגרה ומצב רוח/עומס (Smart) משפיעים על התאמת חלון וקיבולת ולא על ערך האדם. משקלים ניתנים לכוונון; null ניטרלי. מיון יציב לפי מזהה בשוויון; עד שלוש משימות קיימות בלבד. אם אין חלון מתאים, משאירים ללא שיבוץ ומסבירים. אין להזיז אירוע קיים ללא אישור מפורש נפרד.

הצעה כוללת base_versions, snapshot של אילוצים, expiry [החלטה טכנית: 30 דקות], schemaVersion, model_id. בעת אישור בודקים מחדש גם busy intervals שנוספו, לא רק גרסת משימה. הצעה ישנה נדחית עם אפשרות לרענון. אישור אינו ניתן להסקה מלחיצה על ניתוח. הצעות יזומות בתוך האפליקציה לפי הטריגרים ב-FR07, מקובצות עם cooldown; אין Push נוסף. ב-Core טריגרים פשוטים, מצב רוח Smart ודפוסים מורכבים Plus. ניתן לכבות AI והצעות. שגיאת schema, refusal, timeout או quota מחזירה חלופה ידנית; אין retry בלתי מוגבל.

## 11. Google Calendar — סנכרון דו-כיווני

חיבור OAuth נפרד מהתחברות. משתמש בוחר יומנים; הרשאות מינימליות לקריאת רשימת יומנים וקריאה/כתיבה באירועים לפי היכולת, scopes מדויקים יאומתו מול Google. state חד-פעמי קשור למשתמש, PKCE ככל שנתמך, callback בשרת. refresh token מוצפן בשרת עם מפתח נפרד וגרסת מפתח; אין חשיפה ללקוח. refresh עם נעילה לכל connection; invalid_grant מסמן reconnect_required. ניתוק מבטל אסימון אצל Google ככל שניתן, מוחק סודות, מפסיק jobs/channels ומסיר אירועים מיובאים מהתצוגה; אינו מוחק Google או משימות מקומיות.

### 11.1 מנגנון סנכרון

- initial import paginated; שומרים מזהה calendar + event, etag, snapshot, sync token רק אחרי השלמת כל העמודים. incremental sync לפי token ופרמטרים עקביים; 410 Gone מחייב full resync מבוקר ללא מחיקת משימות מקומיות. חלון תצוגה אינו בהכרח חלון סנכרון; אין לשלב פרמטרים שאינם נתמכים עם syncToken.
- [החלטה טכנית] Google watch notifications דרך endpoint HTTPS ציבורי ייעודי; אימות channel ID, resource ID ו-token אקראי, ללא הסתמכות על גוף הודעה. notification רק מעורר pull; חידוש channels לפני תפוגה. polling מתוזמן כגיבוי ובכניסה/רענון ידני, עם נעילה ומכסות. Supabase Cron/pg_cron + invocation מאובטח בכפוף לזמינות. אין להבטיח realtime מיידי מול Google.
- כתיבה מקומית מייצרת outbox. worker קורא גרסה, מבצע insert/update/delete עם etag/If-Match ככל שנתמך, ושומר תשובה. יצירת אירוע משתמשת במזהה חיצוני יציב תואם פורמט Google או מנגנון זיהוי operation כדי למנוע כפילות לאחר timeout. 429/5xx exponential backoff עם jitter; 401 refresh פעם אחת; 403 read-only/permission; 412 conflict. משימה ממתינה מוצגת pending, לא synced.
- pull משווה last_synced_snapshot מול מקומי ומרוחק. אם רק מרוחק השתנה, מעדכן מקומי ללא outbox חוזר. אם רק מקומי השתנה, שולח. אם שניהם השתנו באופן שונה, שומר שתי גרסאות ב-sync_conflicts; המשתמש בוחר, והשרת בודק etag מחדש. שינוי שמקורו ב-sync לא נספר כדחייה יזומה של המשתמש. אין לולאות.

| פעולה | התנהגות לפי PRD |
|---|---|
| משימה מקומית | לא מיוצאת אוטומטית; ייצוא מפורש רק אם מתוזמנת |
| משותפת | רק המקבל לאחר אישור, לשיבוץ האישי שלו, ללא מידע פרטי של אחרים |
| השלמת משימה | אירוע נשאר |
| מחיקת משימה מקושרת | בחירה ניתוק או מחיקת אירוע באישור |
| מחיקת אירוע ב-Google | הסרת מופע מקומי; משימה נשמרת ללא קישור |
| מחיקת אירוע מסונכרן מקומית | אזהרה ואישור למחיקה גם ב-Google |
| אירוע read-only | צפייה בלבד |
| אירוע חוזר | מופע יחיד או סדרה; פעולה לא נתמכת נחסמת עם הסבר |
| ניתוק | Google נשאר ללא שינוי; משימות מקומיות נשמרות |

תאריכים: timestamptz UTC + IANA timezone; all-day date עם end exclusive; דדליין יום שלם אינו מומר לחצות UTC. אירועים חוזרים שומרים timezone מקורי ו-recurringEventId/originalStartTime. יש לבדוק DST בישראל, נסיעות, חצות, סדרות וחריגים. [פתוח] OAuth verification, test users, refresh tokens במצב Testing עשויים לפוג אחרי 7 ימים, scopes ומכסות; תנאי חסימה לבטא אם אין סנכרון אמין. אין להציג חיבור Google כאילו נבדק.

## 12. שיתוף בזמן אמת והרשאות שוויוניות

הזמנה: token אקראי חזק, hash בלבד ב-DB, חד-פעמי, [החלטה טכנית] תוקף 7 ימים; אם מיועדת למייל יש לבדוק מייל מאומת. אין להציג מיילים לחברי קבוצה. קישור הזמנה אינו מעניק גישה לפני קבלה. יצירת קבוצה וחברות ראשונה אטומית. אין מנהל בעל זכויות יתר. חברים מוסיפים, עורכים, מוחקים ומשייכים משימות. הקצאה pending אינה יוצרת שיבוץ אישי; accepted מאפשר שיבוץ; declined מחזיר ללא משויך ומעדכן מקצה. שינוי מקבל מבטל הקצאה קודמת ודורש אישור חדש.

עזיבה עצמית מיידית: מבטלים חברות והקצאות, משאירים משימות לקבוצה, מנתקים קישורי יומן אישיים בלי למחוק Google ללא אישור. הסרת חבר אחר דורשת אישור כל יתר החברים; מחיקת קבוצה דורשת כל חבריה. group_actions שומר snapshot membership_revision; כל vote מאומת, שינוי הרכב מבטל תוקף; פקיעה 7 ימים לפי PRD. RPC נועל group, בודק קולות וההרכב ומבצע אטומית. [החלטה טכנית] קבוצה ריקה בעקבות עזיבה אחרונה עוברת לארכיון ללא גישה, לא מחיקה מיידית; מדיניות purge פתוחה. ביטול שיתוף אישי מסיר עותק משותף רק כאשר קיים מקור פרטי וקשר בעלות מפורש; אין להפקיע משימה קבוצתית. [החלטה טכנית] אם ממומש שיתוף של משימה פרטית קיימת, נשמר private source link בטבלה נפרדת בבעלות המשתמש, והעותק המשותף עצמאי; יש להזהיר לפני הסרתו ולשמור היסטוריה בהתאם למדיניות.

Realtime: subscribe לפי קבוצה מורשית; אירוע שינוי גורם invalidate/refetch; reconnect מבצע refetch מלא; expected_version מונע דריסה. אין לשתף calendar, mood, brain dump, notes, preferences או personal slots. התראות הקצאה והשלמה נוצרות בטרנזקציה עם dedupe key. Core בתוך האפליקציה; Push לשיתוף נשאר פתוח ולכן לא נשלח כברירת מחדל.

## 13. PWA, התראות ו-Offline

Core: manifest עם name, short_name, icons, start_url, display standalone; HTTPS; Workbox app shell ונכסים סטטיים עם cache version. אין cache אוטומטי של תגובות API פרטיות ב-Core. update prompt אינו מוחק טיוטה. offline banner מסביר מגבלות; ניהול ידני בכשל AI כשהשרת זמין. התקנה אינה חובה.

Smart: reminders ארבעת הסוגים שב-PRD בלבד. 15 דקות ברירת מחדל, ניתנת לשינוי; ללא שעה אין תזכורת לפני משימה. worker שולף due reminders עם נעילה/lease, בודק גרסה, העדפות, שעות שקטות ומחיקה, יוצר in-app ומנסה Web Push. payload למסך נעילה כללי ללא כותרת רגישה; VAPID private key בשרת; 404/410 מסיר subscription; retries מוגבלים. הרשאה מפורשת, iOS לפי תמיכה והתקנה למסך הבית. אין מייל לתזכורות. אין הבטחת מסירה; מציגים attempted ולא delivered ללא ראיה. [החלטה טכנית] שעות שקטות דוחות תזכורת לא דחופה עד סוף החלון או מבטלות אם אינה רלוונטית.

Plus: IndexedDB per-user namespace, Dexie tables cachedTasks, cachedEvents, drafts, outbox. operationId, baseVersion, payload, state pending/synced/conflict/failed. בעת חיבור ואפליקציה פעילה replay לפי סדר ותלויות, JWT תקף, הרשאות מחדש, idempotency server. conflict מציג מקומי/שרת; מחיקה בשרת לא משוחזרת אוטומטית; אובדן הרשאה מנקה cache. אין הבטחת background sync כשהאפליקציה סגורה. יציאה מזהירה על pending ומנקה מידע; אין להציג נתוני חשבון קודם. אחסון דפדפן אינו כספת מוצפנת; אין לשמור אסימוני Google, מצב רוח או פריקות גולמיות במטמון offline כברירת מחדל. [פתוח] מדיניות טיוטות פרטיות ומשך cache לפני Plus.

## 14. מצב רוח, מדדים והגדרות

Smart: mood/overload 1–5 אופציונליים, אחרון באותו יום בלבד לתכנון, ללא אנרגיה/אבחון; היסטוריה פרטית ומחיקה. Recharts עם חלופת טבלה. completion rate לפי snapshot משימות שתוכננו לתקופה, כולל דחויות במכנה, ללא מחוקות; category counts ולא זמן בפועל. task_history שומר אירועי תכנון; Undo מוצלח מסומן reversed. streak יום מקומי עם פעולה משמעותית אחת, לא פתיחת מסך; אין הודעות אובדן. weekly AI summary מנתונים מצטברים בלבד. אין מספיק נתונים => empty state.

Core settings: אודות, פרופיל, קטגוריות, קבוצות, Google, AI preferences, מחיקת היסטוריה, ייצוא, מחיקת חשבון, תנאים ופרטיות, דיווח תקלה, התנתקות. Smart notification preferences; Plus dark mode. ייצוא JSON/CSV של נתונים מורשים בלבד; לא כולל סודות או מידע פרטי של אחרים; CSV escaping נגד formula injection. מחיקת AI history אינה מוחקת משימות שאושרו. מחיקת חשבון מבטלת חברות, tokens, subscriptions, sessions ומוחקת/מאנונמת נתונים בהתאם למדיניות; תוכן קבוצתי נשמר לקבוצה עם attribution מינימלי. [פתוח] מדיניות משפטית, תקופות שמירה, גיבויים ומחיקה אצל ספקים.

## 15. אבטחה, פרטיות ותפעול

- HTTPS בכל חיבור, הצפנת אחסון של הספק בכפוף לאימות, הצפנת אסימוני OAuth ברמת יישום עם מפתח מחוץ ל-DB. אין סודות ב-Git, logs, URL או frontend bundle. rotation ותיעוד גישה. Supabase service role רק בשרת.
- CSP מותאם ל-Supabase ו-OAuth, HSTS לפי hosting, frame-ancestors none, referrer policy, CORS allowlist. React escaping; אין dangerouslySetInnerHTML לתוכן משתמש. CSRF/OAuth state, rate limits, validation, מניעת IDOR. הגנה על endpoints ציבוריים של webhook; scheduled jobs עם secret נפרד.
- אין analytics צד שלישי כברירת מחדל. telemetry מינימלי: requestId, action, latency, error code, counts, tokens; ללא טקסט משימה/פריקה, מייל, token או תוכן יומן. מדדי PRD נאספים בשקיפות ובהסכמה לפי הצורך. אין הסקת סיבתיות מבטא קטנה.
- ספק AI: לפני בטא לבדוק תנאי שימוש, retention, training, region, מחיקה והסכמים רלוונטיים. אין להבטיח אפס שמירה. opt-out מכבד כיבוי AI. הצהרה ברורה שהצעות אינן ייעוץ או הבטחה.
- גיבוי: [החלטה טכנית] export מוצפן ומוגבל גישה של DB בהתאם למדיניות, בדיקת restore בסביבה נפרדת; אין להניח גיבוי אוטומטי במסלול Free. אין להעתיק נתוני בטא לסביבת פיתוח. תקופות שמירה וגישה לגיבוי פתוחות.
- תצפיתיות: structured logs מסוננים, health checks, backlog sync, quota usage, error rate, latency. התראות תפעוליות למפתח אינן התראות מוצר. כשל provider אינו משבית CRUD. אין להציג הודעת הצלחה לפני commit או אישור ספק כשנדרש.

## 16. תקציב ומכסות

מסלולי Free של Supabase ו-Cloudflare Pages הם בסיס הבחירה, לא התחייבות למחיר. Google Calendar API כפוף למכסות ולתנאי הספק. עלות AI לפי tokens ומודל, תמלול בנפרד; מחירון המחקר הוא אומדן בלבד. [החלטה טכנית] מכסה התחלתית מוצעת 5 בקשות AI למשתמש ביום, ניתנת להגדרה; תקרה כספית כוללת חייבת להיקבע לפני בטא. אין לחייב משתמשים. שרת שומר reservation אטומית לפני קריאה, בודק מכסה יומית ותקרה כוללת, מגביל input/output, מונע כפילות, מתקן לפי usage בפועל; timeout לא משחרר reservation לפני בירור כדי למנוע חריגה. ספק עשוי לחייב גם בקשה שנכשלה. בהגעה לתקרה, ניהול ידני והסבר שקוף. אין להסתמך על התראת תקציב ספק כ-hard cap. אין להפעיל AI בבטא בלי תקרה מוגדרת.

נוסחת אומדן: users × requests/day × days × ((input_tokens × input_price + output_tokens × output_price)/1,000,000). לפי הנחות המחקר 30×5×30 = 4,500 בקשות בחודש; מחיר אמיתי ומודל טעונים אימות. עלויות נוספות: SMTP, גיבויים, דומיין אופציונלי, Claude Code, תמלול ומסים. מסלול חינמי עשוי להשתנות או להשהות פרויקט. אין להבטיח אפס עלות.

## 17. סביבות, פריסה ותצורה

[החלטה טכנית] local/dev ו-production מופרדים; preview של Cloudflare אינו מקבל סודות production או DB אמיתי. GitHub repository פרטי לפי צורך, branch protection, CI: npm ci, typecheck, lint, Vitest, build, Playwright לפי סביבה. Supabase migrations בגרסאות; אין שינוי schema ידני לא מתועד. בדיקת migration על DB ריק ובנתוני בדיקה, rollback באמצעות migration מתקנת וגיבוי. Cloudflare Pages build `npm run build`, output `dist`, SPA fallback ל-index.html; redirect OAuth allowlist מדויק. Edge Functions נפרסות דרך Supabase CLI; scheduled workers מוגדרים בסביבה המתאימה. אין לפרוס secrets דרך VITE_.

| משתנה | מקום |
|---|---|
| VITE_SUPABASE_URL, VITE_SUPABASE_PUBLISHABLE_KEY | frontend public |
| SUPABASE_SERVICE_ROLE_KEY | server only, מוגבל |
| OPENAI_API_KEY, OPENAI_MODEL, OPENAI_TRANSCRIPTION_MODEL | server only |
| GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_REDIRECT_URI | server config |
| OAUTH_ENCRYPTION_KEY, WEBHOOK_SECRET, WORKER_SECRET | server only |
| AI_DAILY_LIMIT, AI_MONTHLY_BUDGET, AI_MAX_INPUT, AI_MAX_OUTPUT | server config |
| VAPID_PUBLIC_KEY | public Smart |
| VAPID_PRIVATE_KEY, VAPID_SUBJECT | server Smart |
| APP_ORIGIN, FEATURE_FLAGS | config; server authoritative |

אין ערכי סוד אמיתיים במסמך. feature flags לפי גרסה, גם בשרת. אין להפעיל יכולת עתידית באמצעות שינוי client בלבד. בדיקות smoke לאחר deploy; גרסה קודמת של frontend לא מבטיחה תאימות schema ולכן migrations תואמות לאחור ככל האפשר.

## 18. בדיקות וקבלה טכנית

| תחום | בדיקות נדרשות |
|---|---|
| FR01 Auth | Google/email/reset, דילוג onboarding, consent, session expiry |
| FR02–03 Tasks/categories | שם בלבד, חיפוש/סינון, מחיקה/שחזור, recurrence, cycle, גרסה מתנגשת, קטגוריה נמחקת |
| FR04 Home | Top 3 אמיתי, מצב ריק, אין רכיב עתידי פעיל |
| FR05 Calendar | שני כיוונים, duplicate, 410, 412, token expiry, read-only, recurrence, delete/disconnect, DST/all-day |
| FR06–07 AI | חילוץ בעברית, עמימות, כפילות, prompt injection, invalid schema, timeout, quota, אישור חלקי, stale proposal, no write before approval |
| FR08–09 Postpone/templates | דחייה רביעית, batch, undo, midnight, manual postpone, deadline warning, no duplicate copy |
| FR10 Sharing | שני חשבונות + צד שלישי, RLS לכל פעולה, realtime reconnect, invite reuse, decline, leave, vote membership change |
| FR11 Notifications | dedupe, quiet hours, permission denied, reschedule, stale subscription; Smart push |
| FR12–14 Mood/inspiration/progress | פרטיות, optional, latest today, denominator, streak, no judgment |
| FR15 Settings | export isolation, delete history, reauth, revoke, logout cache |
| FR17 About / branding | ניווט וחזרה, לוגו ב-auth ובאודות, טקסט חלופי, קישורים תקינים, Varela Round |
| FR16 Offline | manual fallback Core; replay once, conflict, revoked membership, logout Plus |

Vitest לכללים טהורים; DB tests עם JWT של משתמשים שונים ולא service role בלבד; integration עם ספקים מדומים ובדיקות smoke אמיתיות בחשבונות בדיקה; Playwright לשלושת תרחישי הליבה ולשיתוף; בדיקה ידנית Android/iOS/desktop, RTL, מקלדת, קורא מסך, contrast, reduced motion. יעדי PRD מוצעים: פעולה ידנית עד 2 שניות ברשת תקינה, AI עד 15 שניות עם חיווי; יש למדוד ולא להבטיח. חסימת בטא במקרה של דליפה, אובדן מידע, שינוי AI ללא אישור, כשל סנכרון מהותי או מדיניות פרטיות חסרה.

## 19. החלטות פתוחות והנחות

| נושא | מצב |
|---|---|
| מודל AI | ספק מאושר; מזהה מודל, מחיר, structured output, עברית ותמלול טרם אומתו |
| Google OAuth | scopes, verification, token lifetime, watch quotas, recurrence behavior דורשים בדיקה |
| Supabase | מכסות, Cron, SMTP, גיבויים ו-Realtime authorization דורשים אימות במסלול הנבחר |
| שיתוף Push | לא אושר; ברירת מחדל in-app בלבד |
| פרטיות | retention, מחיקה מגיבויים וספקים, תנאים והסכמות טרם נסגרו |
| תקציב | 5 בקשות ביום הנחה; תקרה כספית לא אושרה |
| היתכנות | Core עדיין שאפתני; אין שינוי היקף מאושר במסמך זה |
| עיצוב | tokens סופיים, שם פריקה ומיקרו-קופי ייקבעו ב-style-guide/design |
| מימוש | סכמות, API, weights, expiry, indexes, route names ופרטי worker הם החלטות תכנון מוצעות, לא תוצאות בדיקה |

לא זוהתה סתירה המחייבת שינוי החלטת מוצר לצורך כתיבת הארכיטקטורה; פרטים פתוחים אינם מוצגים כאילו אושרו. אם בעת מימוש מתגלה סתירה ל-PRD, אין לשנות דרישה בשקט — יש לבקש אישור. אין להציג מסמך זה כהוכחת היתכנות.

## 20. מקורות ויחס למסמכי הפרויקט

- `PRD.md` v1.1 — מקור סמכות לדרישות FR01–FR16, מסכים, גרסאות ומדדי הצלחה.
- `wireframes.png` — מבנה מסכים רעיוני; אינו מחליף PRD.
- דף פרומפטים, מפגש 7, שבעת המסמכים, עמ' 3 — הנחיות למסמך ארכיטקטורה.
- המחקר הטכנולוגי המאושר בשיחה — בחירת Stack. קישורי תיעוד לאימות בעת מימוש: https://supabase.com/docs ; https://developers.google.com/workspace/calendar/api/guides/overview ; https://developers.openai.com/api/docs ; https://developers.cloudflare.com/pages/ ; https://vite.dev/ ; https://fullcalendar.io/docs . קישורים אלה הם נקודות ייחוס, לא טענה שבוצעה בדיקת ספקים נוספת במסמך זה.
- `style-guide.html`, `mockups.png`, `design.md` — מקורות עיצוב עתידיים; `milestones.md` — תוכנית פיתוח נפרדת.


## 21. מיתוג ומסך אודות — עדכון מאושר

S17 הוא רכיב React סטטי תחת Settings, ללא טבלה או API חדשים. גרסה מוצגת ממטא-נתוני build; קישורי תמיכה ופרטיות משתמשים ביעדים המוגדרים במוצר, ללא כתובות מומצאות. הלוגו המאושר הוא תמונה מקומית `public/logo.png` (עותק מהנכס המצורף לחבילת המסמכים); alt בעברית, ללא עיוות יחס ממדים. אייקון PWA ייגזר מהצורות בלבד. Varela Round ייטען מקומית באמצעות חבילת פונט ברישיון מתאים בעת הפיתוח, עם Arial/sans-serif כחלופה; משקל מקורי 400, הדגשה לפי CSS. פונט הפיקסלים מוטמע בתמונת הלוגו בלבד. משתני הצבע והמידות מ-style-guide.html נשארים מקור האמת. אין שינוי ב-Stack או בהרשאות.
