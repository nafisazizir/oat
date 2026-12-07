'use client';

import { Button } from '@oat/ui/components/button';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@oat/ui/components/alert-dialog';
import { Spinner } from '@oat/ui/components/spinner';
import { IconHistory } from '@tabler/icons-react';
import { type ReactNode, useState } from 'react';
import { toast } from 'sonner';

import { EnhanceButton } from './enhance-controls';
import { type HistorySelection, NoteHistoryDialog } from './note-history';
import type { Enhancement } from './use-enhancement';
import type { NoteVersions, ReplaceKind } from './use-note-versions';

const SAVED = 'Your current note is saved in Note history first, so you can bring it back.';

/** D-20: what to say before replacing a note that matches nothing stored (the user's own edits). */
const CONFIRM: Record<ReplaceKind, { title: string; description: string; action: string }> = {
  regenerate: {
    title: 'Regenerate over your edits?',
    description: `You changed this note since it was enhanced. Regenerating replaces it with new notes written from your own lines and the transcript. ${SAVED}`,
    action: 'Regenerate',
  },
  undo: {
    title: 'Undo over your edits?',
    description: `This puts back the notes you wrote before the last enhancement and replaces the changes you made since. ${SAVED}`,
    action: 'Undo enhancement',
  },
  redo: {
    title: 'Redo over your edits?',
    description: `This puts the enhanced notes back and replaces the changes you made since the undo. ${SAVED}`,
    action: 'Redo',
  },
  restore: {
    title: 'Replace your edited note?',
    description: `Restoring replaces the current note, including the changes you made to it. ${SAVED}`,
    action: 'Restore',
  },
  enhanced: {
    title: 'Use the enhanced version?',
    description: `This replaces the current note, including the changes made while the AI was writing. ${SAVED}`,
    action: 'Use enhanced version',
  },
};

/** The note was saved elsewhere: the editor now shows that version, and the replace would replace it. */
const CHANGED_ELSEWHERE = {
  title: 'This note changed elsewhere',
  description: `It was saved somewhere else since you opened it. Continuing replaces that latest version. ${SAVED}`,
};

/** When the check itself failed: ask anyway (fail safe), without claiming there are edits. */
const UNCHECKED = {
  title: 'Replace the current note?',
  description:
    'Oat couldn’t check whether this note has changes that aren’t in Note history. If it does, they’ll be saved there before the note is replaced.',
};

/**
 * Splits the enhance UI so the Enhance / Enhanced button sits inline in the metadata row under the title,
 * History sits inside the top-bar More menu, and the history + D-20 replace-confirm dialogs stay mounted
 * alongside the note.
 */
