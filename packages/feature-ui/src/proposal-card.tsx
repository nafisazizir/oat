'use client';

import { cn } from '@oat/ui';
import { Alert, AlertAction, AlertDescription } from '@oat/ui/components/alert';
import { Badge } from '@oat/ui/components/badge';
import { Button } from '@oat/ui/components/button';
import { Spinner } from '@oat/ui/components/spinner';
import { IconAlertTriangle, IconCheck, IconRotateClockwise, IconX } from '@tabler/icons-react';
import { useState } from 'react';

import { isApiError } from './chat-client';
import type { ChatProposal } from '@oat/services/dto/chat';

import { TargetLink, useFeatureUi } from './provider';
import { useAssistantIntegration, type ProposalApplication } from './assistant-integration';
import { useChatSession } from './session-context';

/**
 * A proposed edit (D-27: `updateDocument` only proposes). Shows the target note's title and every change as
 * plain-text before/after — never only the model's own summary, which injected content could steer. Approve
 * applies it at the version it was made against; if the note changed since, the server refuses (409) and the
 * card offers to ask again.
 */
export function ProposalCard({
  messageId,
  proposal,
  question,
}: {
  messageId: string;
  proposal: ChatProposal;
  /** The question that produced it, for "Re-run". */
  question: string | undefined;
}) {
  const session = useChatSession();
  const { client, notify, navigate } = useFeatureUi();
  const integration = useAssistantIntegration();
  const [busy, setBusy] = useState<'approve' | 'reject' | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [decisionStatus, setDecisionStatus] = useState<ChatProposal['status'] | null>(null);
  const [refreshStatus, setRefreshStatus] = useState<'idle' | 'error' | 'loading'>('idle');
  const title = session.sources.documents[proposal.documentId]?.title;
  const status = proposal.status === 'pending' ? (decisionStatus ?? 'pending') : proposal.status;

  async function retryRefresh() {
    setRefreshStatus('loading');
    setRefreshStatus((await session.refresh(messageId)) ? 'idle' : 'error');
  }

  async function decide(decision: 'approve' | 'reject') {
    const threadId = session.threadId();
    if (!threadId || busy) return;
    setBusy(decision);
    setNotice(null);
    if (decision === 'reject') setDecisionStatus('rejected');
    let application: ProposalApplication | null = null;
    let decided = false;
    try {
      if (decision === 'approve')
        application = (await integration.prepareProposal?.(proposal)) ?? null;
      const result = await client.chat.decideProposal(threadId, proposal.id, { decision });
      decided = true;
      setDecisionStatus(result.proposal.status);
      if (decision === 'approve') {
        if (application && result.document) {
          await application.applied(result);
          notify.success('Change applied to this note');
        } else {
          notify.success('Change applied', {
            description: title,
            action: {
              label: 'Open note',
              onClick: () => navigate({ kind: 'document', id: proposal.documentId }),
            },
          });
        }
      }
    } catch (error) {
      if (decision === 'reject') {
        setDecisionStatus(null);
        if (!isApiError(error, 'proposal_closed')) {
          notify.error('Couldn’t reject the change', {
            description: isApiError(error) ? error.message : 'Something went wrong. Try again.',
          });
        }
      } else if (isApiError(error, 'stale_version') || isApiError(error, 'proposal_closed')) {
        // The new status (stale / already decided) comes back with the thread.
      } else if (isApiError(error)) {
        setNotice(error.message);
      } else {
        setNotice(error instanceof Error ? error.message : 'Something went wrong. Try again.');
      }
    } finally {
      application?.release();
      if (!(await session.refresh(messageId)) && decided) setRefreshStatus('error');
      setBusy(null);
    }
  }

  return (
    <section
      data-testid="proposal-card"
      data-status={status}
      aria-label="Suggested edit"
      className="flex flex-col gap-3 rounded-xl border border-gray-alpha-400 p-3"
    >
      <header className="flex min-h-9 items-start gap-2">
        <div className="flex min-w-0 flex-1 flex-col">
          <span className="text-label-12 text-gray-900">Suggested edit to</span>
          {title ? (
            <TargetLink
              target={{ kind: 'document', id: proposal.documentId }}
              className="truncate text-heading-14 text-gray-1000 underline-offset-2 hover:underline"
              data-testid="proposal-document"
            >
              {title}
            </TargetLink>
          ) : (
            <span className="text-heading-14 text-gray-900">A note you can’t open anymore</span>
          )}
        </div>
        <StatusBadge status={status} />
      </header>

      <ol className="flex flex-col gap-2">
        {proposal.changes.map((change, i) => (
          <li key={`${change.blockId}-${i}`} className="flex flex-col gap-1 text-copy-14">
            <DiffLine kind="before" text={change.before} />
            <DiffLine kind="after" text={change.after} />
          </li>
        ))}
      </ol>

      {proposal.summary && <p className="text-copy-13 text-gray-900">{proposal.summary}</p>}

      {status === 'pending' && (
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" onClick={() => void decide('approve')} disabled={busy !== null}>
            {busy === 'approve' ? (
              <Spinner data-icon="inline-start" />
            ) : (
              <IconCheck data-icon="inline-start" />
            )}
            Approve
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={() => void decide('reject')}
            disabled={busy !== null}
          >
            <IconX data-icon="inline-start" />
            Reject
          </Button>
        </div>
      )}

      {(status === 'stale' || status === 'failed') && (
        <Alert role="status" className="border-amber-400 bg-amber-100">
          <IconAlertTriangle className="text-amber-900" />
          <AlertDescription>
            {status === 'stale'
              ? 'The note changed since this suggestion, so it wasn’t applied.'
              : 'This change no longer fits the note.'}
          </AlertDescription>
          {question && (
            <AlertAction>
              <Button
                size="sm"
                variant="outline"
                disabled={session.busy}
                onClick={() => session.ask(question)}
              >
                <IconRotateClockwise data-icon="inline-start" />
                Re-run
              </Button>
            </AlertAction>
          )}
        </Alert>
      )}

      {refreshStatus !== 'idle' && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p role="status" className="text-copy-13 text-gray-900">
            {refreshStatus === 'error'
              ? 'Couldn’t refresh this suggestion.'
              : 'Refreshing suggestion…'}
          </p>
          <Button
            size="sm"
            variant="outline"
            disabled={refreshStatus === 'loading'}
            onClick={() => void retryRefresh()}
          >
            Retry refresh
          </Button>
        </div>
      )}

      {notice && (
        <p role="alert" className="text-copy-13 text-red-900">
          {notice}
        </p>
      )}
    </section>
  );
}

