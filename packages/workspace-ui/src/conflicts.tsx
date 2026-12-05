'use client';

import { useMemo, useState, type ReactNode } from 'react';
import { IconCopy } from '@tabler/icons-react';
import { diffLines } from '@oat/core/sync';
import { toMarkdown } from '@oat/editor/markdown';
import type { DocumentDetail } from '@oat/services/dto/api-types';
import { jsonEqual } from '@oat/services/json-equal';
import { Alert, AlertAction, AlertDescription, AlertTitle } from '@oat/ui/components/alert';
import { Button } from '@oat/ui/components/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@oat/ui/components/dialog';
import { Skeleton } from '@oat/ui/components/skeleton';
import { Spinner } from '@oat/ui/components/spinner';
import { cn } from '@oat/ui';
import type { useAutosave } from './use-autosave';

const compareColumns = 'grid max-h-[60vh] grid-cols-1 gap-4 overflow-auto sm:grid-cols-2';
type ConflictVersion = Pick<DocumentDetail, 'title' | 'contentJson'>;

export type ConflictLine = { text: string; changed: boolean };
export type ConflictComparison = {
  original: ConflictLine[] | null;
  copy: ConflictLine[];
  originalLabel?: string;
  canKeepCopy: boolean;
  canKeepOriginal: boolean;
  permissionMessage?: string;
};
export function ConflictNotice({
  title,
  children,
  onCompare,
  actions,
}: {
  title: string;
  children: ReactNode;
  onCompare?(): void;
  actions?: ReactNode;
}) {
  return (
    <Alert role="status" className="border-gray-alpha-400 bg-background-200 [&>svg]:text-amber-900">
      <IconCopy className="text-amber-900" aria-hidden />
      <AlertTitle className="text-gray-1000">{title}</AlertTitle>
      <AlertDescription className="text-gray-900">{children}</AlertDescription>
      {onCompare && (
        <AlertAction>
          <Button size="sm" variant="secondary" onClick={onCompare}>
            Compare
          </Button>
        </AlertAction>
      )}
      {actions && <div className="col-start-2 mt-2 flex flex-wrap gap-2">{actions}</div>}
    </Alert>
  );
}

