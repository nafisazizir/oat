import { OatApiError } from '@oat/client';
import { BlockFocus } from '@oat/editor/react';
import {
  EmptyState,
  JoinWorkspace,
  InviteResponse,
  PageContainer,
  ShellFolderView,
  TemplatesGallery,
  TemplateView,
  NewTemplateView,
  useShellData,
  useWorkspaceHost,
  type AppRoute,
  type DocumentNode,
} from '@oat/workspace-ui';
import { Button } from '@oat/ui/components/button';
import { Skeleton } from '@oat/ui/components/skeleton';
import { IconCloudOff, IconFile } from '@tabler/icons-react';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { api } from '../lib/api';
import type { MeetingNoteSummary } from '@oat/core/bridge';
import { call } from '../bridge';
import { FeatureViews } from '../windows/feature-views';
import { AssistantPageEditor } from './page-assistant';

type DocumentDetail = Awaited<ReturnType<typeof api.documents.get>>;

function RouteFrame({
  recordingControls,
  children,
}: {
  recordingControls?: ReactNode;
  children: ReactNode;
}) {
  return (
    <>
      {recordingControls}
      <div className="flex min-h-0 flex-1 flex-col overflow-auto" data-selectable>
        {children}
      </div>
    </>
  );
}

export function OfflineWorkspaceView() {
  const host = useWorkspaceHost();
  return (
    <PageContainer>
      <EmptyState
        icon={IconCloudOff}
        title="You’re offline"
        titleAs="h1"
        description="Pages, folders and templates come back when you reconnect."
      >
        <Button variant="outline" onClick={host.refresh}>
          Try again
        </Button>
      </EmptyState>
    </PageContainer>
  );
}

export function DesktopRoutesView({
  route,
  notes,
  meeting,
  recordingControls,
}: {
  route: AppRoute;
  notes: readonly MeetingNoteSummary[] | null;
  meeting: ReactNode;
  recordingControls?: ReactNode;
}) {
  const shell = useShellData();
  if (route.view === 'home') return meeting;
  if (route.view === 'document') {
    if (
      route.query?.kind === 'meeting' ||
      notes?.some((n) => n.documentId === route.id) ||
      [...shell.documents, ...shell.trash].some((n) => n.id === route.id && n.kind === 'meeting')
    )
      return meeting;
  }
  if (route.view === 'document') {
    const node = shell.documents.find((n) => n.id === route.id);
    if (node?.kind === 'folder') {
      return (
        <FolderRoute
          key={`${route.id}:${shell.workspace.id}`}
          node={node}
          workspaceId={shell.workspace.id}
          recordingControls={recordingControls}
        />
      );
    }
    return (
      <DocumentRoute
        key={`${route.id}:${shell.workspace.id}`}
        id={route.id}
        blockId={route.query?.block}
        meeting={meeting}
        recordingControls={recordingControls}
      />
    );
  }
  return (
    <RouteFrame recordingControls={recordingControls}>
      <ServerRoutes route={route} />
    </RouteFrame>
  );
}

function ServerRoutes({ route }: { route: AppRoute }) {
  const host = useWorkspaceHost();
  if (['templates', 'template', 'template-new'].includes(route.view) && !host.online)
    return <OfflineWorkspaceView />;
  switch (route.view) {
    case 'templates':
      return <TemplatesGallery />;
    case 'template':
      return <TemplateView templateId={route.id} />;
    case 'template-new':
      return <NewTemplateView />;
    case 'tasks':
    case 'assistant':
    case 'search':
      return <FeatureViews route={route} />;
    case 'join':
      return <JoinRoute />;
    case 'invite':
      return <JoinRoute token={route.token} />;
    default:
      return null;
  }
}

