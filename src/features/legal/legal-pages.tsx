import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ChevronRight } from 'lucide-react';
import { useAuth } from '@/app/auth-context';
import { InfoNotice } from '@/components/ui/status';
import { PRIVACY_VERSION, TERMS_VERSION } from '@shared/legal';

// DRAFT legal text for the closed beta. Must be reviewed and approved before real users (PRD 5.3 [פתוח]).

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
        <InfoNotice>זוהי טיוטה לתקופת הבטא. הנוסח הסופי ייקבע לפני פתיחה למשתמשים.</InfoNotice>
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
        <p>מחרכך היא אפליקציה לניהול משימות וזמן, בשלב בטא, כחלק מפרויקט גמר. השירות ניתן ללא תשלום וכפי שהוא.</p>
      </section>
      <section>
        <h2>מי יכול להשתמש</h2>
        <p>השירות מיועד לבני 18 ומעלה בלבד.</p>
      </section>
      <section>
        <h2>הצעות AI</h2>
        <p>
          ההצעות של ה-AI הן הצעות בלבד ואינן ייעוץ מקצועי, רפואי, נפשי, משפטי או כלכלי. ההחלטה ואחריות השימוש
          בהצעות הן שלך. שום שינוי לא נשמר בלי אישור שלך.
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
        <p>בשלב הבטא ייתכנו תקלות, שינויים והפסקות שירות. כדאי לא לשמור במחרכך מידע שאין לו עותק נוסף.</p>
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
          <li>מה שבחרת לשמור: משימות, פתקים, יומן והעדפות.</li>
          <li>מועד ההסכמה לתנאים ואישור גיל 18+ (ללא תאריך לידה).</li>
        </ul>
      </section>
      <section>
        <h2>איך המידע מוגן</h2>
        <p>המידע נשמר בשרת מאובטח, והגישה אליו מוגבלת כך שכל משתמש רואה רק את המידע שלו ואת מה ששותף איתו.</p>
      </section>
      <section>
        <h2>AI</h2>
        <p>
          כשמבקשים עזרה מה-AI, נשלח לספק ה-AI רק המידע הנחוץ לאותה פעולה. המידע לא משמש לפרסום ולא נמכר. אפשר לכבות את
          ה-AI בהגדרות.
        </p>
      </section>
      <section>
        <h2>הזכויות שלך</h2>
        <p>ייצוא המידע שלך, מחיקת היסטוריית ה-AI ומחיקת חשבון יהיו זמינים בהגדרות לפני פתיחת הבטא.</p>
      </section>
      <section>
        <h2>מה עוד פתוח</h2>
        <p>תקופות שמירת מידע, גיבויים ומחיקה אצל ספקים חיצוניים ייקבעו ויפורסמו כאן לפני פתיחת הבטא.</p>
      </section>
    </LegalLayout>
  );
}