export function NoteEditConflict({
  conflict,
  autosave,
}: {
  conflict: { local: ConflictVersion; remote: ConflictVersion | null };
  autosave: Pick<
    ReturnType<typeof useAutosave>,
    'error' | 'resolving' | 'loadLatest' | 'keepLocal'
  >;
}) {
  const { local, remote } = conflict;
  const { error, resolving, loadLatest, keepLocal } = autosave;
  const [open, setOpen] = useState(false);
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'failed'>('idle');
  const diff = useMemo(() => {
    if (!open) return null;
    const localMarkdown = toMarkdown(local.contentJson);
    const localLines = [local.title, ...localMarkdown.split('\n')];
    if (!remote) {
      return {
        left: null,
        right: localLines.map((text) => ({ text, changed: false })),
        hiddenBodyChanges: false,
      };
    }
    const remoteMarkdown = toMarkdown(remote.contentJson);
    return {
      ...diffLines([remote.title, ...remoteMarkdown.split('\n')], localLines),
      hiddenBodyChanges:
        localMarkdown === remoteMarkdown && !jsonEqual(local.contentJson, remote.contentJson),
    };
  }, [local, remote, open]);

  async function copy() {
    try {
      const markdown = toMarkdown(local.contentJson);
      await navigator.clipboard.writeText([local.title, markdown].filter(Boolean).join('\n\n'));
      setCopyState('copied');
    } catch {
      setCopyState('failed');
    }
  }

  const copyButton = (
    <Button size="sm" variant="outline" onClick={() => void copy()}>
      Copy my edits
    </Button>
  );
  const discard = (
    <Button size="sm" variant="outline" disabled={resolving} onClick={() => void loadLatest()}>
      Discard &amp; use latest
    </Button>
  );
  const feedback = (
    <>
      {copyState === 'copied' && (
        <p role="status" className="text-copy-14">
          Copied
        </p>
      )}
      {copyState === 'failed' && (
        <p role="alert" className="text-copy-14 text-red-900">
          Couldn’t copy your edits. Select the text in Compare versions to copy it manually.
        </p>
      )}
      {error && (
        <p role="alert" className="text-copy-14 text-red-900">
          {error}
        </p>
      )}
    </>
  );

  return (
    <>
      <ConflictNotice
        title="This note changed elsewhere"
        actions={
          <>
            <Button size="sm" variant="secondary" onClick={() => setOpen(true)}>
              Compare versions
            </Button>
            {copyButton}
            {discard}
          </>
        }
      >
        Your edits aren’t saved. Editing is paused while you decide which version to use.
        {!open && feedback}
      </ConflictNotice>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent
          className="sm:max-w-4xl"
          data-testid="note-edit-compare"
          aria-busy={resolving}
        >
          <DialogHeader>
            <DialogTitle>Compare versions</DialogTitle>
            <DialogDescription>
              Keeping your edits replaces the fields you changed. Copy your edits first if you want
              to use parts of both versions.
            </DialogDescription>
          </DialogHeader>
          {diff && (
            <div className={compareColumns}>
              <ConflictSide label="Your unsaved edits" lines={diff.right} testId="compare-local" />
              <ConflictSide
                label="Latest saved version"
                lines={diff.left}
                testId="compare-remote"
                unavailable="The latest saved version wasn’t included. You can still copy your edits."
              />
            </div>
          )}
          {diff?.hiddenBodyChanges && (
            <p role="note" className="text-copy-14 text-gray-900">
              The note bodies look the same in this comparison, but their editor data differs.
              Keeping your edits can replace changes that aren’t shown here.
            </p>
          )}
          {open && feedback}
          <DialogFooter>
            {copyButton}
            {discard}
            <Button size="sm" disabled={resolving || !remote} onClick={() => void keepLocal()}>
              Keep my edits
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

export function ConflictCompareDialog({
  open,
  onOpenChange,
  data,
  loadError,
  onRetry,
  error,
  pending,
  onKeep,
  notice,
}: {
  open: boolean;
  onOpenChange(open: boolean): void;
  data?: ConflictComparison | null;
  loadError?: string | null;
  onRetry?(): void;
  error?: string | null;
  pending: 'copy' | 'original' | null;
  onKeep(which: 'copy' | 'original'): void;
  notice?: ReactNode;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-4xl" data-testid="conflict-compare">
        <DialogHeader>
          <DialogTitle>Compare versions</DialogTitle>
          <DialogDescription>
            Highlighted lines are only in one version. To merge by hand, copy what you need into the
            note, then keep the other version.
          </DialogDescription>
        </DialogHeader>
        {notice}
        {loadError ? (
          <div role="alert" className="flex flex-col items-start gap-2 text-copy-14 text-red-900">
            <p>{loadError}</p>
            {onRetry && (
              <Button variant="secondary" onClick={onRetry}>
                Try again
              </Button>
            )}
          </div>
        ) : data ? (
          <div className={compareColumns}>
            <ConflictSide
              label={data.originalLabel ?? 'Other version'}
              lines={data.original}
              testId="compare-original"
            />
            <ConflictSide label="This copy" lines={data.copy} testId="compare-copy" />
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-4" aria-busy>
            {['Other version', 'This copy'].map((label) => (
              <section key={label} className="flex min-w-0 flex-col gap-2">
                <h3 className="text-label-12 text-gray-900">{label}</h3>
                <div className="flex flex-col gap-2 rounded-md border border-gray-alpha-400 bg-background-200 p-3">
                  <Skeleton className="h-4 w-2/3" />
                  <Skeleton className="h-4 w-full" />
                  <Skeleton className="h-4 w-5/6" />
                </div>
              </section>
            ))}
          </div>
        )}
        <p role="alert" className="text-copy-14 text-red-900 empty:hidden">
          {error ?? data?.permissionMessage}
        </p>
        {error && onRetry && !loadError && (
          <Button variant="secondary" onClick={onRetry}>
            Compare again
          </Button>
        )}
        <DialogFooter>
          <Button
            variant="outline"
            disabled={!data?.canKeepOriginal || pending !== null}
            onClick={() => onKeep('original')}
          >
            {pending === 'original' && <Spinner data-icon="inline-start" />}Keep other version
          </Button>
          <Button disabled={!data?.canKeepCopy || pending !== null} onClick={() => onKeep('copy')}>
            {pending === 'copy' && <Spinner data-icon="inline-start" />}Keep this copy
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
function ConflictSide({
  label,
  lines,
  testId,
  unavailable = 'The note this was copied from is gone.',
}: {
  label: string;
  lines: ConflictLine[] | null;
  testId: string;
  unavailable?: string;
}) {
  return (
    <section className="flex min-w-0 flex-col gap-2" data-testid={testId}>
      <h3 className="text-label-13 text-gray-900">{label}</h3>
      <div
        className="rounded-md border border-gray-alpha-400 bg-background-200 p-3 text-copy-14 text-gray-1000"
        data-selectable
      >
        {lines === null ? (
          <p className="text-gray-900">{unavailable}</p>
        ) : (
          lines.map((line, i) => (
            <p
              key={i}
              className={cn(
                'min-h-5 whitespace-pre-wrap break-words',
                i === 0 && 'text-label-14',
                line.changed && '-mx-1 rounded-sm bg-amber-200 px-1',
              )}
            >
              {line.text}
            </p>
          ))
        )}
      </div>
    </section>
  );
}