function JoinRoute({ token }: { token?: string }) {
  const host = useWorkspaceHost();
  const { user } = useShellData();
  const { client, refresh, navigate } = host;
  const onHome = useCallback(
    async (joined?: boolean) => {
      if (joined) {
        const { activeWorkspaceId } = await client.workspaces.list();
        await call('sync:now');
        if (activeWorkspaceId)
          await call('workspaces:set-active', { workspaceId: activeWorkspaceId });
      }
      refresh();
      if (token) await call('navigation:clear');
      navigate({ view: 'home' });
    },
    [client, refresh, navigate, token],
  );
  return (
    <div className="m-auto w-full max-w-[25.5rem] px-6 py-10">
      {token ? (
        <InviteResponse
          key={token}
          client={client}
          token={token}
          onHome={onHome}
          onSwitchAccount={() => call('auth:sign-out')}
        />
      ) : (
        <JoinWorkspace client={client} email={user.email} onHome={onHome} />
      )}
    </div>
  );
}

function FolderRoute({
  node,
  workspaceId,
  recordingControls,
}: {
  node: DocumentNode;
  workspaceId: string;
  recordingControls?: ReactNode;
}) {
  const host = useWorkspaceHost();
  return (
    <RouteFrame recordingControls={recordingControls}>
      {!host.online ? (
        <OfflineWorkspaceView />
      ) : (
        <ShellFolderView
          folder={{
            id: node.id,
            workspaceId,
            parentId: node.parentId,
            ownerId: node.ownerId,
            name: node.title,
            visibility: node.visibility === 'private' ? 'private' : 'workspace',
            createdAt: node.updatedAt,
            updatedAt: node.updatedAt,
            access: node.access,
          }}
        />
      )}
    </RouteFrame>
  );
}

function DocumentRoute({
  id,
  blockId,
  meeting,
  recordingControls,
}: {
  id: string;
  blockId?: string;
  meeting: ReactNode;
  recordingControls?: ReactNode;
}) {
  const shell = useShellData();
  const host = useWorkspaceHost();
  const [data, setData] = useState<DocumentDetail | null>(null);
  const [error, setError] = useState<{ message: string; retryable?: boolean } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const inTrash = shell.trash.some((node) => node.id === id);
  const retry = () => {
    setData(null);
    setError(null);
    setAttempt((current) => current + 1);
  };
  useEffect(() => {
    if (!host.online) return;
    let active = true;
    void api.documents.get(id).then(
      (doc) => {
        if (active) {
          setData(doc);
          setError(null);
        }
      },
      (error: unknown) => {
        if (!active || (error instanceof OatApiError && error.status === 0)) return;
        setError(
          error instanceof OatApiError
            ? { message: error.message, retryable: error.status >= 500 && error.status < 600 }
            : { message: 'Couldn’t load this page.' },
        );
      },
    );
    return () => {
      active = false;
    };
  }, [id, shell.workspace.id, inTrash, host.online, attempt]);
  if (!host.online && !data)
    return (
      <RouteFrame recordingControls={recordingControls}>
        <OfflineWorkspaceView />
      </RouteFrame>
    );
  if (error)
    return (
      <RouteFrame recordingControls={recordingControls}>
        <PageContainer>
          <EmptyState
            icon={IconFile}
            title="Page unavailable"
            titleAs="h1"
            description={error.message}
          >
            {error.retryable && (
              <Button variant="outline" onClick={retry}>
                Retry
              </Button>
            )}
          </EmptyState>
        </PageContainer>
      </RouteFrame>
    );
  if (!data)
    return (
      <RouteFrame recordingControls={recordingControls}>
        <PageContainer className="gap-6" aria-busy>
          <Skeleton className="h-8 w-48" />
          <Skeleton className="h-10 w-3/4" />
          <Skeleton className="h-64 w-full" />
        </PageContainer>
      </RouteFrame>
    );
  return data.kind === 'meeting' ? (
    meeting
  ) : (
    <RouteFrame recordingControls={recordingControls}>
      {!host.online && (
        <div
          role="status"
          className="flex items-center gap-2 px-6 py-2 text-copy-13 text-amber-900"
        >
          <IconCloudOff className="size-4" aria-hidden />
          You’re offline. Keep this page open; unsaved edits will retry when you reconnect.
        </div>
      )}
      <AssistantPageEditor
        document={data}
        workspace={shell.workspaces.find((w) => w.id === data.workspaceId) ?? shell.workspace}
      />
      <BlockFocus blockId={blockId} />
    </RouteFrame>
  );
}
