'use client';

import { buttonVariants } from '@oat/ui/components/button';
import { DropdownMenuSeparator } from '@oat/ui/components/dropdown-menu';
import {
  SidebarInset,
  SidebarMenuItem,
  SidebarMenuButton,
  useSidebar,
} from '@oat/ui/components/sidebar';
import { IconEdit } from '@tabler/icons-react';
import { useCallback, useEffect, useMemo, useRef } from 'react';
import Link from 'next/link';
import type { Route } from 'next';
import { useRouter, usePathname, useSearchParams } from 'next/navigation';
import { createOatClient, fetchTransport } from '@oat/client';
import { SIDEBAR_ID_BATCH_SIZE } from '@oat/services/dto/api-types';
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

import { documentNode } from '@/lib/tree';
import type { WebShellData } from '@/server/shell';

import { CommandMenu, CommandMenuProvider, useCommandMenu } from './command-menu';
import { useNewNote } from './use-new-note';
import { AccountMenuItems } from './user-menu';
import { ShellDataProvider } from '@oat/workspace-ui/shell-data';
import { TopBarProvider } from './top-bar';
import { TreeActionsProvider, useTreeActions } from '@oat/workspace-ui/tree-actions';
import { useSyncEvents } from './use-sync-events';
import { WebFeatureProvider } from './feature-provider';
import { TreePaginationContext } from '@oat/workspace-ui/tree-pagination';
import { useSidebarPages } from '@oat/workspace-ui/use-sidebar-pages';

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
  const { route } = useWorkspaceHost();
  const { setOpenMobile } = useSidebar();
  const { setOpen } = useCommandMenu();
  const newNote = useNewNote();
  const { canCreate } = useTreeActions();
  useEffect(() => {
    setOpenMobile(false);
  }, [route, setOpenMobile]);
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
  data: WebShellData;
  defaultOpen: boolean;
  children: React.ReactNode;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const search = useSearchParams();
  const mainRef = useRef<HTMLElement>(null);
  const client = useMemo(() => createOatClient(fetchTransport()), []);
  const { documents, pagination } = useSidebarPages(
    client,
    data.workspace.id,
    data.documents,
    data.sidebarOffsets,
  );
  const value = useMemo(() => ({ ...data, documents }), [data, documents]);
  const loadSidebarNodes = useCallback(
    async (ids: readonly string[], signal: AbortSignal) => {
      const batches = [];
      for (let i = 0; i < ids.length; i += SIDEBAR_ID_BATCH_SIZE) {
        batches.push(
          client.sidebar.nodes(data.workspace.id, ids.slice(i, i + SIDEBAR_ID_BATCH_SIZE), {
            signal,
          }),
        );
      }
      return (await Promise.all(batches)).flatMap((batch) => batch.nodes);
    },
    [client, data.workspace.id],
  );
  const loadTrash = useCallback(
    async (cursor: string | null, signal: AbortSignal) => {
      const page = await client.documents.trashPage(
        { workspaceId: data.workspace.id, cursor: cursor ?? undefined },
        { signal },
      );
      return { nodes: page.documents.map(documentNode), nextCursor: page.nextCursor };
    },
    [client, data.workspace.id],
  );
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
      <ShellDataProvider
        value={value}
        loadTrash={loadTrash}
        loadSidebarNodes={pagination ? loadSidebarNodes : undefined}
      >
        <TreePaginationContext.Provider value={pagination}>
          <WebFeatureProvider>
            <ShellSidebarProvider defaultOpen={defaultOpen}>
              <TreeActionsProvider>
                <CommandMenuProvider>
                  <a
                    href="#main-content"
                    onClick={(event) => {
                      event.preventDefault();
                      mainRef.current?.focus();
                    }}
                    className={buttonVariants({
                      className: 'fixed -top-16 start-2 z-50 focus-visible:top-2',
                    })}
                  >
                    Skip to content
                  </a>
                  <WebSidebar />
                  <SidebarInset
                    ref={mainRef}
                    id="main-content"
                    tabIndex={-1}
                    className="outline-none"
                  >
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
        </TreePaginationContext.Provider>
      </ShellDataProvider>
    </WorkspaceHost>
  );
}
