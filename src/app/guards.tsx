import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { useAuth } from './auth-context';
import { useProfile } from '@/features/profile/api';
import { pendingInvite } from '@/features/groups/invite';
import { hasValidConsent } from '@/lib/consent';
import { ErrorNotice, Loading } from '@/components/ui/status';

// Route guards are UX only. Authorization is enforced by the server and the database (architecture §5, §7).

export function RequireSession() {
  const { session, loading } = useAuth();
  const location = useLocation();
  if (loading) return <Loading />;
  if (!session) return <Navigate to="/auth" replace state={{ from: location.pathname }} />;
  return <Outlet />;
}

/** Signed in + current consent + onboarding finished or skipped. */
export function RequireReady() {
  const profile = useProfile();
  const { pathname } = useLocation();
  if (profile.isPending) return <Loading label="טוען את הפרופיל…" />;
  if (profile.isError)
    return (
      <main className="p-s6 max-w-[480px] mx-auto">
        <ErrorNotice onRetry={() => void profile.refetch()}>לא הצלחנו לטעון את הפרופיל. אפשר לנסות שוב.</ErrorNotice>
      </main>
    );
  const { profile: p } = profile.data;
  if (!hasValidConsent(p) || !p.onboarding_done) return <Navigate to="/onboarding" replace />;
  // Came through an invitation and had to sign in first.
  if (pendingInvite() && pathname !== '/join') return <Navigate to="/join" replace />;
  return <Outlet />;
}

/** Auth screens are for signed-out users; signed-in users go home. */
export function RedirectIfSignedIn() {
  const { session, loading } = useAuth();
  if (loading) return <Loading />;
  if (session) return <Navigate to="/" replace />;
  return <Outlet />;
}

/** S18 is offered to the administrator only; the database checks the role again on every action. */
export function RequireAdmin() {
  const { session } = useAuth();
  if (session?.user.role !== 'admin') return <Navigate to="/" replace />;
  return <Outlet />;
}
