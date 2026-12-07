'use client';

import { Button } from '@oat/ui/components/button';
import { Spinner } from '@oat/ui/components/spinner';
import {
  DOCUMENT_CHANGED_EVENT,
  type DocumentChangedDetail,
} from '@oat/workspace-ui/document-events';
import { IconArrowUpRight, IconRefresh, IconSend } from '@tabler/icons-react';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';

import { isApiError } from './chat-client';
import type { NotionDocumentStatus } from '@oat/services/dto/api-types';
import { formatDay } from './format';
import { useFeatureUi } from './provider';

/**
 * "Send to Notion" / "Update in Notion" on the document page (8.1), with a link to the Notion copy once the
 * note was sent. Loads its status after mount (`GET /api/documents/:id/notion`) and renders nothing when
 * Notion isn't set up on the server. Without a connection or target it explains what to do in a toast that
 * links to Settings → Integrations.
 */
export function NotionExportButton({
  documentId,
  beforeSend,
  wrap,
  fallback,
  onOpenIntegrations,
  openExternal,
}: {
  documentId: string;
  /** Flush pending edits so Notion gets what's on screen. */
  beforeSend?: () => Promise<void | boolean>;
  onOpenIntegrations(): void;
  openExternal?(url: string): void;
  /** Places the control (e.g. in a "More actions" popover, 9.3b); only called when Notion is set up. */
  wrap?: (control: React.ReactNode) => React.ReactNode;
  fallback?: React.ReactNode;
}) {
  const { client } = useFeatureUi();
  const open =
    openExternal ??
    ((url: string) => {
      window.open(url, '_blank', 'noopener');
    });
  const [status, setStatus] = useState<NotionDocumentStatus | null>(null);
  const [sending, setSending] = useState(false);
  const [savedRevision, setSavedRevision] =
    useState<Pick<DocumentChangedDetail, 'id' | 'version'>>();

  useEffect(() => {
    let cancelled = false;
    client.documents
      .notion(documentId)
      .then((s) => !cancelled && setStatus(s))
      .catch(() => undefined); // no control rather than a broken one
    return () => {
      cancelled = true;
    };
  }, [documentId, client]);

  useEffect(() => {
    function onDocumentChanged(event: Event) {
      const { id, version } = (event as CustomEvent<DocumentChangedDetail>).detail;
      if (id !== documentId) return;
      setSavedRevision((previous) =>
        previous?.id === id && previous.version >= version ? previous : { id, version },
      );
    }
    window.addEventListener(DOCUMENT_CHANGED_EVENT, onDocumentChanged);
    return () => window.removeEventListener(DOCUMENT_CHANGED_EVENT, onDocumentChanged);
  }, [documentId]);

  if (!status?.configured) return fallback ?? null;
  const exported = status.export;
  const changedSince =
    exported &&
    (exported.changedSince ||
      (savedRevision?.id === documentId && savedRevision.version > exported.pushedVersion));

  const toSettings = (message: string, description: string, label = 'Open settings') =>
    toast.error(message, {
      description,
      action: { label, onClick: onOpenIntegrations },
    });

  async function send() {
    const connection = status?.connection;
    if (!connection) {
      return toSettings(
        'Connect Notion first',
        'Connect a Notion workspace in Settings → Integrations, then send this note.',
        'Connect Notion',
      );
    }
    if (connection.needsReconnect) {
      return toSettings(
        'Reconnect Notion',
        'Oat can no longer reach your Notion workspace.',
        'Reconnect',
      );
    }
    if (!connection.target) {
      return toSettings(
        'Choose where notes go',
        'Pick a Notion page or database in Settings → Integrations.',
        'Choose',
      );
    }
    setSending(true);
    try {
      if ((await beforeSend?.()) === false)
        throw new Error('Your latest edits aren’t saved yet. Try again once they are.');
      const result = await client.documents.pushToNotion(documentId, {
        timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      });
      setStatus((s) =>
        s
          ? {
              ...s,
              export: {
                url: result.url,
                pushedAt: result.pushedAt,
                pushedVersion: result.pushedVersion,
                changedSince: false,
              },
            }
          : s,
      );
      const action = { label: 'Open', onClick: () => open(result.url) };
      if (result.created) {
        toast.success('Sent to Notion', {
          description: `In “${connection.target.title || 'Untitled'}”.`,
          action,
        });
      } else {
        toast.success('Updated in Notion', { action });
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Please try again.';
      if (
        isApiError(error, 'notion_reconnect') ||
        isApiError(error, 'notion_no_target') ||
        isApiError(error, 'notion_not_connected')
      ) {
        // The server's view changed (revoked, target gone): refresh ours.
        client.documents.notion(documentId).then(setStatus, () => undefined);
        toSettings('Couldn’t send to Notion', message);
      } else {
        toast.error('Couldn’t send to Notion', { description: message });
      }
    } finally {
      setSending(false);
    }
  }

  const control = (
    <div className="contents" data-testid="notion-export">
      {exported?.url && (
        <Button
          size="sm"
          variant="ghost"
          role="link"
          nativeButton={false}
          render={
            <a
              href={exported.url}
              onClick={
                openExternal
                  ? (event) => {
                      event.preventDefault();
                      if (exported.url) openExternal(exported.url);
                    }
                  : undefined
              }
              target="_blank"
              rel="noopener noreferrer"
            />
          }
          data-testid="notion-link"
          title={`Sent to Notion ${formatDay(exported.pushedAt)}`}
        >
          <IconArrowUpRight aria-hidden data-icon="inline-start" />
          {changedSince ? 'Notion copy is older' : `In Notion · ${formatDay(exported.pushedAt)}`}
        </Button>
      )}
      <Button
        size="sm"
        variant="ghost"
        onClick={() => void send()}
        disabled={sending}
        data-testid="notion-send"
      >
        {sending ? (
          <Spinner data-icon="inline-start" />
        ) : exported ? (
          <IconRefresh data-icon="inline-start" />
        ) : (
          <IconSend data-icon="inline-start" />
        )}
        {exported ? 'Update in Notion' : 'Send to Notion'}
      </Button>
    </div>
  );
  return wrap ? wrap(control) : control;
}