function DiffLine({ kind, text }: { kind: 'before' | 'after'; text: string }) {
  const before = kind === 'before';
  return (
    <p
      data-diff={kind}
      className={cn(
        'grid grid-cols-[1rem_1fr] rounded-md px-2 py-1 break-words whitespace-pre-wrap',
        before ? 'bg-red-100 text-gray-900' : 'bg-green-100 text-gray-1000',
      )}
    >
      <span aria-hidden className={cn('select-none', before ? 'text-red-900' : 'text-green-900')}>
        {before ? '−' : '+'}
      </span>
      <span>
        <span className="sr-only">{before ? 'Before: ' : 'After: '}</span>
        {before ? <del className="decoration-red-700">{text || '(empty)'}</del> : text || '(empty)'}
      </span>
    </p>
  );
}

function StatusBadge({ status }: { status: ChatProposal['status'] }) {
  switch (status) {
    case 'pending':
      return <Badge variant="secondary">Needs your approval</Badge>;
    case 'applied':
      return (
        <Badge variant="secondary">
          <IconCheck data-icon="inline-start" />
          Applied
        </Badge>
      );
    case 'rejected':
      return <Badge variant="outline">Rejected</Badge>;
    case 'stale':
      return <Badge variant="outline">Not applied</Badge>;
    case 'failed':
      return <Badge variant="outline">No longer applies</Badge>;
  }
}
