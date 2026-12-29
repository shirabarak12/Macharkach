# מחרכך

פחות לדחות. יותר לחיות.

מערכת הדגמה בעברית לניהול משימות וזמן, פרויקט גמר. הקוד נבנה בשלבים לפי [milestones.md](milestones.md), וכל שלב נכנס דרך Pull Request.

## מסמכי הפרויקט

| קובץ | מה יש בו |
|---|---|
| [PRD.md](PRD.md) | דרישות המוצר (המסמך הקובע) |
| [architecture.md](architecture.md) | תכנון טכני |
| [design.md](design.md) | איך המערכת נראית ומתנהגת |
| [style-guide.html](style-guide.html) | שפת העיצוב (Cream First) |
| [mockups.html](mockups.html) | מוקאפים מגרסה 1.2, כולל רכיבים שירדו |
| [milestones.md](milestones.md) | אבני הדרך ויומן האישורים |
| [docs/running.md](docs/running.md) | הפעלה, כיבוי, גיבוי ושחזור |
| [docs/google.md](docs/google.md) | חיבור יומן Google וכניסה עם Google |
| [docs/demo.md](docs/demo.md) | תסריט ההצגה ונתוני ההדגמה |
| [docs/open-items.md](docs/open-items.md) | מה ירד ומה עוד לא נבדק |
| [docs/vercel.md](docs/vercel.md) | הגרסה שבאינטרנט, ב-Vercel |

## הפעלה

צריך רק Docker Desktop:

```
docker compose up -d --build --wait
```

ואז http://localhost:3000. הסיסמאות נוצרות בקובץ `local/demo-accounts.txt`. ההסבר המלא: [docs/running.md](docs/running.md).

## פיתוח ובדיקות

צריך Node.js 22 ו-PostgreSQL 16, עם `DATABASE_URL` שמצביע אליו. בדיקות מסד הנתונים ו-Playwright יוצרות לעצמן מסד נפרד.

| פקודה | מה היא עושה |
|---|---|
| `npm start` | מפעילה את השרת, מעדכנת את המסד ויוצרת חשבונות הדגמה |
| `npm run dev` | מסכים שמתעדכנים תוך כדי עריכה, מול השרת הפועל |
| `npm run typecheck`, `npm run lint` | בדיקת קוד |
| `npm test` | בדיקות יחידה |
| `npm run test:db` | כל ה-migrations על מסד ריק, ובדיקות הרשאות עם משתמשים שונים |
| `npm run test:online` | בונה את הגרסה של Vercel ובודקת אותה מול מסד אמיתי |
| `npm run test:e2e` | Playwright בטלפון ובמחשב, מול השרת והמסד האמיתיים |

כל הבדיקות רצות ב-GitHub Actions על כל PR, כולל הפעלה מלאה ב-Docker, גיבוי ושחזור.

## מבנה התיקיות

`src/` מסכים, `server/` שרת, `shared/` כללים וחוזי Zod משותפים, `db/migrations` מבנה המסד וההרשאות, `db/tests` בדיקות המסד, `scripts/db` גיבוי ושחזור, `tests/e2e` בדיקות מקצה לקצה, `public/` לוגו ואייקונים.
