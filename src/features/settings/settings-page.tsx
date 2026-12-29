import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Bell, CalendarSync, ChartNoAxesColumn, ChevronLeft, Clock, Info, LogOut, Shield, User, UserCog, Users, FileText, Palette, Sparkles, Tags } from 'lucide-react';
import type { ComponentType } from 'react';
import { useAuth } from '@/app/auth-context';
import { useProfile } from '@/features/profile/api';
import { Button } from '@/components/ui/button';
import { ErrorNotice } from '@/components/ui/status';

type Row = { to: string; label: string; icon: ComponentType<{ className?: string; 'aria-hidden'?: boolean }> };

// Only settings that work today are listed (no dead buttons). More rows arrive in later milestones.
const ROWS: Row[] = [
  { to: '/settings/profile', label: 'פרופיל אישי', icon: User },
  { to: '/settings/display', label: 'תצוגה ולשון פנייה', icon: Palette },
  { to: '/settings/categories', label: 'קטגוריות', icon: Tags },
  { to: '/settings/availability', label: 'שעות זמינות', icon: Clock },
  { to: '/settings/reminders', label: 'תזכורת', icon: Bell },
  { to: '/settings/google', label: 'Google', icon: CalendarSync },
  { to: '/progress', label: 'התקדמות', icon: ChartNoAxesColumn },
  { to: '/groups', label: 'קבוצות', icon: Users },
  { to: '/settings/ai', label: 'AI', icon: Sparkles },
  { to: '/legal/terms', label: 'תנאי שימוש', icon: FileText },
  { to: '/legal/privacy', label: 'מדיניות פרטיות', icon: Shield },
  { to: '/settings/about', label: 'אודות', icon: Info },
];

const ADMIN_ROW: Row = { to: '/admin', label: 'ניהול מערכת', icon: UserCog };

/** S16 (basic). */
export function SettingsPage() {
  const { signOut, session } = useAuth();
  const profile = useProfile();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);

  const logout = async () => {
    setBusy(true);
    setError(false);
    const { serverError } = await signOut();
    setBusy(false);
    if (serverError) setError(true);
    navigate('/auth', { replace: true });
  };

  const rows = session?.user.role === 'admin' ? [ADMIN_ROW, ...ROWS] : ROWS;

  return (
    <div className="grid gap-s5 max-w-[640px]">
      <header className="grid gap-s1">
        <h1 className="text-title">הגדרות</h1>
        <p className="m-0 text-secondary text-sm">
          {profile.data?.profile.display_name ?? ''}{' '}
          {session?.user.email && <bdi>{session.user.email}</bdi>}
        </p>
      </header>
      <nav aria-label="הגדרות">
        <ul className="list-none m-0 p-0 bg-panel border border-divider rounded-lg">
          {rows.map(({ to, label, icon: Icon }) => (
            <li key={to} className="border-b border-divider last:border-b-0">
              <Link to={to} className="flex items-center gap-s3 min-h-touch px-s4 py-s3 no-underline text-text">
                <Icon className="size-6" aria-hidden={true} />
                <span className="flex-1">{label}</span>
                <ChevronLeft className="size-5 text-secondary" aria-hidden={true} />
              </Link>
            </li>
          ))}
        </ul>
      </nav>
      {error && <ErrorNotice>ההתנתקות לא הושלמה בשרת, אבל המידע נוקה מהמכשיר הזה.</ErrorNotice>}
      <Button variant="danger" full loading={busy} onClick={() => void logout()}>
        <LogOut className="size-5" aria-hidden={true} />
        התנתקות
      </Button>
    </div>
  );
}
