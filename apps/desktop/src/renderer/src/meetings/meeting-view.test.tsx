// @vitest-environment jsdom
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { RecordingSnapshot } from '@oat/core/bridge';
import { LocalStore } from '@oat/local-store';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { MeetingNotes } from '../../../main/meeting-notes.ts';
import { MeetingView } from './meeting-view.tsx';
import { bumpMeetingsVersion } from './meetings-state.ts';
import type { NoteAutosave } from './note-autosave.ts';
import type { ReactNode } from 'react';

vi.mock('@oat/feature-ui/assistant', async (original) => ({
  ...(await original<object>()),
  DocumentAssistant: ({ children }: { children: ReactNode }) => children,
}));
vi.mock('@oat/workspace-ui/host', () => ({ useWorkspaceHost: () => ({ navigate: vi.fn() }) }));
vi.mock('@oat/workspace-ui/shell-data', () => ({ useShellData: () => ({ trash: [] }) }));
vi.mock('../workspace/meeting-actions', () => ({
  MeetingActions: ({
    renderSecondaryActions,
  }: {
    renderSecondaryActions?(lifecycle: ReactNode): ReactNode;
  }) => renderSecondaryActions?.(null),
}));
vi.mock('@oat/feature-ui/document', () => ({
  NotionExportButton: () => null,
  useDocumentEnhancement: () => ({
    streaming: false,
    beforeEditor: null,
    enhance: () => <button data-testid="enhance-button">Enhance</button>,
    historyAction: null,
  }),
}));

