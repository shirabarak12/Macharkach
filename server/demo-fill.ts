import { createPool } from './db';
import { fillDemo } from './demo-data';
import { isOnline } from './online';

// Fills the demo accounts for a presentation (docs/demo.md). It deletes what they have, so it needs an explicit --yes.
if (isOnline()) throw new Error('This command works only on the local system.');
if (!process.argv.includes('--yes')) {
  console.log('הפקודה מוחקת את המשימות, האירועים, הפתקים, מצב הרוח והקבוצות של דנה, נועם, יעל ועומר, וממלאת נתונים להצגה.');
  console.log('קודם מגבים. אחר כך מריצים שוב עם --yes בסוף: npm run demo:fill -- --yes');
  process.exit(1);
}
const pool = createPool(process.env.DATABASE_URL ?? '');
await fillDemo(pool);
await pool.end();
console.log('נתוני ההצגה מוכנים. הסיסמאות לא השתנו.');
