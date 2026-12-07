'use client';

import type { JSONContent } from '@oat/editor';
import { OatEditor, type OatEditorProps } from '@oat/editor/react';
import { visibilityBadge } from '@oat/core/sections';
import { Badge } from '@oat/ui/components/badge';
import { Button } from '@oat/ui/components/button';
import { Spinner } from '@oat/ui/components/spinner';
import {
  IconAlertCircle,
  IconCheck,
  IconEye,
  IconLink,
  IconLock,
  IconUsers,
} from '@tabler/icons-react';
import { createContext, useContext, Fragment, useRef, useState } from 'react';

import { NoteEditConflict } from './conflicts';
import { DocumentActions, DocumentTrashBanner } from './document-actions';
import { PageContainer } from './page';
import type { DocumentDetail } from '@oat/services/dto/api-types';
import { formatDay } from './format';
import { documentNode, titleOf } from './tree';
import { useWorkspaceHost } from './host';
import { useShellData } from './shell-data';
import { type SaveState, type SaveDocument, useAutosave } from './use-autosave';

type WorkspaceAudience = { name: string };

type Editor = Parameters<NonNullable<OatEditorProps['onReady']>>[0];

const isEmptyDoc = (doc: JSONContent) =>
  !doc.content?.length ||
  (doc.content.length === 1 && doc.content[0]!.type === 'paragraph' && !doc.content[0]!.content);

export type PageEditorProps = {
  document: DocumentDetail;
  workspace: WorkspaceAudience;
  children?: React.ReactNode;
  save?: SaveDocument;
  onSaved?: (doc: DocumentDetail, patch: { title?: string; contentJson?: JSONContent }) => void;
};

function usePageEditorState(
  { document: doc, workspace, save, onSaved }: PageEditorProps,
  accountId: string,
) {
  const host = useWorkspaceHost();
  const [title, setTitleState] = useState(doc.title);
  const titleInput = useRef<HTMLTextAreaElement | null>(null);
  const savedTitle = useRef<{ saved: string; sent: string } | null>(null);
  // The editor's content: as loaded, then replaced when an enhancement lands (4.4).
  const [content, setContent] = useState(doc.contentJson);
  const [editorRevision, setEditorRevision] = useState(0);
  const [updatedAt, setUpdatedAt] = useState(doc.updatedAt);
  const editorRef = useRef<Editor | null>(null);
  const trashed = doc.deletedAt !== null;
  const editable = doc.access.edit && !trashed;
  const [autoFocusTitle] = useState(() => editable && !doc.title && isEmptyDoc(doc.contentJson));

  function setTitle(next: string) {
    savedTitle.current = null;
    setTitleState(next);
  }

  function applySavedTitle() {
    const acknowledgement = savedTitle.current;
    if (!acknowledgement) return;
    savedTitle.current = null;
    const { saved, sent } = acknowledgement;
    setTitleState((current) => (current === sent ? saved : current));
  }

  const autosave = useAutosave({
    accountId,
    id: doc.id,
    version: doc.version,
    initial: doc,
    enabled: editable,
    onRestore: (patch) => {
      if (patch.title !== undefined) setTitle(patch.title);
      if (patch.contentJson !== undefined) setContent(patch.contentJson);
    },
    save,
    onTitleSaved: (saved, sent) => {
      savedTitle.current = { saved, sent };
      // Changing a focused textarea would interrupt selection or remove a space just typed.
      if (!titleInput.current?.matches(':focus')) applySavedTitle();
    },
    onSaved: (saved, patch) => {
      setUpdatedAt(saved.updatedAt);
      onSaved?.(saved, patch);
      // The sidebar, breadcrumbs and tab title show the title: re-render the shell.
      if (patch.title !== undefined) host.refresh();
    },
    onResolved: (next, savedPatch) => {
      setTitle(next.title);
      setContent(next.contentJson);
      setEditorRevision((revision) => revision + 1);
      setUpdatedAt(next.updatedAt);
      if (savedPatch) onSaved?.(next, savedPatch);
      host.refresh();
    },
    onExternalChange: (change) => setTitle(change.title),
  });

  return {
    doc,
    workspace,
    title,
    setTitle,
    titleInput,
    applySavedTitle,
    content,
    setContent,
    updatedAt,
    setUpdatedAt,
    editorRef,
    editorRevision,
    trashed,
    editable,
    autoFocusTitle,
    autosave,
  };
}

const PageEditorContext = createContext<ReturnType<typeof usePageEditorState> | null>(null);

export function usePageEditor() {
  const editor = useContext(PageEditorContext);
  if (!editor) throw new Error('usePageEditor must be used within PageEditor.');
  return editor;
}

export function PageEditor(props: PageEditorProps) {
  const { user } = useShellData();
  return (
    <PageEditorSession
      key={JSON.stringify([user.id, props.document.id])}
      {...props}
      accountId={user.id}
    />
  );
}

function PageEditorSession({
  children,
  accountId,
  ...props
}: PageEditorProps & { accountId: string }) {
  const editor = usePageEditorState(props, accountId);
  return <PageEditorContext value={editor}>{children ?? <PageEditorSurface />}</PageEditorContext>;
}