export function useEnhanceControls({
  enhancement,
  versions,
}: {
  enhancement: Enhancement;
  versions: NoteVersions;
}) {
  const latest = versions.list?.versions[0];
  const hasHistory = Boolean(latest || versions.list?.snapshots.length);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [selection, setSelection] = useState<HistorySelection>({ kind: 'original' });

  const openHistory = (next: HistorySelection) => {
    setSelection(next);
    setHistoryOpen(true);
    void versions.refresh();
  };

  const restore = (target: HistorySelection) => {
    void versions.guard('restore', async (baseVersion) => {
      const list = versions.list;
      let ok: boolean;
      let message: string;
      if (target.kind === 'original') {
        const newest = (await versions.refresh())?.versions[0];
        if (!newest) return;
        ok = await versions.restore(newest.id, 'notes', baseVersion);
        message = 'Your original notes are back';
      } else if (target.kind === 'snapshot') {
        ok = await versions.restore(target.id, 'output', baseVersion);
        message = 'Your edited note is back';
      } else {
        ok = await versions.restore(target.id, 'output', baseVersion);
        const number = list?.versions.find((v) => v.id === target.id)?.number;
        message = number ? `Version ${number} restored` : 'Version restored';
      }
      if (!ok) return;
      setHistoryOpen(false);
      toast.success(message);
    });
  };

  const pending = versions.pending;
  const copy = pending
    ? {
        ...CONFIRM[pending.kind],
        ...(pending.changedElsewhere ? CHANGED_ELSEWHERE : pending.unchecked ? UNCHECKED : {}),
      }
    : null;

  const busy = enhancement.state.phase === 'starting' || enhancement.state.phase === 'streaming';
  const showEnhance = versions.historyStatus !== 'loading' || Boolean(latest) || busy;
  const enhanceButton = (workspaceId: string): ReactNode =>
    showEnhance && (
      <EnhanceButton
        enhancement={enhancement}
        workspaceId={workspaceId}
        regenerate={Boolean(latest)}
        currentTemplate={latest?.templateName}
        size="sm"
        onStart={(input) =>
          void versions.guard('regenerate', (_baseVersion, fresh) => {
            toast.dismiss(versions.toastId);
            // "Regenerate" repeats the newest version's template unless one was picked.
            const newest = fresh ? fresh.versions[0] : latest;
            const templateId = input?.templateId ?? newest?.templateId ?? undefined;
            void enhancement.start(templateId ? { ...input, templateId } : input);
          })
        }
      />
    );

  const historyAction: ReactNode =
    versions.historyStatus === 'error' ? (
      <Button
        size="sm"
        variant="ghost"
        aria-label="Couldn’t load history. Retry"
        onClick={versions.retry}
      >
        <IconHistory data-icon="inline-start" />
        <span className="text-gray-900">Couldn’t load history</span>
        <span className="ms-auto ps-2 text-gray-1000">Retry</span>
      </Button>
    ) : versions.historyStatus === 'loading' ? (
      <div
        role="status"
        className="flex h-8 items-center gap-1 border border-transparent ps-2.5 pe-3 text-button-14 text-gray-900"
      >
        <Spinner aria-hidden />
        Loading history…
      </div>
    ) : hasHistory ? (
      <Button
        size="sm"
        variant="ghost"
        data-testid="history-button"
        onClick={() =>
          openHistory(latest ? { kind: 'version', id: latest.id } : { kind: 'original' })
        }
      >
        <IconHistory data-icon="inline-start" />
        History
      </Button>
    ) : null;

  const dialogs: ReactNode = (
    <>
      <NoteHistoryDialog
        open={historyOpen}
        onOpenChange={setHistoryOpen}
        versions={versions}
        selection={selection}
        onSelect={setSelection}
        onRestore={restore}
      />

      <AlertDialog
        open={pending !== null}
        onOpenChange={(open) => !open && versions.cancelPending()}
      >
        <AlertDialogContent data-testid="replace-confirm">
          {copy && (
            <>
              <AlertDialogHeader>
                <AlertDialogTitle>{copy.title}</AlertDialogTitle>
                <AlertDialogDescription>{copy.description}</AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel onClick={versions.cancelPending}>Cancel</AlertDialogCancel>
                <AlertDialogAction
                  data-testid="replace-confirm-action"
                  onClick={versions.confirmPending}
                >
                  {copy.action}
                </AlertDialogAction>
              </AlertDialogFooter>
            </>
          )}
        </AlertDialogContent>
      </AlertDialog>
    </>
  );

  return { enhanceButton, historyAction, dialogs };
}

export function EnhanceToolbar({
  enhancement,
  versions,
  workspaceId,
  renderSecondaryActions = (history) => history,
}: {
  enhancement: Enhancement;
  versions: NoteVersions;
  workspaceId: string;
  renderSecondaryActions?: (history: ReactNode) => ReactNode;
}) {
  const { enhanceButton, historyAction, dialogs } = useEnhanceControls({ enhancement, versions });
  return (
    <>
      {enhanceButton(workspaceId)}
      {renderSecondaryActions(historyAction)}
      {dialogs}
    </>
  );
}
