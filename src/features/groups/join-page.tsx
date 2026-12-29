import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Button, buttonClasses } from '@/components/ui/button';
import { ErrorNotice, InfoNotice, Loading } from '@/components/ui/status';
import { useToast } from '@/components/ui/toast';
import { membersText } from '@shared/groups';
import { useGroupMutations, useInvite } from './api';
import { forgetInvite, pendingInvite } from './invite';
import { sharedErrorText } from './shared-text';

/** /join#secret: nobody joins a group without pressing the button. */
export function JoinPage() {
  const [token] = useState(pendingInvite);
  const invite = useInvite(token);
  const { join } = useGroupMutations();
  const navigate = useNavigate();
  const toast = useToast();
  useEffect(forgetInvite, []);
  const accept = () => {
    if (!token) return;
    join.mutateAsync(token).then(
      ({ id }) => {
        toast.show({ text: 'ההצטרפות הושלמה.' });
        void navigate(`/groups/${id}`, { replace: true });
      },
      () => void invite.refetch(),
    );
  };
  return (
    <div className="grid gap-s5 max-w-[640px]">
      <h1 className="text-title">הזמנה לקבוצה</h1>
      {token && invite.isPending ? (
        <Loading label="בודקים את ההזמנה…" />
      ) : invite.isError ? (
        <ErrorNotice onRetry={() => void invite.refetch()}>לא הצלחנו לבדוק את ההזמנה.</ErrorNotice>
      ) : !invite.data ? (
        <>
          <InfoNotice>הקישור כבר לא פעיל. כל קישור מתאים להצטרפות אחת, ל-7 ימים. אפשר לבקש מהקבוצה קישור חדש.</InfoNotice>
          <Link to="/groups" className={`${buttonClasses('outline')} w-fit`}>
            לקבוצות שלי
          </Link>
        </>
      ) : invite.data.member ? (
        <>
          <p className="m-0">הקבוצה ״{invite.data.name}״ כבר נמצאת אצלך.</p>
          <Link to={`/groups/${invite.data.group_id}`} className={`${buttonClasses('primary')} w-fit`}>
            לקבוצה
          </Link>
        </>
      ) : (
        <>
          <div className="grid gap-s2 bg-panel border border-divider rounded-lg p-s4">
            <h2 className="text-card break-words">{invite.data.name}</h2>
            <p className="m-0 text-secondary">{membersText(invite.data.members)}</p>
            <p className="m-0">חברי הקבוצה רואים את השם ואת המשימות המשותפות בלבד. אפשר לעזוב בכל רגע.</p>
          </div>
          {join.isError && <ErrorNotice>{sharedErrorText(join.error)}</ErrorNotice>}
          <div className="flex flex-wrap gap-s2">
            <Button variant="primary" loading={join.isPending} onClick={accept}>
              הצטרפות לקבוצה
            </Button>
            <Link to="/" className={buttonClasses('outline')}>
              לא עכשיו
            </Link>
          </div>
        </>
      )}
    </div>
  );
}
