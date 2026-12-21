import { act, render } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { expect, it, vi } from 'vitest';
import { forgetOrphanCaches } from '@/lib/offline-cache';
import { AuthProvider } from './AuthProvider';

const { listeners } = vi.hoisted(() => ({
  listeners: [] as ((event: string, session: unknown) => void)[],
}));
vi.mock('@/lib/supabase', () => ({
  supabase: {
    auth: {
      onAuthStateChange: (listener: (event: string, session: unknown) => void) => {
        listeners.push(listener);
        return { data: { subscription: { unsubscribe: vi.fn() } } };
      },
    },
  },
}));
vi.mock('@/lib/offline-cache', () => ({ forgetOrphanCaches: vi.fn(() => Promise.resolve()) }));

it('session perdue : données gardées pour le hors-ligne oubliées', () => {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <AuthProvider>rien</AuthProvider>
    </QueryClientProvider>,
  );
  act(() => listeners[0]?.('TOKEN_REFRESHED', { user: { id: 'alice' } }));
  expect(forgetOrphanCaches).not.toHaveBeenCalled();
  act(() => listeners[0]?.('SIGNED_OUT', null));
  expect(forgetOrphanCaches).toHaveBeenCalledOnce();
});
