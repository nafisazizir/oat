'use client';

import { DropdownMenuSeparator } from '@oat/ui/components/dropdown-menu';
import { SidebarInset, SidebarMenuItem, SidebarMenuButton } from '@oat/ui/components/sidebar';
import { IconEdit } from '@tabler/icons-react';
import { useCallback, useEffect, useMemo, useRef } from 'react';
import Link from 'next/link';
import type { Route } from 'next';
import { useRouter, usePathname, useSearchParams } from 'next/navigation';
import { createOatClient, fetchTransport } from '@oat/client';
import {
  WorkspaceHost,
  useWorkspaceHost,
  hrefOf,
  routeOf,
  type AppRoute,
  AppSidebar,
  ShellSidebarProvider,
} from '@oat/workspace-ui';
import { authClient } from '@/lib/auth-client';
import { browserRecording } from '@/lib/browser-recording';
import { BrowserRecordingBanner } from '@/components/meeting/recording-controls';

import type { ShellData } from '@/lib/tree';

import { CommandMenu, CommandMenuProvider, useCommandMenu } from './command-menu';
import { useNewNote } from './use-new-note';
import { AccountMenuItems } from './user-menu';
import { ShellDataProvider } from '@oat/workspace-ui/shell-data';
import { TopBarProvider } from './top-bar';
import { TreeActionsProvider, useTreeActions } from '@oat/workspace-ui/tree-actions';
import { useSyncEvents } from './use-sync-events';
import { WebFeatureProvider } from './feature-provider';

function HostLink({
  route,
  ...props
}: { route: AppRoute } & Omit<React.ComponentProps<'a'>, 'href'>) {
  const host = useWorkspaceHost();
  return (
    <Link
      href={hrefOf(route) as Route}
      {...props}
      onNavigate={(event) => {
        if (hrefOf(route) === hrefOf(host.route)) return;
        event.preventDefault();
        host.navigate(route);
      }}
    />
  );
}

function WebSidebar() {
  const { setOpen } = useCommandMenu();
  const newNote = useNewNote();
  const { canCreate } = useTreeActions();
  return (
    <AppSidebar
      onSearch={() => setOpen(true)}
      primaryAction={
        canCreate && (
          <SidebarMenuItem>
            <SidebarMenuButton tooltip="New note" onClick={newNote}>
              <IconEdit />
              <span>New note</span>
            </SidebarMenuButton>
          </SidebarMenuItem>
        )
      }
      footerExtra={
        // Only while live sync is down; a working connection needs no line.
        <div className="in-data-[sync-live]:hidden">
          <DropdownMenuSeparator />
          <p role="status" className="px-2 py-1 text-label-12 text-gray-900">
            Reconnecting live sync…
          </p>
        </div>
      }
      accountItems={<AccountMenuItems />}
    />
  );
}

/**
 * The signed-in app frame: collapsible sidebar + top bar + content, and the ⌘K palette.
 * - `data` is loaded on the server (`getShellData()` in `(app)/layout.tsx`); the sidebar, palette and
 *   navigation read it from context instead of importing data themselves.
 * - `defaultOpen` comes from the `sidebar_state` cookie (read on the server) so a collapsed sidebar
 *   stays collapsed across reloads without a layout shift.
 */
export function AppShell({
  data,
  defaultOpen,
  children,
}: {
  data: ShellData;
  defaultOpen: boolean;
  children: React.ReactNode;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const search = useSearchParams();
  const client = useMemo(() => createOatClient(fetchTransport()), []);
  const routeHref = hrefOf(routeOf(pathname, search.toString()));
  const route = useMemo(() => {
    const url = new URL(routeHref, 'https://oat.invalid');
    return routeOf(url.pathname, url.search);
  }, [routeHref]);
  const guard = useRef<(() => Promise<boolean>) | null>(null);
  const checkingNavigation = useRef(false);
  const registerNavigationGuard = useCallback((check: () => Promise<boolean>) => {
    guard.current = check;
    return () => {
      if (guard.current === check) guard.current = null;
    };
  }, []);
  const confirmNavigation = useCallback(async () => {
    if (checkingNavigation.current) return false;
    const check = guard.current;
    if (!check) return true;
    checkingNavigation.current = true;
    try {
      return (await check()) && guard.current === check;
    } finally {
      checkingNavigation.current = false;
    }
  }, []);
  const host = useMemo<WorkspaceHost>(
    () => ({
      platform: 'web',
      appOrigin: typeof window === 'undefined' ? '' : window.location.origin,
      client,
      route,
      navigate: (target, options) => {
        const href = hrefOf(target) as Route;
        const navigate = () => (options?.replace ? router.replace(href) : router.push(href));
        if (options?.confirmed || !guard.current || href === routeHref) navigate();
        else void confirmNavigation().then((allowed) => allowed && navigate());
      },
      registerNavigationGuard,
      confirmNavigation,
      hrefOf,
      Link: HostLink,
      refresh: () => router.refresh(),
      online: true,
    }),
    [client, router, route, routeHref, registerNavigationGuard, confirmNavigation],
  );
  useSyncEvents(); // live tree/page updates when another tab or device edits (3.5)
  useEffect(
    () => () => {
      void browserRecording.endSession();
    },
    [],
  );
  useEffect(() => {
    void browserRecording.sessionChanged(data.user.id);
  }, [data.user.id]);
  useEffect(
    () =>
      authClient.useSession.subscribe((session) => {
        if (!session.isPending) void browserRecording.sessionChanged(session.data?.user.id ?? null);
      }),
    [],
  );
  return (
    <WorkspaceHost value={host}>
      <ShellDataProvider value={data}>
        <WebFeatureProvider>
          <ShellSidebarProvider defaultOpen={defaultOpen}>
            <TreeActionsProvider>
              <CommandMenuProvider>
                <WebSidebar />
                <SidebarInset>
                  <TopBarProvider>
                    <BrowserRecordingBanner />
                    <div className="flex min-h-0 flex-1 flex-col">{children}</div>
                  </TopBarProvider>
                </SidebarInset>
                <CommandMenu />
              </CommandMenuProvider>
            </TreeActionsProvider>
          </ShellSidebarProvider>
        </WebFeatureProvider>
      </ShellDataProvider>
    </WorkspaceHost>
  );
}
