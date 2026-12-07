import type { DesktopUser } from '@oat/core/bridge';
import { cn } from '@oat/ui/lib/utils';
import { AppSidebar, useShellData, useWorkspaceHost } from '@oat/workspace-ui';
import { useState, type ReactNode } from 'react';
import { useMainState } from '../main-state.ts';
import { NewMeetingButton } from '../meetings/new-meeting-button';
import { ConflictsPanel } from '../sync/conflicts-panel';
import { DesktopSearch } from '../windows/shell-menus';
import { useDesktopAccountItems } from './desktop-account-items';
import type { WorkspacesView } from '../workspaces/workspaces-state';

export function DesktopSidebar({
  user,
  lastSyncedAt,
  newMeeting,
  syncLine,
  syncNotice,
  workspaces,
}: {
  user: DesktopUser;
  lastSyncedAt: number | null;
  newMeeting: React.ComponentProps<typeof NewMeetingButton>;
  /** The sync status, always there for assistive tech; not shown. */
  syncLine: ReactNode;
  /** The line the menu shows when sync is not simply caught up. */
  syncNotice: ReactNode;
  workspaces: WorkspacesView;
}) {
  const host = useWorkspaceHost();
  const shell = useShellData();
  const [searchOpen, setSearchOpen] = useState(false);
  const account = useDesktopAccountItems();
  const { active, fallback, needsWorkspace } = workspaces;
  const isMac = /Mac/.test(navigator.platform);
  // Full screen has no traffic lights to clear: the toggle sits at the edge, as on other platforms.
  const fullScreen = useMainState()?.fullScreen;
  const lights = isMac && !fullScreen;
  return (
    <div className="contents" data-testid="signed-in">
      <AppSidebar
        headerClassName={isMac ? 'gap-1 pt-0' : undefined}
        headerRowClassName={
          isMac
            ? cn('app-drag h-10 [&_button]:app-no-drag [&_a]:app-no-drag', lights && 'ps-17.5')
            : undefined
        }
        primaryAction={
          <NewMeetingButton
            {...newMeeting}
            sidebar
            disabled={
              newMeeting.disabled ||
              Boolean(shell.workspace.id && workspaces.active?.id !== shell.workspace.id)
            }
          />
        }
        onSearch={() => setSearchOpen(true)}
        beforeTree={
          <div className="group-data-[collapsible=icon]:hidden">
            <ConflictsPanel refreshKey={lastSyncedAt} />
            {!host.online && (
              <span role="status" className="px-2 text-label-12 text-gray-900">
                Offline
              </span>
            )}
            {(fallback || needsWorkspace) && (
              <p
                role="note"
                className="px-2 text-copy-13 text-gray-900"
                data-testid="workspace-hint"
              >
                {active
                  ? `You can view ${active.name} but not add notes to it. ${fallback ? `New notes go to ${fallback.name}.` : 'Create a workspace to take notes.'}`
                  : 'Create a workspace to take notes.'}
              </p>
            )}
          </div>
        }
        footerExtra={syncNotice}
        accountItems={account.items}
      />
      <span className="sr-only" data-testid="signed-in-email">
        {user.email}
      </span>
      <div className="sr-only">{syncLine}</div>
      <div className="sr-only">{account.feedback}</div>
      <DesktopSearch
        open={searchOpen}
        onOpenChange={setSearchOpen}
        onNewMeeting={newMeeting.onClick}
        canStart={!newMeeting.disabled && !newMeeting.pending}
      />
    </div>
  );
}
