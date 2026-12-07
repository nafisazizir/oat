'use client';

import { useOptimistic, useState, useTransition, type ReactNode } from 'react';
import { cn } from '@oat/ui/lib/utils';
import { useAppShortcut, useAppShortcutLabel } from '@oat/ui/hooks/use-app-shortcut';
import { Avatar, AvatarFallback, AvatarImage } from '@oat/ui/components/avatar';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuFilterProvider,
  DropdownMenuInput,
  DropdownMenuItem,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuList,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@oat/ui/components/dropdown-menu';
import { Kbd } from '@oat/ui/components/kbd';
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarTrigger,
} from '@oat/ui/components/sidebar';
import {
  IconCheck,
  IconChevronDown,
  IconDoorEnter,
  IconPlus,
  IconSearch,
  IconSettings,
} from '@tabler/icons-react';
import { toast } from 'sonner';
import { useWorkspaceHost } from './host';
import { switchWorkspace } from './switch-workspace';
import type { Workspace } from './tree';
import { WorkspaceAvatar } from './workspace-avatar';
import { CreateWorkspaceDialog } from './create-workspace-dialog';
import { TreeSection } from './page-tree';
import { ChatsSection } from './sidebar-chats';
import { useOptimisticTree, useShellData } from './shell-data';

function MenuIcon({ children }: { children: ReactNode }) {
  return <span className="flex size-4 shrink-0 items-center justify-center">{children}</span>;
}

