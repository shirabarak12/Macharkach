import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useAuth } from '@/app/auth-context';
import { Button } from '@/components/ui/button';
import { TextField } from '@/components/ui/field';
import { ConfirmDialog } from '@/components/ui/dialog';
import { ErrorNotice, InfoNotice, Loading } from '@/components/ui/status';
import { useToast } from '@/components/ui/toast';
import { BackToSettings } from '@/features/settings/back-link';
import type { ManagedUser } from '@/lib/types';
import { newUserSchema, passwordSchema, type NewUserInput } from '@shared/contracts';
import { createUserErrorText, useAdminMutations, useManagedUsers } from './api';

const nameOf = (u: ManagedUser) => u.display_name ?? u.email;

/** S18: accounts only. Tasks and personal content never reach this screen (PRD FR18). */
export function AdminPage() {
  const users = useManagedUsers();
  return (
    <div className="grid gap-s5 max-w-[720px]">
      <BackToSettings />
      <h1 className="text-title">ניהול מערכת</h1>
      <InfoNotice>כאן מנהלים חשבונות בלבד. משימות ותוכן אישי של משתמשים אינם נגישים למנהל המערכת.</InfoNotice>
      <section className="grid gap-s3" aria-labelledby="users-title">
        <h2 id="users-title" className="text-sub">
          משתמשים
        </h2>
        {users.isPending && <Loading />}
        {users.isError && (
          <ErrorNotice onRetry={() => void users.refetch()}>לא הצלחנו לטעון את המשתמשים. אפשר לנסות שוב.</ErrorNotice>
        )}
        {users.data && <UserList users={users.data} />}
      </section>
      <NewUserForm />
    </div>
  );
}

function UserList({ users }: { users: ManagedUser[] }) {
  const { session } = useAuth();
  const { setBlocked } = useAdminMutations();
  const toast = useToast();
  const [blocking, setBlocking] = useState<ManagedUser | null>(null);
  const [resetting, setResetting] = useState<ManagedUser | null>(null);

  const change = async (user: ManagedUser, blocked: boolean) => {
    try {
      await setBlocked.mutateAsync({ id: user.id, blocked });
      toast.show({ text: blocked ? `החשבון של ${nameOf(user)} נחסם.` : `החסימה של ${nameOf(user)} בוטלה.` });
    } catch {
      toast.show({ text: 'הפעולה לא הצליחה. אפשר לנסות שוב.' });
    }
    setBlocking(null);
  };

  return (
    <>
      <ul className="list-none m-0 p-0 grid gap-s3" data-testid="user-list">
        {users.map((u) => (
          <li key={u.id} className="bg-panel border border-divider rounded-lg p-s4 flex flex-wrap items-center gap-s3">
            <div className="flex-1 min-w-[180px]">
              <p className="m-0 font-bold">{nameOf(u)}</p>
              <p className="m-0 text-sm text-secondary break-all">
                <bdi>{u.email}</bdi>
              </p>
              <p className="m-0 text-sm">
                {u.role === 'admin' ? 'מנהל מערכת' : 'משתתף'} · {u.blocked ? 'חסום' : 'פעיל'}
              </p>
            </div>
            <div className="flex flex-wrap gap-s2">
              <Button aria-label={`איפוס סיסמה: ${nameOf(u)}`} onClick={() => setResetting(u)}>
                איפוס סיסמה
              </Button>
              {u.id !== session?.user.id &&
                (u.blocked ? (
                  <Button aria-label={`ביטול חסימה: ${nameOf(u)}`} loading={setBlocked.isPending} onClick={() => void change(u, false)}>
                    ביטול חסימה
                  </Button>
                ) : (
                  <Button variant="danger" aria-label={`חסימה: ${nameOf(u)}`} onClick={() => setBlocking(u)}>
                    חסימה
                  </Button>
                ))}
            </div>
          </li>
        ))}
      </ul>
      {blocking && (
        <ConfirmDialog
          open
          danger
          title={`לחסום את ${nameOf(blocking)}?`}
          confirmLabel="חסימה"
          busy={setBlocked.isPending}
          onConfirm={() => void change(blocking, true)}
          onCancel={() => setBlocking(null)}
        >
          <p className="m-0">החשבון ינותק מיד ולא תהיה אפשרות להיכנס אליו. המשימות נשמרות, ואפשר לבטל את החסימה בכל רגע.</p>
        </ConfirmDialog>
      )}
      {resetting && <ResetPasswordDialog user={resetting} onClose={() => setResetting(null)} />}
    </>
  );
}

function ResetPasswordDialog({ user, onClose }: { user: ManagedUser; onClose: () => void }) {
  const { resetPassword } = useAdminMutations();
  const toast = useToast();
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | undefined>();

  const save = async () => {
    const parsed = passwordSchema.safeParse(password);
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message);
      return;
    }
    try {
      await resetPassword.mutateAsync({ id: user.id, password });
      toast.show({ text: `הסיסמה של ${nameOf(user)} הוחלפה.` });
      onClose();
    } catch {
      setError('לא הצלחנו להחליף את הסיסמה. אפשר לנסות שוב.');
    }
  };

  return (
    <ConfirmDialog
      open
      title={`סיסמה חדשה: ${nameOf(user)}`}
      confirmLabel="שמירת הסיסמה"
      busy={resetPassword.isPending}
      onConfirm={() => void save()}
      onCancel={onClose}
    >
      <TextField
        label="סיסמה חדשה"
        type="text"
        autoComplete="off"
        dir="ltr"
        required
        hint="לפחות 8 תווים. אחרי השמירה צריך להיכנס מחדש עם הסיסמה החדשה."
        value={password}
        error={error}
        onChange={(e) => setPassword(e.target.value)}
      />
    </ConfirmDialog>
  );
}

function NewUserForm() {
  const { create } = useAdminMutations();
  const toast = useToast();
  const form = useForm<NewUserInput>({ resolver: zodResolver(newUserSchema), defaultValues: { name: '', email: '', password: '' } });
  const { errors, isSubmitting } = form.formState;
  const onSubmit = form.handleSubmit(async (values) => {
    try {
      await create.mutateAsync(values);
      toast.show({ text: 'המשתמש נוסף.' });
      form.reset();
    } catch {
      /* error notice below */
    }
  });
  return (
    <form noValidate onSubmit={(e) => void onSubmit(e)} className="grid gap-s4" aria-labelledby="new-user-title">
      <h2 id="new-user-title" className="text-sub">
        הוספת משתמש
      </h2>
      <TextField label="שם" autoComplete="off" maxLength={60} error={errors.name?.message} {...form.register('name')} />
      <TextField label="אימייל" type="email" autoComplete="off" dir="ltr" required error={errors.email?.message} {...form.register('email')} />
      <TextField label="סיסמה ראשונית" type="text" autoComplete="off" dir="ltr" required hint="לפחות 8 תווים" error={errors.password?.message} {...form.register('password')} />
      {create.isError && <ErrorNotice>{createUserErrorText(create.error)}</ErrorNotice>}
      <div>
        <Button type="submit" variant="primary" loading={isSubmitting}>
          הוספת משתמש
        </Button>
      </div>
    </form>
  );
}
