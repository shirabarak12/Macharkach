import { createBrowserRouter } from 'react-router-dom';
import { AppLayout } from './layout';
import { RedirectIfSignedIn, RequireAdmin, RequireReady, RequireSession } from './guards';
import { AuthPage } from '@/features/auth/auth-page';
import { OnboardingPage } from '@/features/onboarding/onboarding-page';
import { HomePage } from '@/features/home/home-page';
import { SettingsPage } from '@/features/settings/settings-page';
import { DisplaySettingsPage } from '@/features/settings/display-page';
import { ProfileSettingsPage } from '@/features/settings/profile-page';
import { AboutPage } from '@/features/about/about-page';
import { PrivacyPage, TermsPage } from '@/features/legal/legal-pages';
import { NotFoundPage } from './not-found';
import { TasksPage } from '@/features/tasks/tasks-page';
import { TaskEditorPage } from '@/features/tasks/task-editor-page';
import { TrashPage } from '@/features/tasks/trash-page';
import { AdminPage } from '@/features/admin/admin-page';
import { CalendarPage } from '@/features/calendar/calendar-page';
import { EventEditorPage } from '@/features/calendar/event-editor-page';
import { AvailabilityPage } from '@/features/settings/availability-page';
import { AiSettingsPage } from '@/features/settings/ai-page';
import { BrainDumpPage } from '@/features/brain-dump/brain-dump-page';
import { SuggestionsPage } from '@/features/brain-dump/suggestions-page';
import { NotesPage, NotesTrashPage } from '@/features/notes/notes-page';
import { MoodPage } from '@/features/mood/mood-page';
import { PlanningPage } from '@/features/planning/planning-page';
import { StepsPage } from '@/features/planning/steps-page';
import { DuplicateDayPage } from '@/features/calendar/duplicate-page';
import { PostponePage } from '@/features/postpone/postpone-page';
import { GroupPage } from '@/features/groups/group-page';
import { GroupsPage } from '@/features/groups/groups-page';
import { JoinPage } from '@/features/groups/join-page';
import { ProgressPage } from '@/features/progress/progress-page';
import { RemindersPage } from '@/features/settings/reminders-page';
import { UpdatesPage } from '@/features/updates/updates-page';
import { GooglePage } from '@/features/google/google-page';
import { CategoriesPage } from '@/features/categories/categories-page';

export const router = createBrowserRouter([
  {
    element: <RedirectIfSignedIn />,
    children: [{ path: '/auth', element: <AuthPage /> }],
  },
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
              { path: '/tasks/postpone', element: <PostponePage /> },
              { path: '/tasks/:id', element: <TaskEditorPage /> },
              { path: '/tasks/:id/steps', element: <StepsPage /> },
              { path: '/planning', element: <PlanningPage /> },
              { path: '/mood', element: <MoodPage /> },
              { path: '/calendar', element: <CalendarPage /> },
              { path: '/calendar/duplicate', element: <DuplicateDayPage /> },
              { path: '/calendar/new', element: <EventEditorPage /> },
              { path: '/calendar/events/:id', element: <EventEditorPage /> },
              { path: '/brain-dump', element: <BrainDumpPage /> },
              { path: '/brain-dump/:id', element: <SuggestionsPage /> },
              { path: '/notes', element: <NotesPage /> },
              { path: '/notes/trash', element: <NotesTrashPage /> },
              { path: '/groups', element: <GroupsPage /> },
              { path: '/groups/:id', element: <GroupPage /> },
              { path: '/join', element: <JoinPage /> },
              { path: '/updates', element: <UpdatesPage /> },
              { path: '/progress', element: <ProgressPage /> },
              { path: '/settings', element: <SettingsPage /> },
              { path: '/settings/categories', element: <CategoriesPage /> },
              { path: '/settings/availability', element: <AvailabilityPage /> },
              { path: '/settings/reminders', element: <RemindersPage /> },
              { path: '/settings/google', element: <GooglePage /> },
              { path: '/settings/ai', element: <AiSettingsPage /> },
              { path: '/settings/display', element: <DisplaySettingsPage /> },
              { path: '/settings/profile', element: <ProfileSettingsPage /> },
              { element: <RequireAdmin />, children: [{ path: '/admin', element: <AdminPage /> }] },
              { path: '/settings/about', element: <AboutPage /> },
            ],
          },
        ],
      },
    ],
  },
  { path: '*', element: <NotFoundPage /> },
]);
