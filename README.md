# מחרכך

פחות לדחות. יותר לחיות.

אפליקציית PWA בעברית לניהול משימות וזמן. הקוד נבנה בשלבים (Milestones) לפי [milestones.md](milestones.md), וכל שלב נכנס דרך Pull Request.

## מסמכי הפרויקט

| קובץ | מה יש בו |
|---|---|
| [PRD.md](PRD.md) | דרישות המוצר (המסמך הקובע) |
| [architecture.md](architecture.md) | תכנון טכני |
| [style-guide.html](style-guide.html) | שפת העיצוב (Cream First) |
| [mockups.html](mockups.html) | מוקאפים |
| [milestones.md](milestones.md) | אבני הדרך ויומן האישורים |
| [docs/setup-accounts.md](docs/setup-accounts.md) | איך מחברים Supabase, Google ו-Cloudflare |

## הרצה במחשב

צריך Node.js 22.

```bash
npm install
cp .env.example .env.local   # ואז למלא את ערכי Supabase
npm run dev                  # http://localhost:5173
```

בלי ערכי Supabase האפליקציה נפתחת, אבל מסך הכניסה מציג שהחיבור לשרת עוד לא הוגדר.

## בדיקות

| פקודה | מה היא בודקת |
|---|---|
| `npm run typecheck` | TypeScript במצב strict |
| `npm run lint` | ESLint |
| `npm test` | בדיקות יחידה (Vitest) לכללים הטהורים |
| `npm run test:db` | migrations על מסד ריק + בדיקות הרשאות (RLS) עם משתמשים שונים. צריך PostgreSQL ו-`DATABASE_URL` |
| `npm run test:e2e` | Playwright במובייל ובמחשב, מול Supabase מדומה |
| `npm run build` | בניית גרסת production ל-`dist` |

כל הבדיקות רצות אוטומטית ב-GitHub Actions על כל PR.

## מבנה התיקיות

לפי architecture.md סעיף 4: `src/` (אפליקציה), `shared/` (כללים טהורים וחוזי Zod), `supabase/migrations` (סכמה והרשאות), `supabase/tests` (בדיקות DB), `tests/e2e` (Playwright), `public/` (לוגו, אייקונים, manifest).
