'use client';

import { WorkspaceName } from '@oat/services/dto/workspaces';
import { Button } from '@oat/ui/components/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@oat/ui/components/dialog';
import { Field, FieldError, FieldLabel } from '@oat/ui/components/field';
import { Input } from '@oat/ui/components/input';
import { Spinner } from '@oat/ui/components/spinner';
import { useState, useTransition } from 'react';
import { toast } from 'sonner';

import { useWorkspaceHost } from './host';
import { prepareWorkspaceLeave } from './switch-workspace';

/** Minimal "new workspace" dialog: a name, then switch to it. */
export function CreateWorkspaceDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const host = useWorkspaceHost();
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function handleOpenChange(next: boolean) {
    if (!next) setError(null);
    onOpenChange(next);
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent data-testid="create-workspace-dialog" className="sm:max-w-[22.5rem]">
        <form
          className="contents"
          onSubmit={(event) => {
            event.preventDefault();
            const parsed = WorkspaceName.safeParse(
              String(new FormData(event.currentTarget).get('name') ?? ''),
            );
            if (!parsed.success) {
              setError(parsed.error.issues[0]?.message ?? 'Give the workspace a name.');
              return;
            }
            const name = parsed.data;
            startTransition(async () => {
              if (!(await prepareWorkspaceLeave())) return;
              try {
                await host.client.workspaces.create({ name });
              } catch (error) {
                setError(error instanceof Error ? error.message : 'Couldn’t create the workspace.');
                return;
              }
              if (host.confirmNavigation) host.navigate({ view: 'home' }, { confirmed: true });
              else host.navigate({ view: 'home' });
              host.refresh();
              handleOpenChange(false);
              toast.success(`Created ${name}`);
            });
          }}
        >
          <DialogHeader>
            <DialogTitle>Create a workspace</DialogTitle>
            <DialogDescription>
              A separate space for notes, on your own or with others.
            </DialogDescription>
          </DialogHeader>
          <Field data-invalid={error ? true : undefined}>
            <FieldLabel htmlFor="workspace-name">Name</FieldLabel>
            <Input
              id="workspace-name"
              name="name"
              placeholder="Acme Design"
              maxLength={60}
              required
              autoFocus
              disabled={pending}
              onChange={() => {
                if (error) setError(null);
              }}
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? 'workspace-name-error' : undefined}
            />
            {error && <FieldError id="workspace-name-error">{error}</FieldError>}
          </Field>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => handleOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={pending}>
              {pending && <Spinner data-icon="inline-start" />}
              Create workspace
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
