# חיבור Google למחרכך

בלי החיבור הזה הכול עובד, רק בלי אירועים מיומן Google ובלי כניסה עם Google. עושים אותו פעם אחת, וזה לוקח בערך רבע שעה. לא צריך כרטיס אשראי.

השמות באנגלית הם מה שכתוב במסכים של Google. אם מסך נראה קצת אחרת, מחפשים את אותו שם.

## א. פותחים פרויקט ב-Google

1. נכנסים ל-**https://console.cloud.google.com/projectcreate** עם חשבון Google שלך. בשדה **Project name** כותבים `Macharkach` ולוחצים **Create**. מחכים כמה שניות, ומוודאים שלמעלה מופיע השם של הפרויקט.
2. נכנסים ל-**https://console.cloud.google.com/apis/library/calendar-json.googleapis.com** ולוחצים **Enable**. בלי השלב הזה Google לא תיתן לקרוא את היומן.

## ב. מגדירים מי יכול להתחבר

1. נכנסים ל-**https://console.cloud.google.com/auth/overview** ולוחצים **Get started**.
2. **App name**: כותבים `Macharkach`. **User support email**: בוחרים את המייל שלך. לוחצים **Next**.
3. **Audience**: בוחרים **External** ולוחצים **Next**.
4. **Contact information**: כותבים את המייל שלך, **Next**, מסמנים את ההסכמה, **Continue** ואז **Create**.
5. בתפריט בצד נכנסים ל-**Audience**. תחת **Test users** לוחצים **Add users**, כותבים את כתובת ה-Gmail שאת היומן שלה רוצים לראות, ולוחצים **Save**. רק מי שברשימה הזאת יכול להתחבר.

## ג. מקבלים את שני הפרטים

1. בתפריט בצד נכנסים ל-**Clients** ולוחצים **Create client**.
2. **Application type**: בוחרים **Web application**. את השם אפשר להשאיר.
3. תחת **Authorized redirect URIs** לוחצים **Add URI** ומדביקים בדיוק:

   ```
   http://localhost:3000/api/google/callback
   ```

4. בשביל האתר לוחצים שוב **Add URI**, ומדביקים את כתובת האתר עם אותו סיום. למשל, אם האתר הוא `https://example.vercel.app`:

   ```
   https://example.vercel.app/api/google/callback
   ```

5. לוחצים **Create**. נפתח חלון עם **Client ID** ו-**Client secret**. **לא סוגרים אותו עדיין:** את ה-secret רואים רק הפעם.

## ד. שומרים אותם

שני הפרטים הם סוד: לא שולחים אותם בצ׳אט, והם לא נשמרים ב-GitHub.

- **במחשב:** בתיקייה `local` פותחים את הקובץ `google.txt`, מדביקים את ה-Client ID בשורה אחת ואת ה-Client secret בשורה מתחתיה, ושומרים. לא צריך להפעיל מחדש.
- **באתר:** ב-Vercel, תחת **Settings** ואז **Environment Variables**, מוסיפים `GOOGLE_CLIENT_ID` ו-`GOOGLE_CLIENT_SECRET`, רק לסביבה **Production**. אחר כך **Deployments**, שלוש הנקודות, **Redeploy**.

## ה. מתחברים

במחרכך: **הגדרות**, **Google**, **חיבור יומן Google**. Google תציג אזהרה שהאפליקציה לא נבדקה, כי זה פרויקט לימודים: לוחצים **Continue**. במסך ההרשאות מסמנים את ההרשאה לראות אירועים.

## טוב לדעת

- **כל 7 ימים צריך להתחבר מחדש.** כך Google עובדת כשהפרויקט במצב בדיקה (**Testing**). מחרכך תציג בקשה, ולוחצים **התחברות מחדש**. כדאי לעשות את זה גם ביום לפני ההצגה.
- מחרכך מבקשת הרשאת קריאה בלבד, ולכן היא לא יכולה לשנות דבר ביומן Google.
- מוצגים אירועים מהיומן הראשי בלבד. אירועים שסירבת להם לא מופיעים. אירוע שמסומן ב-Google כזמן פנוי מופיע, אבל לא נחשב לתפוס.

## אם משהו לא עובד

| מה רואים | מה עושים |
|---|---|
| במסך של Google: `redirect_uri_mismatch` | הכתובת בחלק ג לא זהה בדיוק. מתקנים ב-**Clients** ומחכים כמה דקות |
| במסך של Google: `access_denied` או שאין גישה לאפליקציה | המייל לא ברשימת **Test users** (חלק ב, סעיף 5) |
| ״החיבור ל-Google עוד לא נפתח״ | אחד משני הפרטים חסר ב-`local/google.txt`, או שבאתר לא נעשה Redeploy |
| ״לא הצלחנו לעדכן את האירועים״ מיד אחרי החיבור | ה-Calendar API לא הופעל (חלק א, סעיף 2). מפעילים, מחכים דקה ולוחצים **ניסיון חוזר** |

המידע נבדק מול המדריכים של Google ב-29.12.2026: [לקוחות OAuth](https://support.google.com/cloud/answer/15549257), [מסך ההסכמה](https://developers.google.com/workspace/guides/configure-oauth-consent), [מצב בדיקה](https://support.google.com/cloud/answer/15549945).
