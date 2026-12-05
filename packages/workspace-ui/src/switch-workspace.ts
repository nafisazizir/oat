import type { WorkspaceHost } from './host';

export type WorkspaceLeaveGuard = () => boolean | Promise<boolean>;

const leaveGuards = new Set<WorkspaceLeaveGuard>();

/**
 * Registers a draft-protection check run before leaving the current workspace (e.g. flushing
 * pending autosave edits or confirming unsaved form changes). Return `false` to cancel the switch.
 */
export function registerBeforeWorkspaceLeave(guard: WorkspaceLeaveGuard): () => void {
  leaveGuards.add(guard);
  return () => {
    leaveGuards.delete(guard);
  };
}

/** Runs all active draft-protection guards before leaving the current workspace. */
export async function prepareWorkspaceLeave(): Promise<boolean> {
  for (const guard of [...leaveGuards]) {
    if (!(await guard())) return false;
  }
  return true;
}

type SwitchHost = Pick<
  WorkspaceHost,
  'client' | 'navigate' | 'refresh' | 'switchWorkspace' | 'confirmNavigation'
>;

/**
 * Single workspace-switch operation shared by the sidebar switcher and command palettes:
 * runs draft protection, switches the active workspace, routes Home, and refreshes shell data.
 * Returns `false` if a draft-protection guard cancelled leaving the current workspace.
 */
export async function switchWorkspace(
  host: SwitchHost,
  workspaceId: string,
  options?: { onBeforeSwitch?: () => void },
): Promise<boolean> {
  if (!(await prepareWorkspaceLeave())) return false;
  options?.onBeforeSwitch?.();
  if (host.switchWorkspace) await host.switchWorkspace(workspaceId);
  else await host.client.workspaces.switchActive(workspaceId);
  if (host.confirmNavigation) host.navigate({ view: 'home' }, { confirmed: true });
  else host.navigate({ view: 'home' });
  host.refresh();
  return true;
}
