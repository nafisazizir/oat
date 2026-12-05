'use client';

import { useSettings, useWorkspaceAction } from './services';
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
import { Field, FieldLabel } from '@oat/ui/components/field';
import { Input } from '@oat/ui/components/input';
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemTitle,
} from '@oat/ui/components/item';
import { Spinner } from '@oat/ui/components/spinner';
import { IconAlertCircle } from '@tabler/icons-react';
import { useState, useTransition } from 'react';

import { LeaveWorkspaceDialog } from './leave-workspace-dialog';
import { noteExportMessage } from './note-export-message';

function Row({
  title,
  description,
  children,
  stackedAction,
}: {
  title: string;
  description: string;
  children: React.ReactNode;
  stackedAction?: boolean;
}) {
  return (
    <Item
      className={cn(
        'flex-col items-stretch rounded-none border-0 px-0 py-3 sm:flex-row',
        stackedAction ? 'sm:items-start' : 'sm:items-center',
      )}
    >
      <ItemContent className={stackedAction ? 'sm:pt-[9px]' : undefined}>
        <ItemTitle>{title}</ItemTitle>
        <ItemDescription>{description}</ItemDescription>
      </ItemContent>
      <ItemActions>{children}</ItemActions>
    </Item>
  );
}

function DeleteWorkspaceDialog({
  workspace,
  restoreDays,
  blockedReason,
  open,
  onOpenChange,
}: {
  workspace: { id: string; name: string };
  restoreDays: number;
  blockedReason: string | undefined;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { client, onWorkspaceExited } = useSettings();
  const run = useWorkspaceAction();
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const matches = confirm.trim() === workspace.name.trim();

  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) {
          setError(null);
          setConfirm('');
        }
        onOpenChange(next);
      }}
    >
      <AlertDialogContent data-testid="delete-workspace-dialog">
        <form
          className="contents"
          onSubmit={(event) => {
            event.preventDefault();
            if (!matches || pending || blockedReason) return;
            startTransition(async () => {
              const result = await run(
                () => client.workspaces.delete(workspace.id, { confirmName: confirm }),
                false,
              );
              if (!result.ok) setError(result.error);
              else onWorkspaceExited();
            });
          }}
        >
          <AlertDialogHeader>
            <AlertDialogTitle>Delete {workspace.name}?</AlertDialogTitle>
            <AlertDialogDescription>
              {blockedReason ??
                `It disappears for every member right away, with all of its notes. It can be restored for ${restoreDays} days.`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <Field>
            <FieldLabel htmlFor="delete-confirm" className="block">
              Type <span className="text-label-14-mono">{workspace.name}</span> to confirm
            </FieldLabel>
            <Input
              id="delete-confirm"
              value={confirm}
              onChange={(event) => setConfirm(event.target.value)}
              autoComplete="off"
              autoFocus
              spellCheck={false}
              disabled={pending}
            />
          </Field>
          {error && (
            <Alert variant="destructive">
              <IconAlertCircle />
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}
          <AlertDialogFooter>
            <AlertDialogCancel type="button">Cancel</AlertDialogCancel>
            <Button
              type="submit"
              variant="destructive"
              disabled={!matches || pending || Boolean(blockedReason)}
            >
              {pending && <Spinner data-icon="inline-start" />}
              Delete workspace
            </Button>
          </AlertDialogFooter>
        </form>
      </AlertDialogContent>
    </AlertDialog>
  );
}

const LAST_WORKSPACE = 'This is your only workspace. Create or join another one first.';

function ExportNotesRow({ workspaceId }: { workspaceId: string }) {
  const { exportNotes } = useSettings();
  const [result, setResult] = useState<NoteExportResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  return (
    <Row
      title="Export my notes"
      description="Download the notes you created here as Markdown in a ZIP file."
      stackedAction
    >
      <div className="flex min-w-0 flex-col items-start gap-2 sm:w-[190px]">
        <Button
          variant="outline"
          disabled={pending}
          onClick={() =>
            startTransition(async () => {
              setResult(null);
              setError(null);
              try {
                setResult(await exportNotes(workspaceId));
              } catch {
                setError('Couldn’t export your notes. Nothing was downloaded — try again.');
              }
            })
          }
        >
          {pending && <Spinner data-icon="inline-start" />}
          Export my notes
        </Button>
        <p
          role="status"
          className={cn(
            'text-copy-13 empty:hidden',
            result?.truncated ? 'text-amber-900' : 'text-gray-900',
          )}
        >
          {result ? noteExportMessage(result) : null}
        </p>
        {error && (
          <p role="alert" className="text-copy-13 text-red-900">
            {error}
          </p>
        )}
      </div>
    </Row>
  );
}

/**
 * Leave (anyone but the last owner) and delete (owners) — neither for the viewer's last workspace (D-36),
 * which the rows say instead of only disabling their buttons.
 */
export function WorkspaceDangerZone({
  workspace,
  canLeave,
  canDelete,
  isOwner,
  lastWorkspace,
  restoreDays,
}: {
  workspace: { id: string; name: string };
  canLeave: boolean;
  canDelete: boolean;
  isOwner: boolean;
  lastWorkspace: boolean;
  restoreDays: number;
}) {
  const { client, exportNotes, onWorkspaceExited, recordingActive } = useSettings();
  const blockedReason = recordingActive
    ? 'Stop recording before leaving or deleting a workspace.'
    : undefined;
  const run = useWorkspaceAction();
  const [leaveOpen, setLeaveOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);

  return (
    <>
      <ItemGroup role="group" className="gap-0">
        <ExportNotesRow workspaceId={workspace.id} />
        <Row
          title="Leave workspace"
          description={
            canLeave
              ? (blockedReason ?? 'You’ll lose access to its shared notes.')
              : lastWorkspace
                ? LAST_WORKSPACE
                : 'You’re the only owner. Make someone else an owner before you leave.'
          }
        >
          <Button
            variant="ghost"
            className="text-red-900 hover:bg-red-100 hover:text-red-1000"
            disabled={!canLeave || Boolean(blockedReason)}
            onClick={() => setLeaveOpen(true)}
          >
            Leave workspace
          </Button>
        </Row>
        {(canDelete || isOwner) && (
          <Row
            title="Delete workspace"
            description={
              canDelete
                ? (blockedReason ?? `Removes it for everyone. Restorable for ${restoreDays} days.`)
                : LAST_WORKSPACE
            }
          >
            <Button
              variant="ghost"
              className="text-red-900 hover:bg-red-100 hover:text-red-1000"
              disabled={!canDelete || Boolean(blockedReason)}
              data-testid="delete-workspace"
              onClick={() => setDeleteOpen(true)}
            >
              Delete workspace
            </Button>
          </Row>
        )}
      </ItemGroup>
      <LeaveWorkspaceDialog
        workspace={workspace}
        open={leaveOpen}
        blockedReason={blockedReason}
        onOpenChange={setLeaveOpen}
        download={() => exportNotes(workspace.id)}
        onLeave={async () => {
          const result = await run(() => client.workspaces.leave(workspace.id), false);
          if (result.ok) onWorkspaceExited();
          return result;
        }}
      />
      {canDelete && (
        <DeleteWorkspaceDialog
          workspace={workspace}
          restoreDays={restoreDays}
          blockedReason={blockedReason}
          open={deleteOpen}
          onOpenChange={setDeleteOpen}
        />
      )}
    </>
  );
}
