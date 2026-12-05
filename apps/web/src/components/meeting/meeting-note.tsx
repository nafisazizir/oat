'use client';

/**
 * A meeting note on the web (3.4): the document editor with the meeting header under its title (when it was
 * recorded, attendees — editable by editors) and a collapsible transcript sheet in the note dock.
 *
 * - `?t=<s>&seg=<id>` (citations, transcript search hits, 6.4) opens the panel at that line, highlighted.
 * - Clicking a line picks it: the URL becomes that line's deep link (shareable; the jump target for audio
 *   playback in 3.7) without a server round trip.
 * - While the meeting is still being recorded on a desktop, the panel polls for new lines every 5 s.
 * - Audio stays on the recording device (D-10/D-32); this panel receives transcripts only.
 */
import {
  MeetingAccess,
  MeetingMetaRow,
  MeetingLive,
  MeetingPrivate,
  MeetingTime,
  ParticipantSummary,
  TranscriptSheet,
  TranscriptToggle,
  usePanelEscape,
  type TranscriptItem,
  TranscriptList,
  useStoredState,
  PlaybackBar,
  activeSegmentAt,
  playerKey,
} from '@oat/meeting-ui';
import { Button } from '@oat/ui/components/button';
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogCancel,
} from '@oat/ui/components/alert-dialog';
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from '@oat/ui/components/empty';
import { IconWaveSine } from '@tabler/icons-react';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';

import {
  AssistantToggleAnchor,
  useTranscriptCitationRevision,
} from '@/components/assistant/document-assistant';
import { DockControlsOutlet } from '@oat/feature-ui/assistant';
import { useShellData } from '@oat/workspace-ui/shell-data';
import {
  RecordingControls,
  RecordingFeedback,
  RecordingStopButton,
  useBrowserRecording,
} from './recording-controls';
import { DocumentEditor } from '@/components/document/document-editor';
import type { DocumentDetail } from '@/lib/api-types';
import {
  appendLines,
  eventLinkError,
  maybeLive,
  type MeetingNoteInfo,
  meetingApi,
  participantError,
} from '@/lib/meeting';
import { type DeepLinkFocus, focusedLine, segmentHref, wantsTranscript } from '@/lib/transcript';
import { useHydrated } from '@/lib/use-hydrated';
import { useOpfsPlayback } from '@/lib/use-opfs-playback';
import type { WorkspaceAudience } from '@/lib/workspace';

const OPEN_KEY = 'oat.transcript.open';
const POLL_MS = 5_000;