export function PageEditorSurface({
  meta,
  headerActions,
  secondaryActions,
  renderSecondaryActions,
  statusExtra,
  beforeEditor,
  streaming = false,
  taskAssignees,
  Actions = Fragment,
}: {
  meta?: React.ReactNode;
  headerActions?: React.ReactNode;
  secondaryActions?: React.ReactNode;
  renderSecondaryActions?(lifecycle: React.ReactNode): React.ReactNode;
  statusExtra?: React.ReactNode;
  beforeEditor?: React.ReactNode;
  streaming?: boolean;
  taskAssignees?: OatEditorProps['onTaskAssigneeQuery'];
  Actions?: React.ComponentType<{ children: React.ReactNode }>;
}) {
  const {
    doc,
    workspace,
    title,
    setTitle,
    titleInput,
    applySavedTitle,
    content,
    updatedAt,
    editorRef,
    editorRevision,
    trashed,
    editable,
    autoFocusTitle,
    autosave,
  } = usePageEditor();
  const isMeeting = doc.kind === 'meeting';
  const node = documentNode(doc);
  const canType = editable && !autosave.conflict && !autosave.recoveringConflict;
  const shownTitle = autosave.conflict?.local.title ?? title;

  return (
    <PageContainer className="gap-6">
      {trashed && <DocumentTrashBanner node={node} />}

      {!trashed && (
        <Actions>
          <DocumentActions
            node={node}
            secondaryActions={secondaryActions}
            renderSecondaryActions={renderSecondaryActions}
            beforeRemove={autosave.settle}
          >
            {editable && (
              <SaveStatus state={autosave.state} error={autosave.error} onRetry={autosave.retry} />
            )}
            {statusExtra}
            {headerActions}
          </DocumentActions>
        </Actions>
      )}
      <header className="flex flex-col gap-3">
        {/* Named like the sidebar and tab title: an empty field still gives the page a heading. */}
        <h1 aria-label={titleOf({ title: shownTitle, kind: doc.kind })}>
          <textarea
            ref={titleInput}
            aria-label="Title"
            data-testid="document-title"
            value={shownTitle}
            readOnly={!canType}
            placeholder="Untitled"
            rows={1}
            maxLength={200}
            autoFocus={autoFocusTitle}
            className="block w-full resize-none bg-transparent text-heading-32 text-gray-1000 caret-gray-1000 [field-sizing:content] outline-none placeholder:text-gray-700"
            onChange={(event) => {
              if (!canType) return;
              const next = event.target.value.replace(/\n/g, ' ');
              setTitle(next);
              autosave.queue({ title: next });
            }}
            onBlur={applySavedTitle}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                editorRef.current?.commands.focus('start');
              }
            }}
          />
        </h1>
        {isMeeting ? (
          // A meeting brings its own header row (`MeetingMetaRow`): access, time, people in one style.
          meta
        ) : (
          <div className="flex min-h-8 flex-wrap items-center gap-2 text-label-12 text-gray-900">
            <VisibilityBadge visibility={doc.visibility} workspace={workspace} />
            {!trashed && !doc.access.edit && (
              <Badge variant="outline">
                <IconEye data-icon="inline-start" />
                View only
              </Badge>
            )}
            <span className="inline-flex h-6 items-center rounded-md bg-gray-100 px-2.5 text-label-12">
              Edited {formatDay(updatedAt)}
            </span>
            {meta}
          </div>
        )}
      </header>

      {autosave.conflict && <NoteEditConflict autosave={autosave} conflict={autosave.conflict} />}
      {beforeEditor}

      <div hidden={streaming} data-testid="note-editor">
        <OatEditor
          key={editorRevision}
          value={autosave.conflict?.local.contentJson ?? content}
          editable={canType && !streaming}
          aria-label="Note"
          placeholder={editable ? 'Write something, or press / for blocks' : false}
          onReady={(editor) => {
            editorRef.current = editor;
          }}
          onChange={(json) => autosave.queue({ contentJson: json })}
          onTaskAssigneeQuery={taskAssignees}
          className="min-h-64"
        />
      </div>
    </PageContainer>
  );
}

function VisibilityBadge({
  visibility,
  workspace,
}: {
  visibility: DocumentDetail['visibility'];
  workspace: WorkspaceAudience;
}) {
  // The item's own visibility, never the member count: shared with the workspace reads as shared even
  // while I am its only member (D-36).
  const Icon = visibility === 'private' ? IconLock : visibility === 'link' ? IconLink : IconUsers;
  const label = visibilityBadge(visibility, workspace.name);
  return (
    <Badge
      variant="secondary"
      className="h-6 rounded-md px-2.5 text-gray-900"
      data-testid="visibility-badge"
    >
      <Icon data-icon="inline-start" />
      {label}
    </Badge>
  );
}

function SaveStatus({
  state,
  error,
  onRetry,
}: {
  state: SaveState;
  error: string | null;
  onRetry: () => void;
}) {
  const base = 'inline-flex min-h-6 items-center gap-1';
  switch (state) {
    case 'idle':
      return null;
    case 'pending':
    case 'saving':
      return (
        <span className={base} data-testid="save-status" data-state="saving" aria-live="polite">
          <Spinner className="size-3.5" />
          Saving…
        </span>
      );
    case 'saved':
      return (
        <span className={base} data-testid="save-status" data-state="saved" aria-live="polite">
          <IconCheck className="size-3.5" />
          Saved
        </span>
      );
    case 'error':
      return (
        <span
          className={`${base} text-red-900`}
          data-testid="save-status"
          data-state="error"
          role="alert"
          title={error ?? undefined}
        >
          <IconAlertCircle className="size-3.5" />
          Couldn’t save
          <Button size="xs" variant="ghost" className="text-red-900" onClick={onRetry}>
            Retry
          </Button>
        </span>
      );
    case 'conflict':
      return (
        <span
          className={`${base} text-red-900`}
          data-testid="save-status"
          data-state="conflict"
          role="alert"
        >
          <IconAlertCircle className="size-3.5" />
          Not saved · Changed elsewhere
        </span>
      );
  }
}

export { MoreActions } from './document-actions';