export function WorkspaceSwitcher({
  accountItems,
  status,
}: {
  accountItems?: ReactNode;
  status?: ReactNode;
}) {
  const host = useWorkspaceHost();
  const { Link } = host;
  const { workspace: loadedWorkspace, workspaces, canJoin, user } = useShellData();
  const settingsShortcut = useAppShortcutLabel('settings');
  const [currentWorkspace, showWorkspace] = useOptimistic(loadedWorkspace);
  const [createOpen, setCreateOpen] = useState(false);
  const [pending, startTransition] = useTransition();
  const [query, setQuery] = useState('');
  const canSwitch = workspaces.length > 1;
  const canFilter = workspaces.length > 8;
  const filter = canFilter ? query.trim().toLocaleLowerCase() : '';
  const matchingWorkspaces = filter
    ? workspaces.filter(({ name }) => name.toLocaleLowerCase().includes(filter))
    : workspaces;
  const switchTo = (workspace: Workspace) =>
    startTransition(async () => {
      try {
        await switchWorkspace(host, workspace.id, {
          onBeforeSwitch: () => startTransition(() => showWorkspace(workspace)),
        });
      } catch (error) {
        toast.error(error instanceof Error ? error.message : 'Couldn’t switch workspace.');
      }
    });
  const settings = (
    <DropdownMenuGroup className={canFilter ? 'order-1 shrink-0' : undefined}>
      <DropdownMenuItem nativeButton={false} render={<Link route={{ view: 'settings' }} />}>
        <MenuIcon>
          <IconSettings />
        </MenuIcon>
        <span>Settings</span>
        {settingsShortcut && <Kbd className="ms-auto">{settingsShortcut}</Kbd>}
      </DropdownMenuItem>
    </DropdownMenuGroup>
  );
  const workspaceRows = matchingWorkspaces.map((workspace) => (
    <DropdownMenuItem
      key={workspace.id}
      data-testid="workspace-option"
      onClick={() => {
        if (workspace.id !== currentWorkspace.id) switchTo(workspace);
      }}
    >
      <WorkspaceAvatar workspace={workspace} className="size-4!" />
      <span className="min-w-0 truncate">{workspace.name}</span>
      {workspace.id === currentWorkspace.id && <IconCheck className="ms-auto" />}
    </DropdownMenuItem>
  ));
  const workspaceActions = (
    <>
      <DropdownMenuItem onClick={() => setCreateOpen(true)}>
        <MenuIcon>
          <IconPlus />
        </MenuIcon>
        <span>Create workspace</span>
      </DropdownMenuItem>
      {canJoin && (
        <DropdownMenuItem
          nativeButton={false}
          render={<Link route={{ view: 'join' }} data-testid="join-workspace" />}
        >
          <MenuIcon>
            <IconDoorEnter />
          </MenuIcon>
          <span>Join a workspace</span>
        </DropdownMenuItem>
      )}
    </>
  );
  const menu = (
    <DropdownMenu size="sm">
      <DropdownMenuTrigger
        render={
          <SidebarMenuButton
            className="data-popup-open:bg-gray-alpha-100 group-data-[collapsible=icon]:ps-1!"
            tooltip={currentWorkspace.name}
            data-testid="workspace-switcher"
            data-switchable={canSwitch}
            aria-busy={pending || undefined}
          />
        }
      >
        <WorkspaceAvatar workspace={currentWorkspace} className="size-4" />
        <span className="min-w-0 flex-1 truncate group-data-[collapsible=icon]:sr-only">
          {currentWorkspace.name}
        </span>
        <IconChevronDown className="ms-auto text-gray-900 group-data-[collapsible=icon]:hidden" />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        side="top"
        align="start"
        aria-label={canFilter ? 'Workspace switcher' : undefined}
        className={cn(
          'w-64',
          canFilter &&
            'flex flex-col overflow-hidden [&_[data-slot=dropdown-menu-item][data-highlighted]]:bg-gray-alpha-100 [&>[data-slot=dropdown-menu-highlight]]:hidden',
        )}
      >
        {/* Who is signed in: the name, or the email when there is no name — one line. */}
        <div className={cn('flex items-center gap-2 px-2 py-1', canFilter && 'shrink-0')}>
          <Avatar size="sm" className="size-4! rounded-md after:rounded-md">
            <AvatarImage src={user.image ?? undefined} alt="" className="rounded-md" />
            <AvatarFallback className="rounded-md bg-gray-200 text-label-12 text-gray-1000">
              {(user.name || user.email).slice(0, 1).toUpperCase()}
            </AvatarFallback>
          </Avatar>
          <p className="min-w-0 flex-1 truncate text-copy-14 text-gray-1000">
            <strong>{user.name || user.email}</strong>
          </p>
        </div>
        {canFilter ? (
          <>
            <div className="relative order-4 mx-1 mt-1 mb-1.5 shrink-0 text-gray-900">
              <IconSearch
                aria-hidden
                className="pointer-events-none absolute start-2 top-1/2 size-4 -translate-y-1/2"
              />
              <DropdownMenuInput
                aria-label="Filter workspaces"
                placeholder="Filter workspaces"
                className="h-8 w-full rounded-md border border-transparent bg-gray-100 ps-8 pe-2 text-label-14 text-gray-1000 outline-none placeholder:text-gray-900 focus:border-gray-alpha-500"
              />
            </div>
            <DropdownMenuList className="contents">
              <DropdownMenuGroup className="contents">
                <DropdownMenuLabel className="order-3 shrink-0">Workspaces</DropdownMenuLabel>
                <div
                  data-testid="workspace-list"
                  tabIndex={-1}
                  className="order-5 max-h-56 min-h-0 overflow-y-auto overscroll-contain [scrollbar-color:var(--color-gray-alpha-500)_transparent] [scrollbar-width:thin]"
                >
                  {workspaceRows.length > 0 ? (
                    workspaceRows
                  ) : (
                    <p role="status" className="px-2 py-3 text-label-14 text-gray-900">
                      No matching workspaces
                    </p>
                  )}
                </div>
              </DropdownMenuGroup>
              <div className="order-6 shrink-0">
                <DropdownMenuSeparator />
                <DropdownMenuGroup>{workspaceActions}</DropdownMenuGroup>
                {status}
                {accountItems}
              </div>
              {settings}
              <DropdownMenuSeparator className="order-2 shrink-0" />
            </DropdownMenuList>
          </>
        ) : (
          <>
            {settings}
            <DropdownMenuSeparator />
            {/* My workspaces, the current one ticked — listed even when there is only one (D-40). */}
            <DropdownMenuGroup data-testid="workspace-list">
              <DropdownMenuLabel>Workspaces</DropdownMenuLabel>
              {workspaceRows}
              {workspaceActions}
            </DropdownMenuGroup>
            {/* Tasks, Templates and Trash are in the ⌘K palette, not here. */}
            {status}
            {accountItems}
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
  return (
    <>
      {canFilter ? (
        <DropdownMenuFilterProvider filter={null} value={query} onValueChange={setQuery}>
          {menu}
        </DropdownMenuFilterProvider>
      ) : (
        menu
      )}
      <CreateWorkspaceDialog open={createOpen} onOpenChange={setCreateOpen} />
    </>
  );
}

export function AppSidebar({
  primaryAction,
  beforeTree,
  footerExtra,
  accountItems,
  onSearch,
  headerClassName,
  headerRowClassName,
}: {
  primaryAction?: ReactNode;
  beforeTree?: ReactNode;
  footerExtra?: ReactNode;
  accountItems?: ReactNode;
  onSearch?: () => void;
  headerClassName?: string;
  headerRowClassName?: string;
}) {
  const host = useWorkspaceHost();
  const { Link } = host;
  const { workspace } = useShellData();
  const { saving } = useOptimisticTree();
  const searchShortcut = useAppShortcutLabel('palette');
  useAppShortcut('settings', () => host.navigate({ view: 'settings' }));
  return (
    <Sidebar
      collapsible="offcanvas"
      data-testid="app-sidebar"
      data-workspace-id={workspace.id}
      data-saving={saving || undefined}
    >
      <nav aria-label="Workspace" className="flex size-full flex-col">
        <SidebarHeader className={cn('gap-3 px-2 pt-2', headerClassName)}>
          {/* The toggle's box starts 8px in, like the menu buttons below, so its glyph lines up with
              their icons and "Oat" with their labels. ShellHeader's toggle sits on the same pixels. */}
          <div className={cn('flex h-8 items-center', headerRowClassName)}>
            <SidebarTrigger data-testid="sidebar-header-trigger" />
            <Link
              route={{ view: 'home' }}
              className="text-button-14 text-gray-1000 hover:underline group-data-[collapsible=icon]:hidden"
            >
              Oat
            </Link>
          </div>
          <SidebarMenu className="gap-0.5">
            {primaryAction}
            <SidebarMenuItem>
              <SidebarMenuButton
                tooltip={searchShortcut ? `Search · ${searchShortcut}` : 'Search'}
                onClick={() => (onSearch ? onSearch() : host.navigate({ view: 'search' }))}
              >
                <IconSearch />
                <span>Search</span>
              </SidebarMenuButton>
              {searchShortcut && (
                <SidebarMenuBadge>
                  <Kbd>{searchShortcut}</Kbd>
                </SidebarMenuBadge>
              )}
            </SidebarMenuItem>
          </SidebarMenu>
        </SidebarHeader>
        <SidebarContent className="gap-0">
          {beforeTree}
          <TreeSection area="private" />
          <TreeSection area="shared" />
          <ChatsSection key={workspace.id} />
        </SidebarContent>
        <SidebarFooter>
          <SidebarMenu>
            <SidebarMenuItem>
              <WorkspaceSwitcher accountItems={accountItems} status={footerExtra} />
            </SidebarMenuItem>
          </SidebarMenu>
        </SidebarFooter>
      </nav>
    </Sidebar>
  );
}
