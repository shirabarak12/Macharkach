import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider } from 'react-router-dom';
import { AuthProvider } from '@/app/auth-context';
import { ConnectionGate } from '@/app/connection-gate';
import { ErrorBoundary } from '@/app/error-boundary';
import { ThemeSync } from '@/app/theme-sync';
import { router } from '@/app/router';
import { UpdatePrompt } from '@/pwa/update-prompt';
import { ToastProvider } from '@/components/ui/toast';
import { rememberInvite } from '@/features/groups/invite';
import { applyRememberedTheme } from '@/lib/theme';
import '@/styles/global.css';

applyRememberedTheme();
rememberInvite();

const queryClient = new QueryClient({
  defaultOptions: {
    queries: { retry: 1, refetchOnWindowFocus: false },
    mutations: { retry: 0 },
  },
});

const root = document.getElementById('root');
if (!root) throw new Error('missing #root');

createRoot(root).render(
  <StrictMode>
    <ErrorBoundary>
      <QueryClientProvider client={queryClient}>
        <AuthProvider>
          <ThemeSync />
          <ToastProvider>
            <ConnectionGate>
              <RouterProvider router={router} />
            </ConnectionGate>
            <UpdatePrompt />
          </ToastProvider>
        </AuthProvider>
      </QueryClientProvider>
    </ErrorBoundary>
  </StrictMode>,
);
