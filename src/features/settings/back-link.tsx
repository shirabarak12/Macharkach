import { Link } from 'react-router-dom';
import { ChevronRight } from 'lucide-react';

export function BackToSettings() {
  return (
    <Link to="/settings" className="inline-flex items-center gap-s1 min-h-touch no-underline text-text font-bold w-fit">
      <ChevronRight className="size-5" aria-hidden={true} />
      חזרה להגדרות
    </Link>
  );
}