export function MeetingNote({
  document: doc,
  workspace,
  initial,
  focus,
  eventLine,
}: {
  document: DocumentDetail;
  workspace: WorkspaceAudience;
  initial: MeetingNoteInfo;
  focus: DeepLinkFocus;
  /** The calendar event the note was started from ("Scheduled … · Join"), streamed in by the page. */
  eventLine?: React.ReactNode;
}) {
  const hydrated = useHydrated();
  const router = useRouter();
  const { user } = useShellData();
  const [info, setInfo] = useState(initial);
  const loadedTranscript = info.transcript ?? initial.transcript;
  const lines = useMemo(() => loadedTranscript ?? [], [loadedTranscript]);
  const editable = doc.access.edit && doc.deletedAt === null;
  const recording = useBrowserRecording();
  const recordingHere = recording.documentId === doc.id;
  const browserLive = recordingHere && !['idle', 'ended'].includes(recording.status);
  const { player, audioRef, secondaryRef, local, deleteAudio } = useOpfsPlayback(
    user.id,
    info.meetingId ?? (recordingHere ? recording.meetingId : null),
    recordingHere && recording.status === 'ended' ? 1 : 0,
  );
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const activeId = useSyncExternalStore(
    player.clock.subscribe,
    () =>
      local
        ? activeSegmentAt(recordingHere ? recording.segments : lines, player.clock.ms)
        : undefined,
    () => undefined,
  );
  useEffect(() => {
    if (!recordingHere || recording.status !== 'ended' || recording.pending) return;
    let cancelled = false;
    void meetingApi
      .get(doc.id, { transcript: true })
      .then((next) => {
        if (!cancelled) setInfo(next);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [doc.id, recordingHere, recording.status, recording.pending]);

  // Panel open: remembered per browser; a transcript deep link always opens it.
  const [open, setOpen] = useStoredState<boolean>(`${OPEN_KEY}:${user.id}`, false);
  const [transcriptError, setTranscriptError] = useState(false);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const closePanel = () => {
    player.pause();
    setTranscriptError(false);
    setOpen(false);
    requestAnimationFrame(() => toggleRef.current?.focus({ preventScroll: true }));
  };
  usePanelEscape(open, closePanel);
  const linkKey = wantsTranscript(focus) ? `${focus.seg ?? ''}|${focus.t ?? ''}` : null;
  useEffect(() => {
    if (linkKey) setOpen(true);
  }, [linkKey, setOpen]);
  const citationRevision = useTranscriptCitationRevision();
  useEffect(() => {
    if (citationRevision) setOpen(true);
  }, [citationRevision, setOpen]);

  const shouldLoadTranscript = open && loadedTranscript === undefined && !transcriptError;
  useEffect(() => {
    if (!shouldLoadTranscript) return;
    let cancelled = false;
    void meetingApi
      .get(doc.id, { transcript: true })
      .then((next) => {
        if (!cancelled) setInfo((current) => (current.transcript === undefined ? next : current));
      })
      .catch(() => {
        if (!cancelled) setTranscriptError(true);
      });
    return () => {
      cancelled = true;
    };
  }, [doc.id, shouldLoadTranscript]);

  // The highlighted line: from the deep link, then whatever the user clicks.
  const linked = useMemo(() => focusedLine(lines, focus), [lines, focus]);
  const [picked, setPicked] = useState<{ id: string; link: string | null } | null>(null);
  const focusId = picked && picked.link === linkKey ? picked.id : linked;
  const select = useCallback(
    (segment: TranscriptItem) => {
      setPicked({ id: segment.id, link: linkKey });
      if (local) player.seek(segment.startMs);
      // Shareable moment link without a server round trip (Next.js keeps its router in sync).
      window.history.replaceState(null, '', segmentHref(doc.id, segment.startMs, segment.id));
    },
    [doc.id, linkKey, local, player],
  );

  // Still being recorded somewhere: every few seconds, fetch the lines from the last one on (and times,
  // attendees). Stops once the meeting has ended (or after the in-progress cap, re-checked on every poll).
  const [now, setNow] = useState(() => Date.now());
  const polling = loadedTranscript !== undefined && maybeLive(info, now);
  const lastStart = lines.at(-1)?.startMs ?? 0;
  useEffect(() => {
    if (!polling) return;
    let stop = false;
    const timer = setTimeout(() => {
      meetingApi
        .get(doc.id, { transcript: true, after: lastStart })
        .then((next) => {
          if (stop) return;
          setInfo((current) => ({
            ...next,
            transcript: appendLines(current.transcript ?? lines, next.transcript ?? [], lastStart),
          }));
          setNow(Date.now());
        })
        .catch(() => !stop && setNow(Date.now()));
    }, POLL_MS);
    return () => {
      stop = true;
      clearTimeout(timer);
    };
  }, [polling, doc.id, lastStart, lines, now]);

  const items = useMemo<TranscriptItem[]>(() => {
    const merged = new Map<string, TranscriptItem>(
      lines.map((l) => [
        l.id,
        {
          id: l.id,
          source: l.source,
          startMs: l.startMs,
          text: l.text,
          ...(l.source === 'system' && l.speaker !== 'Them' ? { speaker: l.speaker } : {}),
        },
      ]),
    );
    if (recordingHere) for (const segment of recording.segments) merged.set(segment.id, segment);
    return [...merged.values()].sort((a, b) => a.startMs - b.startMs);
  }, [lines, recordingHere, recording.segments]);
  const recordedLineCount = loadedTranscript?.length ?? initial.transcriptCount ?? 0;

  const eventPicker = {
    load: () =>
      meetingApi.eventChoices(doc.id).catch((error) => Promise.reject(eventLinkError(error))),
    onLink: async (event: { id: string }) => {
      try {
        const linked = await meetingApi.linkEvent(doc.id, event.id);
        setInfo((i) => ({ ...i, participants: linked.participants }));
      } catch (error) {
        throw eventLinkError(error);
      }
      // The event's slot / Join link under the title is rendered by the server.
      router.refresh();
    },
    onUnlink: async () => {
      try {
        await meetingApi.unlinkEvent(doc.id);
      } catch (error) {
        throw eventLinkError(error);
      }
      router.refresh();
    },
  };

  const header = (enhanceAction: React.ReactNode) => (
    // B: Private only when it is, when, the calendar slot / Join, people, View only / In trash. No
    // workspace (the sidebar says it), no shared audience (the default), no duration.
    <MeetingMetaRow>
      <MeetingPrivate visibility={doc.visibility} />
      {browserLive ? (
        // Recording here now: the cached times may be a previous take's until this one syncs.
        <MeetingLive />
      ) : (
        <MeetingTime
          startedAt={info.startedAt}
          endedAt={info.endedAt}
          // Server render + hydration in UTC (they must agree), then the viewer's zone.
          {...(hydrated ? {} : { timeZone: 'UTC' })}
          // Editors: the time opens the calendar events around then, to link the note to one.
          {...(editable && hydrated ? { events: eventPicker } : {})}
        />
      )}
      {eventLine}
      <ParticipantSummary
        participants={info.participants}
        editable={editable && hydrated}
        onRemove={async (p) => {
          try {
            await meetingApi.removeParticipant(doc.id, p.id);
            setInfo((i) => ({ ...i, participants: i.participants.filter((x) => x.id !== p.id) }));
          } catch (error) {
            throw participantError(error);
          }
        }}
      />
      <MeetingAccess state={doc.deletedAt !== null ? 'trash' : doc.access.edit ? 'edit' : 'view'} />
      {enhanceAction}
    </MeetingMetaRow>
  );

  const transcript = (
    <div className="flex min-h-0 flex-1 flex-col">
      {deleteError && (
        <p role="alert" className="text-copy-13 text-red-900">
          {deleteError}
        </p>
      )}
      {!browserLive &&
        (local ||
          (info.startedAt && !polling) ||
          (recordingHere && recording.status === 'ended')) && <PlaybackBar player={player} />}
      {loadedTranscript === undefined && items.length === 0 ? (
        transcriptError ? (
          <div className="flex items-center gap-2 px-8 py-6">
            <p role="alert" className="text-copy-13">
              Could not load the transcript.
            </p>
            <Button variant="outline" size="sm" onClick={() => setTranscriptError(false)}>
              Retry
            </Button>
          </div>
        ) : !browserLive ? (
          <p role="status" className="px-8 py-6 text-copy-13 text-gray-900">
            Loading transcript…
          </p>
        ) : null
      ) : (
        <TranscriptBody
          items={items}
          focusId={focusId}
          onSelect={select}
          live={polling || browserLive}
          activeId={activeId}
          playheadKey={local ? player.seekCount : undefined}
        />
      )}
    </div>
  );

  return (
    <div
      className="flex min-w-0 flex-1"
      onKeyDown={(event) => {
        if (
          event.target instanceof Element &&
          event.target.closest('[data-note-dock-panel="transcript"]')
        ) {
          playerKey(event, player);
        }
      }}
    >
      <audio ref={audioRef} hidden preload="metadata" data-testid="playback-audio" />
      <audio ref={secondaryRef} hidden preload="metadata" />
      <AlertDialog open={deleteOpen} onOpenChange={setDeleteOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete audio from this browser?</AlertDialogTitle>
            <AlertDialogDescription>
              This only removes local audio. Your transcript and notes are kept.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <Button
              variant="destructive"
              onClick={() => {
                setDeleteOpen(false);
                setDeleteError(null);
                void deleteAudio().catch(() =>
                  setDeleteError('Could not delete local audio. Please retry.'),
                );
              }}
            >
              Delete audio
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <div className="group/meeting flex min-h-[calc(100svh-3rem)] min-w-0 flex-1 flex-col">
        <div className="pb-16 group-has-[[data-note-dock-panel=transcript]]/meeting:pb-[min(25rem,55dvh)] group-has-[[data-note-dock-panel=assistant]:not([hidden]_*)]/meeting:pb-[min(28rem,60dvh)]">
          <DocumentEditor
            document={doc}
            workspace={workspace}
            renderMeta={header}
            overflowActions={
              local && !browserLive ? (
                <Button variant="ghost" onClick={() => setDeleteOpen(true)}>
                  Delete audio from this browser
                </Button>
              ) : null
            }
          />
        </div>
        <AssistantToggleAnchor
          className="mt-auto"
          feedback={<RecordingFeedback documentId={doc.id} />}
          transcript={
            open ? (
              <TranscriptSheet
                items={items}
                onClose={closePanel}
                footer={
                  <>
                    <DockControlsOutlet panel="transcript" />
                    {browserLive && (
                      <div className="ms-auto">
                        <RecordingStopButton
                          shape="rounded"
                          disabled={
                            recording.changing ||
                            (recording.status !== 'recording' && recording.status !== 'paused')
                          }
                        />
                      </div>
                    )}
                  </>
                }
              >
                {transcript}
              </TranscriptSheet>
            ) : undefined
          }
        >
          {(dockContainer) => (
            <RecordingControls
              documentId={doc.id}
              eligible={editable && !(info.endedAt && recordedLineCount > 0)}
              transcriptOpen={open}
              dockContainer={dockContainer}
              transcriptToggle={
                <TranscriptToggle
                  ref={toggleRef}
                  open={open}
                  count={Math.max(recordedLineCount, items.length)}
                  recording={recordingHere && recording.status === 'recording'}
                  onClick={(event) => {
                    if (open) closePanel();
                    else {
                      setOpen(true);
                      if (event.detail === 0)
                        requestAnimationFrame(() =>
                          toggleRef.current?.focus({ preventScroll: true }),
                        );
                    }
                  }}
                />
              }
            />
          )}
        </AssistantToggleAnchor>
      </div>
    </div>
  );
}

function TranscriptBody({
  items,
  focusId,
  onSelect,
  live,
  activeId,
  playheadKey,
}: {
  items: readonly TranscriptItem[];
  focusId: string | undefined;
  onSelect: (segment: TranscriptItem) => void;
  live: boolean;
  activeId?: string | undefined;
  playheadKey?: number | undefined;
}) {
  if (items.length === 0) {
    if (live) return null;
    return (
      <Empty className="px-8 py-10" data-testid="transcript-empty">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <IconWaveSine aria-hidden className="text-gray-900" />
          </EmptyMedia>
          <EmptyTitle className="text-heading-16">No transcript</EmptyTitle>
          <EmptyDescription className="max-w-xs">
            Record in this browser or the Oat desktop app to get a transcript here.
          </EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  }
  return (
    <>
      <TranscriptList
        segments={items}
        focusId={focusId}
        onSelect={onSelect}
        follow={live && !focusId}
        activeId={activeId}
        {...(playheadKey !== undefined ? { playheadKey } : {})}
        className="min-h-0"
      />
    </>
  );
}
