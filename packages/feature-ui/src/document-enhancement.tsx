'use client';

import type { JSONContent } from '@oat/editor';
import { useEffect } from 'react';
import { toast } from 'sonner';
import { EnhanceError } from './enhance-controls';
import { EnhancePreview } from './enhance-preview';
import { useEnhanceControls } from './enhance-toolbar';
import { useEnhancement } from './use-enhancement';
import { noteToastId, useNoteVersions } from './use-note-versions';

export type DocumentBody = { version: number; contentJson: JSONContent; updatedAt: string };
export type ApplyDocument = (document: DocumentBody) => Promise<void>;
export type DocumentWriteAdapter = {
  settle(): Promise<boolean>;
  currentVersion(): number;
  prepareApply(): ApplyDocument;
};

export function useDocumentEnhancement({
  documentId,
  loadedVersion,
  enabled,
  editable,
  host,
}: {
  documentId: string;
  loadedVersion: number;
  enabled: boolean;
  editable: boolean;
  host: DocumentWriteAdapter;
}) {
  const versions = useNoteVersions({
    documentId,
    enabled: enabled && editable,
    settle: host.settle,
    currentVersion: host.currentVersion,
    prepareApply: host.prepareApply,
    onRestored: (doc) => host.prepareApply()(doc),
  });
  // This note's toast actions act on this editor: they go when it does.
  useEffect(() => () => void toast.dismiss(noteToastId(documentId)), [documentId]);
  const enhancement = useEnhancement({
    documentId,
    loadedVersion,
    enabled,
    beforeStart: host.settle,
    prepareApply: host.prepareApply,
    onCompleted: async ({ enhancement: run, doc }, apply) => {
      if (run.applied && run.documentVersion !== null) {
        if (!apply) throw new Error('Reload this note before applying the enhanced version.');
        await apply({
          version: run.documentVersion,
          contentJson: doc,
          updatedAt: run.completedAt ?? new Date().toISOString(),
        });
        void versions.refresh();
        toast.success('Notes enhanced', {
          id: noteToastId(documentId),
          description: 'Your own lines stay in full ink; what the AI added is softer.',
          ...(editable ? { action: { label: 'Undo', onClick: () => versions.undo() } } : {}),
        });
      } else {
        void versions.refresh();
        if (editable)
          toast('This note changed while the AI was writing', {
            id: `enhanced-${run.id}`,
            description: 'Your edits were kept. The enhanced version is saved too.',
            duration: Infinity,
            action: {
              label: 'Use enhanced version',
              // A restore of this run's output: version-checked, and the note it replaces is kept in history.
              onClick: () =>
                void versions.guard('enhanced', async (baseVersion) => {
                  if (await versions.restore(run.id, 'output', baseVersion))
                    toast.success('Enhanced version in use', {
                      id: noteToastId(documentId),
                      description: 'The note it replaced is in Note history.',
                    });
                }),
            },
          });
      }
    },
  });
  const controls = useEnhanceControls({ enhancement, versions });
  return {
    enhancement,
    versions,
    enhance: controls.enhanceButton,
    historyAction: controls.historyAction,
    streaming: enhancement.state.phase === 'streaming',
    beforeEditor: (
      <>
        <EnhanceError enhancement={enhancement} />
        {enhancement.state.phase === 'streaming' && (
          <EnhancePreview output={enhancement.state.preview} />
        )}
        {enabled && editable && controls.dialogs}
      </>
    ),
  };
}