const model = vi.hoisted(() => ({
  note: null as unknown,
  loaded: true,
  call: vi.fn(),
  failure: undefined as string | undefined,
  retry: vi.fn(),
  segments: [] as { id: string; source: 'mic'; startMs: number; endMs: number; text: string }[],
  scroll: vi.fn(),
}));
vi.mock('../bridge.ts', () => ({
  bridge: () => ({ subscribe: () => () => {} }),
  call: model.call,
  BridgeCallError: class extends Error {},
}));
vi.mock('@oat/editor/react', async (original) => ({
  ...(await original<object>()),
  OatEditor: () => (
    <div className="oat-editor">
      <p data-id="block">Editor</p>
    </div>
  ),
}));
vi.mock('../recording-state.ts', () => ({
  useTranscript: () => ({ meetingId: null, segments: [], loaded: true, failed: false }),
}));
vi.mock('../auto-stop/auto-stop-state.ts', () => ({ useMeetingGrace: () => null }));
vi.mock('../workspaces/workspaces-state.ts', () => ({ useWorkspaces: () => ({ active: null }) }));
vi.mock('./post-meeting.tsx', () => ({ PipelineWatcher: () => null }));
vi.mock('../recording/transcript-panel.tsx', () => ({
  TranscriptPanel: ({ focusId, onSelect }: { focusId?: string; onSelect?(s: unknown): void }) => (
    <>
      <p data-testid="focused" data-focus-id={focusId}>
        Transcript content
      </p>
      <button onClick={() => onSelect?.({ id: 'other', startMs: 9999 })}>Pick other</button>
    </>
  ),
}));
vi.mock('./meetings-state.ts', async (original) => ({
  ...(await original<object>()),
  useMeetingNote: () => ({
    note: model.note,
    loaded: model.loaded,
    failure: model.failure,
    retry: model.retry,
  }),
  useTranscriptStatus: () => null,
  registerFlush: () => () => {},
}));
const note = {
  documentId: 'doc',
  meetingId: 'meeting',
  workspaceId: 'own',
  workspaceName: 'Ada’s workspace',
  title: 'Weekly sync',
  contentJson: { type: 'doc', content: [] },
  visibility: 'private',
  editable: true,
  recordedHere: true,
  trashed: false,
  startedAt: '2026-11-21T10:00:00Z',
  endedAt: '2026-11-21T10:30:00Z',
  updatedAt: '2026-11-21T10:30:00Z',
  participants: [],
  calendarEvent: null,
};
const props = {
  userId: 'alice',
  drafts: new Map<string, NoteAutosave>(),
  documentId: 'doc',
  snapshot: null,
  options: null,
  input: 'sidecar',
  onInputChange: () => {},
};
beforeEach(() => {
  localStorage.clear();
  props.drafts.clear();
  model.note = note;
  model.loaded = true;
  model.call.mockReset().mockImplementation(async () => ({ segments: model.segments }));
  model.scroll.mockReset();
  model.retry.mockReset();
  model.failure = undefined;
  model.segments = [];
  vi.stubGlobal('CSS', { escape: (id: string) => id });
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  Element.prototype.scrollIntoView = model.scroll;
  vi.stubGlobal('requestAnimationFrame', (fn: () => void) => {
    fn();
    return 1;
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('calm meeting surface', () => {
  it('recovers the title after leaving during a failed SQLite save, without retyping it', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'oat-meeting-draft-'));
    const path = join(directory, 'notes.sqlite');
    const store = new LocalStore({ path, busyTimeoutMs: 5 });
    const lock = new DatabaseSync(path);
    const saves = vi.fn();
    const input = () => screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Title' });
    const storedTitle = () => store.document(note.documentId)?.title;
    const load = () => {
      const row = store.document(note.documentId)!;
      model.note = { ...note, title: row.title, contentJson: row.contentJson };
    };
    try {
      store.applyPull(
        {
          changes: [
            {
              op: 'upsert',
              table: 'workspace',
              row: { id: note.workspaceId, name: note.workspaceName, role: 'owner' },
            },
          ],
          cursor: 'fixture',
          hasMore: false,
          workspaceIds: [note.workspaceId],
        },
        null,
      );
      store.createMeeting({
        meetingId: note.meetingId,
        documentId: note.documentId,
        workspaceId: note.workspaceId,
        ownerId: props.userId,
        title: note.title,
        startedAt: note.startedAt,
      });
      const notes = new MeetingNotes({
        store: () => store,
        userId: () => props.userId,
        sync: { kick() {} },
        onChange() {},
      });
      model.call.mockImplementation(async (channel, args) => {
        if (channel !== 'meeting:save') return { segments: [] };
        try {
          return notes.save(args.documentId, args.base, args);
        } finally {
          saves(args.title);
        }
      });
      load();
      const view = render(<MeetingView {...props} />);
      fireEvent.change(input(), { target: { value: 'Unlocked control' } });
      await waitFor(() => expect(storedTitle()).toBe('Unlocked control'));
      load();
      view.rerender(<MeetingView {...props} />);

      lock.exec('BEGIN IMMEDIATE');
      fireEvent.change(input(), { target: { value: 'Keep this title' } });
      await waitFor(() =>
        expect(screen.getByTestId('save-status').title).toMatch(/database is locked/i),
      );
      model.note = null;
      view.rerender(<MeetingView {...props} documentId={null} />);
      expect(screen.queryByTestId('note-title')).toBeNull();
      await waitFor(() =>
        expect(saves.mock.calls).toEqual([
          ['Unlocked control'],
          ['Keep this title'],
          ['Keep this title'],
        ]),
      );
      expect(storedTitle()).toBe('Unlocked control');
      lock.exec('ROLLBACK');

      load();
      view.rerender(<MeetingView {...props} />);
      expect(input().value).toBe('Keep this title');
      await waitFor(() => expect(storedTitle()).toBe('Keep this title'));
    } finally {
      cleanup();
      lock.close();
      store.close();
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it('lets a note stop its recording while the start request is pending', async () => {
    let finishStart!: () => void;
    const starting = new Promise<void>((resolve) => (finishStart = resolve));
    model.call.mockImplementation((channel) =>
      channel === 'recording:start' ? starting : Promise.resolve({ segments: model.segments }),
    );
    const snapshot: RecordingSnapshot = {
      seq: 0,
      status: 'idle',
      meetingId: 'meeting',
      input: 'sidecar',
      fixture: null,
      startedAt: null,
      elapsedMs: 0,
      elapsedAt: 0,
      levels: { mic: null, system: null },
      stt: { mic: 'idle', system: 'idle' },
      issues: [],
    };
    const view = render(<MeetingView {...props} snapshot={snapshot} />);
    const group = screen.getByRole('group', { name: 'Transcript and recording controls' });
    expect(screen.getByTestId('transcript-toggle').parentElement).toBe(group);
    expect(screen.getByRole('button', { name: 'Continue recording' }).parentElement).toBe(group);
    await userEvent.click(screen.getByRole('button', { name: 'Continue recording' }));
    expect(model.call).toHaveBeenCalledWith('recording:start', {
      input: 'sidecar',
      meetingId: 'meeting',
    });
    view.rerender(<MeetingView {...props} snapshot={{ ...snapshot, status: 'starting' }} />);
    expect(model.call).toHaveBeenCalledWith('meeting:transcript', { documentId: 'doc' });
    expect(group.querySelectorAll(':scope > [data-slot]')).toHaveLength(3);
    expect(screen.getByRole('button', { name: 'Stop recording' }).parentElement).toBe(group);
    expect(screen.queryByTestId('recording-elapsed')).toBeNull();
    await userEvent.click(screen.getByTestId('transcript-toggle'));
    expect(screen.getByTestId('note-dock-row').hidden).toBe(true);
    const footer = screen.getByTestId('transcript-panel').querySelector('footer');
    expect(footer?.contains(screen.getByTestId('transcript-toggle'))).toBe(true);
    const stop = screen.getByRole('button', { name: 'Stop recording' });
    expect(stop.closest('footer')).toBe(footer);
    await userEvent.click(stop);
    expect(model.call).toHaveBeenCalledWith('recording:stop');
    await act(async () => finishStart());
  });

  it('defaults closed and groups recording with the toggle; persists open for this user', async () => {
    const first = render(<MeetingView {...props} />);
    expect(screen.queryByTestId('transcript-panel')).toBeNull();
    expect(
      screen.getByTestId('note-bottom-bar').contains(screen.getByTestId('recording-bar')),
    ).toBe(true);
    await userEvent.click(screen.getByTestId('transcript-toggle'));
    expect(screen.getByTestId('transcript-panel')).toBeTruthy();
    expect(screen.getByTestId('note-bottom-bar').parentElement).toBe(
      screen.getByRole('region', { name: 'Meeting' }),
    );
    expect(
      screen.getByTestId('note-bottom-bar').contains(screen.getByTestId('transcript-panel')),
    ).toBe(true);
    expect(localStorage.getItem('oat.desktop.transcript.open:alice')).toBe('true');
    first.unmount();
    render(<MeetingView {...props} />);
    await waitFor(() => expect(screen.getByTestId('transcript-panel')).toBeTruthy());
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByTestId('transcript-panel')).toBeNull();
    expect(localStorage.getItem('oat.desktop.transcript.open:alice')).toBe('false');
  });
  it('reads a finished transcript on open and refreshes only when it is next shown', async () => {
    model.segments = [{ id: 'segment', source: 'mic', startMs: 0, endMs: 2000, text: 'Hello' }];
    render(<MeetingView {...props} />);
    const reads = () => model.call.mock.calls.filter(([name]) => name === 'meeting:transcript');
    const toggle = () => screen.getByTestId('transcript-toggle');
    expect(reads()).toHaveLength(0);
    expect(toggle().getAttribute('aria-label')).toBe('Transcript');

    await userEvent.click(toggle());
    await waitFor(() => expect(toggle().getAttribute('aria-label')).toBe('Transcript, 1 lines'));
    expect(reads()).toEqual([['meeting:transcript', { documentId: 'doc' }]]);
    await userEvent.click(toggle());
    await userEvent.click(toggle());
    expect(reads()).toHaveLength(1);

    await userEvent.click(toggle());
    model.segments = [...model.segments, { ...model.segments[0]!, id: 'added' }];
    act(() => bumpMeetingsVersion());
    expect(reads()).toHaveLength(1);
    await userEvent.click(toggle());
    await waitFor(() => expect(toggle().getAttribute('aria-label')).toBe('Transcript, 2 lines'));
    expect(reads()).toHaveLength(2);
  });
  it('does not inherit another user’s open state and supports the close button and pill', async () => {
    localStorage.setItem('oat.desktop.transcript.open:bob', 'true');
    render(<MeetingView {...props} />);
    expect(screen.queryByTestId('transcript-panel')).toBeNull();
    await userEvent.click(screen.getByTestId('transcript-toggle'));
    await userEvent.click(screen.getByRole('button', { name: 'Hide transcript' }));
    expect(screen.queryByTestId('transcript-panel')).toBeNull();
    await userEvent.click(screen.getByTestId('transcript-toggle'));
    await userEvent.click(screen.getByTestId('transcript-toggle'));
    expect(screen.queryByTestId('transcript-panel')).toBeNull();
  });
  it('keeps missing and loading note states reachable', () => {
    model.note = null;
    model.loaded = false;
    const view = render(<MeetingView {...props} />);
    expect(screen.getByTestId('note-loading')).toBeTruthy();
    model.loaded = true;
    view.rerender(<MeetingView {...props} />);
    expect(screen.getByText('Page not found')).toBeTruthy();
  });
  it.each([
    ['missing', 'Page not found'],
    ['offline', 'This meeting isn’t available offline'],
    ['error', 'Couldn’t load this meeting'],
  ])('renders %s with retry', (failure, title) => {
    model.note = null;
    model.failure = failure;
    render(<MeetingView {...props} />);
    expect(screen.getByText(title!)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(model.retry).toHaveBeenCalledOnce();
  });
  it('defers transcript focus until load, opens the panel, and re-focuses identical citations', async () => {
    model.note = null;
    model.loaded = false;
    const focus = { seg: 'segment', t: '9', block: 'block' };
    const view = render(<MeetingView {...props} focus={focus} focusRevision={1} />);
    model.note = note;
    model.loaded = true;
    model.segments = [{ id: 'segment', source: 'mic', startMs: 1000, endMs: 2000, text: 'Hello' }];
    view.rerender(<MeetingView {...props} focus={focus} focusRevision={1} />);
    await waitFor(() =>
      expect(screen.getByTestId('focused').getAttribute('data-focus-id')).toBe('segment'),
    );
    expect(model.call).toHaveBeenCalledWith('meeting:transcript', { documentId: 'doc' });
    expect(model.scroll).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole('button', { name: 'Pick other' }));
    expect(screen.getByTestId('focused').getAttribute('data-focus-id')).toBe('other');
    view.rerender(<MeetingView {...props} focus={focus} focusRevision={2} />);
    await waitFor(() =>
      expect(screen.getByTestId('focused').getAttribute('data-focus-id')).toBe('segment'),
    );
    expect(model.scroll).toHaveBeenCalledTimes(2);
  });
  it('places the dev audio selector as a rounded lg control on the far right of the transcript footer and hides playback/saved status', async () => {
    render(
      <MeetingView
        {...props}
        options={{ fixtures: ['standup-short'], defaultInput: 'sidecar', defaultFixture: null }}
      />,
    );
    expect(screen.queryByText('Saved on this Mac')).toBeNull();
    expect(screen.queryByTestId('audio-input')).toBeNull();
    await userEvent.click(screen.getByTestId('transcript-toggle'));
    expect(screen.queryByTestId('playback')).toBeNull();
    expect(screen.queryByTestId('playback-audio')).toBeNull();
    const audioInput = screen.getByTestId('audio-input');
    const footer = screen.getByTestId('transcript-panel').querySelector('footer');
    expect(audioInput.closest('footer')).toBe(footer);
    expect(audioInput.getAttribute('data-size')).toBe('lg');
    expect(audioInput.className).toContain('rounded-full');
    expect(audioInput.parentElement?.className).toContain('ms-auto');
  });
  it('renders Enhance inline in the metadata header and omits post-meeting header controls', () => {
    render(<MeetingView {...props} />);
    const header = screen.getByTestId('meeting-header');
    expect(header.contains(screen.getByTestId('enhance-button'))).toBe(true);
    expect(screen.queryByTestId('meeting-grace')).toBeNull();
    expect(screen.queryByTestId('pipeline-status')).toBeNull();
  });

  it('uses the pill dock buttons without meters or live pill when recording on Home', () => {
    const liveSnapshot: RecordingSnapshot = {
      seq: 1,
      status: 'recording',
      meetingId: 'meeting',
      input: 'sidecar',
      fixture: null,
      startedAt: Date.now() - 13_000,
      elapsedMs: 13_000,
      elapsedAt: Date.now(),
      levels: { mic: { rmsDb: -18, peakDb: -10 }, system: { rmsDb: -24, peakDb: -14 } },
      stt: { mic: 'open', system: 'open' },
      issues: [],
    };
    render(<MeetingView {...props} documentId={null} snapshot={liveSnapshot} />);
    const group = screen.getByRole('group', { name: 'Recording controls' });
    expect(group.className).toContain('rounded-full');
    const pause = screen.getByRole('button', { name: 'Pause' });
    const stop = screen.getByRole('button', { name: 'Stop recording' });
    expect(pause.parentElement).toBe(group);
    expect(stop.parentElement).toBe(group);
    expect(pause.textContent).toBe('');
    expect(stop.textContent).toBe('');
    expect(pause.className).toContain('rounded-full');
    expect(stop.className).toContain('rounded-full');
    expect(screen.queryByTestId('recording-elapsed')).toBeNull();
    expect(screen.queryByTestId('level-mic')).toBeNull();
    expect(screen.queryByTestId('level-system')).toBeNull();
    expect(screen.queryByTestId('stt-status')).toBeNull();
  });

  it('keeps the pill spinner at icon-lg height when stopping alone on Home', () => {
    const stoppingSnapshot: RecordingSnapshot = {
      seq: 2,
      status: 'stopping',
      meetingId: 'meeting',
      input: 'sidecar',
      fixture: null,
      startedAt: Date.now() - 13_000,
      elapsedMs: 13_000,
      elapsedAt: Date.now(),
      levels: { mic: null, system: null },
      stt: { mic: 'closed', system: 'closed' },
      issues: [],
    };
    render(<MeetingView {...props} documentId={null} snapshot={stoppingSnapshot} />);
    const status = screen.getByRole('status');
    expect(status.className).toContain('size-10');
    expect(status.className).toContain('rounded-full');
  });
});
