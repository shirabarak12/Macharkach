import { createBrowserRouter } from 'react-router-dom';
import { AppLayout } from './layout';
import { RedirectIfSignedIn, RequireReady, RequireSession } from './guards';
import { AuthPage } from '@/features/auth/auth-page';
import { ResetPage } from '@/features/auth/reset-page';
import { CallbackPage } from '@/features/auth/callback-page';
import { OnboardingPage } from '@/features/onboarding/onboarding-page';
import { HomePage } from '@/features/home/home-page';
import { SettingsPage } from '@/features/settings/settings-page';
import { ProfileSettingsPage } from '@/features/settings/profile-page';
import { AboutPage } from '@/features/about/about-page';
import { PrivacyPage, TermsPage } from '@/features/legal/legal-pages';
import { NotFoundPage } from './not-found';
import { TasksPage } from '@/features/tasks/tasks-page';
import { TaskEditorPage } from '@/features/tasks/task-editor-page';
import { TrashPage } from '@/features/tasks/trash-page';
import { CategoriesPage } from '@/features/categories/categories-page';

export const router = createBrowserRouter([
  {
    element: <RedirectIfSignedIn />,
    children: [{ path: '/auth', element: <AuthPage /> }],
  },
  { path: '/auth/reset', element: <ResetPage /> },
  { path: '/auth/callback', element: <CallbackPage /> },
  { path: '/legal/terms', element: <TermsPage /> },
  { path: '/legal/privacy', element: <PrivacyPage /> },
  {
    element: <RequireSession />,
    children: [
      { path: '/onboarding', element: <OnboardingPage /> },
      {
        element: <RequireReady />,
        children: [
          {
            element: <AppLayout />,
            children: [
              { path: '/', element: <HomePage /> },
              { path: '/tasks', element: <TasksPage /> },
              { path: '/tasks/new', element: <TaskEditorPage /> },
              { path: '/tasks/trash', element: <TrashPage /> },
              { path: '/tasks/:id', element: <TaskEditorPage /> },
              { path: '/settings', element: <SettingsPage /> },
              { path: '/settings/categories', element: <CategoriesPage /> },
              { path: '/settings/profile', element: <ProfileSettingsPage /> },
              { path: '/settings/about', element: <AboutPage /> },
            ],
          },
        ],
      },
    ],
  },
  { path: '*', element: <NotFoundPage /> },
]);
