import { Link } from 'react-router-dom';

/** Short AI & privacy explanation shown at sign-up (FR01). */
export function AiPrivacyNote() {
  return (
    <details className="rounded-md bg-blue text-ink p-s3">
      <summary className="cursor-pointer font-bold min-h-touch flex items-center">איך מחרכך משתמשת ב-AI ובמידע שלך?</summary>
      <ul className="m-0 mt-s2 ps-s5 grid gap-s1 text-sm">
        <li>ה-AI רק מציע. שום משימה או אירוע לא משתנים בלי האישור שלך.</li>
        <li>לספק ה-AI נשלח רק המידע הנחוץ לפעולה שביקשת, ולא כל החשבון.</li>
        <li>המידע שלך לא משמש לפרסום ולא נמכר.</li>
        <li>אפשר לכבות את ה-AI בכל רגע ולהמשיך לנהל הכול ידנית.</li>
      </ul>
      <p className="text-sm mt-s2 mb-0">
        הפרטים המלאים ב<Link to="/legal/privacy">מדיניות הפרטיות</Link>.
      </p>
    </details>
  );
}
