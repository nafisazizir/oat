'use client';

import type { NoteExportResult } from '@oat/core/note-export';
import { cn } from '@oat/ui';
import { Alert, AlertDescription } from '@oat/ui/components/alert';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@oat/ui/components/alert-dialog';
import { Button } from '@oat/ui/components/button';
import { Spinner } from '@oat/ui/components/spinner';
import { IconAlertCircle, IconDownload } from '@tabler/icons-react';
import { useState, useTransition } from 'react';

import { noteExportMessage } from './note-export-message';

type Exporting =
  | { state: 'idle' | 'working' }
  | { state: 'done'; result: NoteExportResult }
  | { state: 'failed'; message: string };

const EXPORT_FAILED = 'Couldn’t export your notes. Nothing was downloaded — try again.';

/**
 * "Leave <workspace>?" confirmation (D-36). It says what leaving costs — access to everything in the
 * workspace, the leaver's private notes included; they stay behind, unreadable to anyone else — and offers
 * "Export my notes" first: a zip of Markdown of the notes they created there (`/api/workspaces/:id/export`,
 * which decides on the server what is theirs). On success the server action redirects to Home (another of
 * the user's workspaces active); a refusal (the only owner, or their only workspace) is shown in the dialog.
 */
export function LeaveWorkspaceDialog({
  workspace,
  open,
  blockedReason,
  onOpenChange,
  onLeave,
  download,
  downloadLocation = 'file',
}: {
  workspace: { id: string; name: string };
  open: boolean;
  blockedReason?: string;
  onOpenChange: (open: boolean) => void;
  onLeave: () => Promise<{ ok: true } | { ok: false; error: string }>;
  download: () => Promise<NoteExportResult | null>;
  downloadLocation?: 'downloads' | 'file';
}) {
  const [error, setError] = useState<string | null>(null);
  const [exporting, setExporting] = useState<Exporting>({ state: 'idle' });
  const [pending, startTransition] = useTransition();

  // The server decides what is mine (`/api/workspaces/:id/export`). Fetched rather than linked, so the
  // dialog can tell a saved file from a refusal (signed out, too many exports, a server error).
  async function exportNotes() {
    setExporting({ state: 'working' });
    try {
      const result = await download();
      setExporting(result === null ? { state: 'idle' } : { state: 'done', result });
    } catch (error) {
      setExporting({
        state: 'failed',
        message: error instanceof Error ? error.message : EXPORT_FAILED,
      });
    }
  }

  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) {
          setError(null);
          setExporting({ state: 'idle' });
        }
        onOpenChange(next);
      }}
    >
      <AlertDialogContent data-testid="leave-workspace-dialog">
        <AlertDialogHeader>
          <AlertDialogTitle>Leave {workspace.name}?</AlertDialogTitle>
          <AlertDialogDescription>
            {blockedReason ??
              `You’ll lose access to everything in ${workspace.name}, including your private notes. They stay behind in the workspace, where nobody else can read them, and you won’t be able to open them again.`}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <div className="flex flex-col items-start gap-3" data-testid="leave-export">
          <p className="text-copy-14 text-gray-900">
            To keep a copy, export the notes you created here first. You get a zip of Markdown
            files.
          </p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={exporting.state === 'working'}
            onClick={() => void exportNotes()}
            data-testid="export-notes"
          >
            {exporting.state === 'working' ? (
              <Spinner data-icon="inline-start" />
            ) : (
              <IconDownload data-icon="inline-start" />
            )}
            Export my notes
          </Button>
          {/* Says what happened, only once it is known: saved, or why not. */}
          <p
            role="status"
            className={cn(
              'text-copy-13 empty:hidden',
              exporting.state === 'done' && exporting.result.truncated
                ? 'text-amber-900'
                : 'text-gray-900',
            )}
          >
            {exporting.state === 'done'
              ? noteExportMessage(exporting.result, downloadLocation) +
                (exporting.result.count > 0 ? ' Check the file before you leave.' : '')
              : null}
          </p>
          {exporting.state === 'failed' && (
            <p role="alert" className="text-copy-13 text-red-900" data-testid="export-error">
              {exporting.message}
            </p>
          )}
        </div>
        {error && (
          <Alert variant="destructive">
            <IconAlertCircle />
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <Button
            type="button"
            variant="destructive"
            disabled={pending || Boolean(blockedReason)}
            onClick={() =>
              startTransition(async () => {
                const result = await onLeave();
                if (!result.ok) setError(result.error);
                else onOpenChange(false);
              })
            }
          >
            {pending && <Spinner data-icon="inline-start" />}
            Leave workspace
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
