import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ChevronRight } from 'lucide-react';
import { useAuth } from '@/app/auth-context';
import { env } from '@/lib/env';
import { InfoNotice } from '@/components/ui/status';
import { PRIVACY_VERSION, TERMS_VERSION } from '@shared/legal';

// DRAFT legal text for the demo system. Real users would need reviewed terms (PRD 5.3).

function LegalLayout({ title, version, children }: { title: string; version: string; children: ReactNode }) {
  const { session } = useAuth();
  return (
    <main className="min-h-dvh p-s4">
      <article className="max-w-[680px] mx-auto grid gap-s4 py-s6">
        <Link
          to={session ? '/settings' : '/auth'}
          className="inline-flex items-center gap-s1 min-h-touch no-underline text-text font-bold w-fit"
        >
          <ChevronRight className="size-5" aria-hidden={true} />
          {session ? 'חזרה להגדרות' : 'חזרה להתחברות'}
        </Link>
        <h1 className="text-title">{title}</h1>
        <p className="m-0 text-sm text-secondary">
          גרסה <bdi>{version}</bdi>
        </p>
        <InfoNotice>זו טיוטה עבור מערכת הדגמה. פתיחה למשתמשים אמיתיים תדרוש נוסח שנבדק.</InfoNotice>
        <div className="grid gap-s4 [&_h2]:text-card [&_p]:m-0 [&_ul]:m-0 [&_ul]:ps-s5">{children}</div>
      </article>
    </main>
  );
}

export function TermsPage() {
  return (
    <LegalLayout title="תנאי שימוש" version={TERMS_VERSION}>
      <section>
        <h2>על השירות</h2>
        <p>מחרכך היא מערכת הדגמה לניהול משימות וזמן, שנבנתה כפרויקט גמר. {env.online ? 'היא פתוחה רק למי שקיבל חשבון ממנהל המערכת' : 'היא פועלת על מחשב אחד, אינה מיועדת לציבור'}, וניתנת ללא תשלום וכפי שהיא.</p>
      </section>
      <section>
        <h2>מי יכול להשתמש</h2>
        <p>השירות מיועד לבני 18 ומעלה בלבד.</p>
      </section>
      <section>
        <h2>הצעות AI</h2>
        <p>
          ההצעות של ה-AI הן הצעות בלבד ואינן ייעוץ מקצועי, רפואי, נפשי, משפטי או כלכלי. ההחלטה ואחריות השימוש
          בהצעות הן שלכם. שום שינוי לא נשמר בלי אישור שלכם.
        </p>
      </section>
      <section>
        <h2>שימוש הוגן</h2>
        <ul>
          <li>אין לנסות לגשת למידע של משתמשים אחרים.</li>
          <li>אין להעלות תוכן בלתי חוקי או פוגעני לרשימות משותפות.</li>
        </ul>
      </section>
      <section>
        <h2>זמינות</h2>
        <p>{env.online ? 'ייתכנו במערכת תקלות והפסקות.' : 'המערכת זמינה רק כשהמחשב ו-Docker פועלים, וייתכנו בה תקלות.'} כדאי להשתמש בנתונים לדוגמה בלבד.</p>
      </section>
    </LegalLayout>
  );
}

export function PrivacyPage() {
  return (
    <LegalLayout title="מדיניות פרטיות" version={PRIVACY_VERSION}>
      <section>
        <h2>איזה מידע נשמר</h2>
        <ul>
          <li>פרטי חשבון: כתובת מייל ושם תצוגה.</li>
          <li>מה שבחרתם לשמור: משימות, פתקים, יומן והעדפות.</li>
          <li>דיווחים על מצב רוח ועומס, רק אם בחרתם לדווח. רק אתם רואים אותם, ואפשר למחוק אותם בכל רגע.</li>
          <li>קבוצות: מי שנמצא איתכם בקבוצה רואה את השם שלכם ואת המשימות של הקבוצה: מי לקח אותן ומי השלים אותן. התכנון ביומן, ההערות ותתי-המשימות שהוספתם אצלכם נשארים פרטיים.</li>
          <li>מועד ההסכמה לתנאים ואישור גיל 18+ (ללא תאריך לידה).</li>
        </ul>
      </section>
      <section>
        <h2>איך המידע מוגן</h2>
        <p>{env.online ? 'המידע עובר בחיבור מוצפן ונשמר בשירותי הענן Vercel ו-Neon.' : 'המידע נשמר במחשב שעליו המערכת פועלת, ולא בענן.'} כל משתמש רואה רק את המידע שלו ואת מה ששותף איתו. מנהל המערכת רואה מייל, שם וסטטוס של החשבונות, ואינו רואה משימות או תוכן אישי. סיסמאות נשמרות מוצפנות באופן שאי אפשר לקרוא אותן.</p>
      </section>
      <section>
        <h2>Google</h2>
        <p>החיבור ל-Google הוא רשות. בלי שביקשתם, שום דבר לא נקרא משם.</p>
        <ul>
          <li>יומן: מחרכך קוראת מהיומן הראשי את השם, המועד והאם הזמן תפוס, ושומרת עותק כדי להציג אותם. תיאור, מקום ומוזמנים לא נשמרים. מחרכך לא כותבת ליומן Google.</li>
          <li>כניסה: נשמר רק מספר הזיהוי של חשבון Google.</li>
          <li>ההרשאה נשמרת מוצפנת. ניתוק היומן בהגדרות מבטל אותה, ומוחק ממחרכך את האירועים ואת כתובת המייל של Google.</li>
        </ul>
      </section>
      <section>
        <h2>AI</h2>
        <p>כשמבקשים עזרה מה-AI, רק מה שדרוש לבקשה נשלח ל-Gemini של Google:</p>
        <ul>
          <li>ב״תעשה לי סדר״: הטקסט שכתבתם, שמות הקטגוריות והתאריך.</li>
          <li>בתכנון ובהצעה למועד חדש: שמות של משימות פתוחות, כולל משימות שלקחתם מקבוצה, והפרטים שלהן (משך, מועד אחרון, דחיפות, קטגוריה וכמה פעמים נדחו), השעות הפנויות, והדיווח האחרון של היום על מצב רוח ועומס, אם דיווחתם.</li>
          <li>בפירוק משימה: שם המשימה, התיאור ותתי-המשימות שלה.</li>
          <li>בסיכום שבועי: רק מספרים של משימות לפי ימים, ושמות הקטגוריות. בלי שמות של משימות.</li>
        </ul>
        <p>אירועים מהיומן, השם והמייל לא נשלחים. אם ההצעה לבוקר פועלת, היא נשלחת פעם אחת בכל בוקר. אפשר לכבות אותה או את כל ה-AI בהגדרות, ולמחוק שם את ההיסטוריה.</p>
        <p>
          מחרכך משתמשת במסלול החינמי של Gemini, ובו Google רשאית להשתמש בטקסט לשיפור המוצרים שלה, ולכן לא כדאי לכתוב
          פרטים אישיים אמיתיים.
        </p>
      </section>
      <section>
        <h2>הזכויות שלכם</h2>
        <p>ייצוא מידע ומחיקת חשבון עדיין אינם זמינים. אפשר לבקש ממנהל המערכת לחסום חשבון.</p>
      </section>
      <section>
        <h2>מה עוד פתוח</h2>
        <p>תקופות שמירת מידע ומחיקה אצל ספקים חיצוניים ייקבעו לפני פתיחה למשתמשים אמיתיים.</p>
      </section>
    </LegalLayout>
  );
}
