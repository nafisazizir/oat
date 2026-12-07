'use client';

import { Button } from '@oat/ui/components/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@oat/ui/components/dialog';
import { EmptyState } from './page';
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemMedia,
  ItemTitle,
} from '@oat/ui/components/item';
import { IconArrowBackUp, IconFileText, IconNotes, IconTrash } from '@tabler/icons-react';
import { useWorkspaceHost } from './host';
import { useRef, useState } from 'react';

import { type DocumentNode, titleOf } from './tree';

import { useOptimisticTree } from './shell-data';
import { useTreeActions } from './tree-actions';
import { OfflineState } from './offline-state';

const formatDay = (date: string) =>
  new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }).format(
    new Date(date),
  );

/**
 * The trash of the active workspace: documents the user may still read (their own, plus non-private
 * ones for owners/admins), newest first. Restore puts a page back in its folder (or the root if the
 * folder was deleted); "Delete forever" asks once more inline. Both take effect immediately.
 */
export function TrashDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const {
    trashRows: trash,
    trashStatus,
    retryTrash,
    hasMoreTrash,
    loadMoreTrash,
    moreTrashStatus,
  } = useOptimisticTree();
  const { online } = useWorkspaceHost();
  const contentRef = useRef<HTMLDivElement>(null);
  const retrying = trashStatus === 'retrying';

  function moveRestoreFocus(button: HTMLButtonElement) {
    const content = contentRef.current;
    if (!content || button !== button.ownerDocument.activeElement) return;
    const buttons = Array.from(content.querySelectorAll<HTMLButtonElement>('[data-trash-restore]'));
    const index = buttons.indexOf(button);
    const target =
      buttons[index + 1] ??
      buttons[index - 1] ??
      content.querySelector<HTMLButtonElement>('[data-slot="dialog-close"]');
    target?.focus();
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        ref={contentRef}
        data-testid="trash-dialog"
        className="flex max-h-[calc(100dvh-2rem)] flex-col sm:max-w-lg"
        onKeyDownCapture={(event) => {
          if (
            event.key === 'Enter' &&
            event.repeat &&
            event.target instanceof HTMLButtonElement &&
            event.target.matches('[data-trash-restore], [data-slot="dialog-close"]')
          ) {
            event.preventDefault();
          }
        }}
      >
        <DialogHeader className="shrink-0">
          <DialogTitle>Trash</DialogTitle>
          <DialogDescription>Restore pages you deleted, or delete them for good.</DialogDescription>
        </DialogHeader>
        {!online ? (
          <OfflineState />
        ) : trashStatus === 'loading' ? (
          <p role="status">Loading trash…</p>
        ) : trashStatus === 'error' || retrying ? (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p role="alert" className="text-copy-13 text-gray-900">
              Couldn’t load trash.
            </p>
            <Button
              size="sm"
              variant="secondary"
              disabled={retrying}
              focusableWhenDisabled
              onClick={retryTrash}
            >
              {retrying ? 'Retrying…' : 'Retry'}
            </Button>
          </div>
        ) : trash.length === 0 && !hasMoreTrash ? (
          <EmptyState
            icon={IconTrash}
            title="The trash is empty"
            titleAs="h2"
            description="Deleted pages will appear here."
            className="border-0"
          />
        ) : (
          <>
            {trash.length > 0 && (
              <ItemGroup className="-mx-2 max-h-96 min-h-0 gap-0.5 overflow-y-auto">
                {trash.map((node) => (
                  <TrashRow
                    key={node.id}
                    node={node}
                    onNavigate={() => onOpenChange(false)}
                    moveRestoreFocus={moveRestoreFocus}
                  />
                ))}
              </ItemGroup>
            )}
            {hasMoreTrash && (
              <div className="grid shrink-0 gap-2">
                {moreTrashStatus === 'error' && (
                  <p role="alert" className="text-copy-14 text-red-900">
                    Couldn’t load more. Try again.
                  </p>
                )}
                <Button
                  variant="outline"
                  disabled={moreTrashStatus === 'loading'}
                  onClick={loadMoreTrash}
                >
                  {moreTrashStatus === 'loading' ? 'Loading more…' : 'Load more'}
                </Button>
              </div>
            )}
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

function TrashRow({
  node,
  onNavigate,
  moveRestoreFocus,
}: {
  node: DocumentNode;
  onNavigate: () => void;
  moveRestoreFocus: (button: HTMLButtonElement) => void;
}) {
  const { Link } = useWorkspaceHost();
  const { restore, deleteForever } = useTreeActions();
  const [confirming, setConfirming] = useState(false);
  const Icon = node.kind === 'meeting' ? IconNotes : IconFileText;
  const title = titleOf(node);

  return (
    <Item size="xs" role="listitem" className="hover:bg-gray-alpha-100" data-testid="trash-item">
      <ItemMedia variant="icon" className="text-gray-900">
        <Icon />
      </ItemMedia>
      <ItemContent className="min-w-0">
        <ItemTitle className="w-full">
          <Link
            route={{ view: 'document', id: node.id }}
            onClick={onNavigate}
            className="truncate rounded-sm focus-visible:underline focus-visible:outline-none"
          >
            {title}
          </Link>
        </ItemTitle>
        {node.deletedAt && <ItemDescription>Deleted {formatDay(node.deletedAt)}</ItemDescription>}
      </ItemContent>
      {node.access.delete && (
        <ItemActions className="gap-1">
          <Button
            size="sm"
            variant="ghost"
            aria-label={`Restore ${title}`}
            data-trash-restore=""
            onClick={(event) => {
              moveRestoreFocus(event.currentTarget);
              void restore(node);
            }}
          >
            <IconArrowBackUp data-icon="inline-start" />
            Restore
          </Button>
          <Button
            size={confirming ? 'sm' : 'icon-sm'}
            variant={confirming ? 'destructive' : 'ghost'}
            aria-label={confirming ? undefined : `Delete ${title} forever`}
            onClick={() => (confirming ? void deleteForever(node) : setConfirming(true))}
            onBlur={() => setConfirming(false)}
          >
            {confirming ? 'Delete forever' : <IconTrash />}
          </Button>
        </ItemActions>
      )}
    </Item>
  );
}
