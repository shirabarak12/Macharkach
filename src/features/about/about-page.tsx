import { Link } from 'react-router-dom';
import { Card } from '@/components/ui/card';
import { buildInfo, env } from '@/lib/env';
import { useSay } from '@/features/profile/use-say';
import { BackToSettings } from '@/features/settings/back-link';

/** S17: static About screen (architecture §21). No table or API. */
export function AboutPage() {
  const say = useSay();
  const version = `גרסה ${buildInfo.version}${buildInfo.commit ? ` (${buildInfo.commit})` : ''}`;
  return (
    <article className="grid gap-s5 max-w-[560px]">
      <BackToSettings />
      <h1 className="text-title">אודות</h1>
      <Link to="/" className="block w-fit mx-auto rounded-md">
        <img
          src="/logo.png"
          width={220}
          height={220}
          className="brand-logo"
          alt="הלוגו של מחרכך: צורות צבעוניות, השם מחרכך בכתב פיקסלים והסלוגן פחות לדחות. יותר לחיות. לחיצה מחזירה לעמוד הראשי."
        />
      </Link>
      <p className="text-sub font-bold text-center m-0">פחות לדחות. יותר לחיות.</p>

      <section className="grid gap-s3" aria-labelledby="about-purpose">
        <h2 id="about-purpose" className="text-card">
          נעים להכיר!
        </h2>
        <p className="m-0">
          מחרכך נולדה מתוך ההבנה שהחיים עמוסים מספיק, וניהול הזמן שלנו לא צריך להיות עוד משימה ברשימה. אנחנו כאן כדי
          לעזור {say({ one: 'לך', plural: 'לכם' })} לעשות סדר במחשבות, לתכנן את היום, להפחית עומס ולפנות זמן לדברים
          שבאמת חשובים {say({ one: 'לך', plural: 'לכם' })}.
        </p>
      </section>

      <Card tone="lavender" className="grid gap-s1">
        <h2 className="text-card">המשתמש מחליט</h2>
        <p className="m-0">
          {say({
            one: 'הזמן שלך. הקצב שלך. החיים שלך. אנחנו כאן לעזור, אבל בסוף הבחירה תמיד בידיים שלך.',
            plural: 'הזמן שלכם. הקצב שלכם. החיים שלכם. אנחנו כאן לעזור, אבל בסוף הבחירה תמיד בידיים שלכם.',
          })}
        </p>
      </Card>

      <section className="grid gap-s2" aria-labelledby="about-ai">
        <h2 id="about-ai" className="text-card">
          מה ה-AI עושה, ומה לא
        </h2>
        <ul className="m-0 ps-s5 grid gap-s1">
          <li>ה-AI מציע בלבד. שום שינוי לא נשמר בלי אישור {say({ one: 'שלך', plural: 'שלכם' })}.</li>
          <li>הוא לא נותן ייעוץ מקצועי, רפואי, נפשי או כלכלי, ולא מבטיח תוצאות.</li>
          <li>הוא עלול לטעות, ולכן כדאי לבדוק כל הצעה.</li>
          <li>אפשר לכבות אותו ולהמשיך לנהל הכול ידנית.</li>
        </ul>
      </section>

      <nav aria-label="קישורים">
        <ul className="list-none m-0 p-0 flex flex-wrap gap-s4">
          {env.supportEmail && (
            <li>
              <a href={`mailto:${env.supportEmail}`} className="min-h-touch inline-flex items-center">
                יצירת קשר
              </a>
            </li>
          )}
          <li>
            <Link to="/legal/privacy" className="min-h-touch inline-flex items-center">
              מדיניות פרטיות
            </Link>
          </li>
          <li>
            <Link to="/legal/terms" className="min-h-touch inline-flex items-center">
              תנאי שימוש
            </Link>
          </li>
        </ul>
      </nav>

      <p className="m-0 text-sm text-secondary" data-testid="app-version">
        מחרכך | <bdi>{version}</bdi>
      </p>
    </article>
  );
}
