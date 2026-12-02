import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { RouterProvider } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MotionConfig } from 'motion/react';
import { AuthProvider } from '@/services/auth';
import { ApiError, asAutomatic } from '@/services/http';
import { router } from '@/app/router';
import '@/design/base.css';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: { staleTime: 30_000, retry: (n, e) => n < 1 && !(e instanceof ApiError && e.status >= 400 && e.status < 500), refetchOnWindowFocus: false },
    mutations: { retry: 0 },
  },
});

type QueryFn = (ctx: { client: QueryClient; queryKey: readonly unknown[] }) => unknown;
const tracked = new WeakMap<QueryFn, QueryFn>();
const baseDefaults = queryClient.defaultQueryOptions.bind(queryClient);
queryClient.defaultQueryOptions = ((options: Parameters<typeof baseDefaults>[0]) => {
  const o = baseDefaults(options);
  const fn = o.queryFn as QueryFn | undefined;
  if (typeof fn !== 'function') return o;
  let w = tracked.get(fn);
  if (!w) {
    w = (ctx) => {
      const st = ctx.client.getQueryState(ctx.queryKey);
      return asAutomatic(Boolean(st && (st.dataUpdatedAt || st.errorUpdatedAt)), () => fn(ctx));
    };
    tracked.set(fn, w);
  }
  return { ...o, queryFn: w };
}) as typeof queryClient.defaultQueryOptions;

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <MotionConfig reducedMotion="user">
          <RouterProvider router={router} />
        </MotionConfig>
      </AuthProvider>
    </QueryClientProvider>
  </StrictMode>,
);
