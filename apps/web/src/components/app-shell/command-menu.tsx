'use client';

import { SearchDialog } from '@oat/feature-ui/search';
import { buildHostCommands } from '@oat/feature-ui';
import { useWorkspaceHost, useTreeActions } from '@oat/workspace-ui';
import { toast } from 'sonner';
import { useSidebar } from '@oat/ui/components/sidebar';
import { createContext, useContext, useMemo, useState } from 'react';
import { useAppShortcut } from '@oat/ui/hooks/use-app-shortcut';

import { useTheme } from '../theme-provider';
import { useShellData } from '@oat/workspace-ui/shell-data';
import { useWorkspaceFolders } from '@oat/workspace-ui/tree-actions';
import { useNewNote } from './use-new-note';

type CommandMenuContextValue = { open: boolean; setOpen: (open: boolean) => void };

const CommandMenuContext = createContext<CommandMenuContextValue | null>(null);

export function useCommandMenu() {
  const context = useContext(CommandMenuContext);
  if (!context) throw new Error('useCommandMenu must be used within a CommandMenuProvider.');
  return context;
}

/** Holds the palette's open state and binds ⌘K / Ctrl+K anywhere in the app (including inputs). */
export function CommandMenuProvider({ children }: { children: React.ReactNode }) {
  const [open, setOpen] = useState(false);

  useAppShortcut('palette', () => setOpen((value) => !value));

  const value = useMemo(() => ({ open, setOpen }), [open]);
  return <CommandMenuContext.Provider value={value}>{children}</CommandMenuContext.Provider>;
}

export function CommandMenu() {
  const { open, setOpen } = useCommandMenu();
  const host = useWorkspaceHost();
  const tree = useTreeActions();
  const { toggleSidebar } = useSidebar();
  const { theme, setTheme } = useTheme();
  const newNote = useNewNote();
  const { documents, workspaces, workspace } = useShellData();
  const folders = useWorkspaceFolders(open)?.folders;
  const paletteDocuments = folders?.length
    ? [...new Map([...folders, ...documents].map((node) => [node.id, node])).values()]
    : documents;
  const local = buildHostCommands({
    navigate: host.navigate,
    documents: paletteDocuments,
    workspaces,
    activeWorkspaceId: workspace.id,
    toggleSidebar,
    theme,
    setTheme,
    newPage: tree.canCreate
      ? () => void tree.newPage({ kind: 'page', area: 'private' })
      : undefined,
    newNote: tree.canCreate ? newNote : undefined,
    openTrash: tree.openTrash,
    switchWorkspace: (id) => {
      void host.client.workspaces
        .switchActive(id)
        .then(() => {
          host.navigate({ view: 'home' });
          host.refresh();
        })
        .catch(() => toast.error('Couldn’t switch workspace. Try again.'));
    },
  });
  return <SearchDialog open={open} onOpenChange={setOpen} commandGroups={local} />;
}
