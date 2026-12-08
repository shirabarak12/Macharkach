import { Link } from 'react-router-dom';
import { buttonClasses } from '@/components/ui/button';

export function NotFoundPage() {
  return (
    <main className="p-s6 max-w-[480px] mx-auto grid gap-s4 text-center">
      <h1 className="text-title">העמוד לא נמצא</h1>
      <p>ייתכן שהקישור שגוי או שהעמוד עוד לא קיים.</p>
      <Link to="/" className={buttonClasses('primary')}>
        חזרה לבית
      </Link>
    </main>
  );
}
