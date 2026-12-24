# הפעלת מחרכך על המחשב

המערכת כולה פועלת על המחשב שלך, בתוך Docker. שום דבר לא עולה לענן.

## הפעלה ראשונה

1. פותחים את **Docker Desktop** ומחכים עד שכתוב למטה שהוא פועל (Engine running).
2. פותחים את תיקיית הפרויקט בסייר הקבצים. לוחצים על שורת הכתובת למעלה, כותבים `powershell` ולוחצים Enter.
3. בחלון שנפתח מדביקים את הפקודה ולוחצים Enter:

   ```
   docker compose up -d --build --wait
   ```

   בפעם הראשונה זה לוקח כמה דקות, כי Docker מוריד את מה שצריך.
4. פותחים בדפדפן את **http://localhost:3000**
5. הכתובות והסיסמאות של חשבונות ההדגמה נמצאות בקובץ `demo-accounts.txt`, בתיקייה `local`. הקובץ נוצר לבד, ולא נשמר ב-GitHub.

## ביום-יום

| מה רוצים | פקודה |
|---|---|
| להפעיל | `docker compose up -d --wait` |
| לכבות | `docker compose stop` |
| להפעיל אחרי שהקוד התעדכן | `docker compose up -d --build --wait` |
| לראות הודעות של המערכת | `docker compose logs app` |

המשימות נשמרות גם אחרי כיבוי של המערכת או של המחשב. כש-Docker Desktop נפתח, המערכת עולה לבד, אלא אם כיבית אותה בפקודה.

> **זהירות:** הפקודה `docker compose down -v` מוחקת את כל הנתונים.

## גיבוי ושחזור

**גיבוי**, כשהמערכת פועלת:

```
docker compose exec db sh /scripts/backup.sh
```

הקובץ נשמר בתיקייה `local/backups`.

**שחזור** מחליף את כל הנתונים הנוכחיים בנתונים מהגיבוי. מריצים את שלוש הפקודות לפי הסדר, ובשנייה כותבים את שם הקובץ:

```
docker compose stop app
docker compose exec db sh /scripts/restore.sh macharkach-20261225-120000.dump
docker compose up -d --wait
```

אם קובץ הגיבוי פגום, השחזור נעצר והנתונים הנוכחיים נשארים.
במחשב חדש, מפעילים את המערכת פעם אחת לפני השחזור.

## אם משהו לא עובד

| מה רואים | מה עושים |
|---|---|
| `error during connect` או `cannot connect to the Docker daemon` | Docker Desktop לא פתוח. פותחים אותו, מחכים ומנסים שוב |
| `no configuration file provided` | חלון הפקודות לא נמצא בתיקיית הפרויקט. חוזרים על שלב 2 |
| `port is already allocated` | תוכנה אחרת משתמשת בכתובת 3000. סוגרים אותה ומנסים שוב |
| הדף לא נפתח | מריצים `docker compose logs app` ושולחים ל-Claude את מה שכתוב |
| הסיסמאות אבדו | `docker compose exec app npm run demo:reset-passwords` יוצר סיסמאות חדשות וכותב אותן בקובץ. המשימות נשארות |
