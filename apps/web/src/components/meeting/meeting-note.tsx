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
import { IconMicrophoneOff, IconWaveSine } from '@tabler/icons-react';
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
import { isLocalRecordingTake, recordingLockName } from '@/lib/local-recording-take';
import {
  appendLines,
  eventLinkError,
  getCompleteTranscript,
  maybeLive,
  type MeetingNoteInfo,
  meetingApi,
  participantError,
} from '@/lib/meeting';
import {
  clock,
  type DeepLinkFocus,
  focusedLine,
  segmentHref,
  type TranscriptLine,
  wantsTranscript,
} from '@/lib/transcript';
import { useHydrated } from '@/lib/use-hydrated';
import { useOpfsPlayback } from '@/lib/use-opfs-playback';
import type { WorkspaceAudience } from '@/lib/workspace';

const OPEN_KEY = 'oat.transcript.open';
const POLL_MS = 5_000;

function transcriptItems(
  lines: readonly TranscriptLine[],
  localSegments: readonly TranscriptItem[],
): TranscriptItem[] {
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
  for (const segment of localSegments) merged.set(segment.id, segment);
  return [...merged.values()].sort((a, b) => a.startMs - b.startMs);
}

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
  const [syncedDocId, setSyncedDocId] = useState(doc.id);
  const linkKey = wantsTranscript(focus) ? `${focus.seg ?? ''}|${focus.t ?? ''}` : null;
  const [focusState, setFocusState] = useState<{ key: string; error?: boolean } | null>(() =>
    linkKey && initial.transcript !== undefined ? { key: linkKey } : null,
  );
  if (doc.id !== syncedDocId) {
    setSyncedDocId(doc.id);
    setInfo(initial);
    setFocusState(linkKey && initial.transcript !== undefined ? { key: linkKey } : null);
  }
  const loadedTranscript = info.transcript ?? initial.transcript;
  const lines = useMemo(() => loadedTranscript ?? [], [loadedTranscript]);
  const editable = doc.access.edit && doc.deletedAt === null;
  const recording = useBrowserRecording();
  const recordingHere = recording.documentId === doc.id;
  const browserLive = recordingHere && !['idle', 'ended'].includes(recording.status);
  const { meetingId, startedAt, endedAt } = info;
  const [abandonedTake, setAbandonedTake] = useState<{ meetingId: string; startedAt: string }>();
  const abandonedHere =
    !endedAt && abandonedTake?.meetingId === meetingId && abandonedTake?.startedAt === startedAt;
  useEffect(() => {
    if (browserLive || !meetingId || !startedAt || endedAt) return;
    if (!isLocalRecordingTake(user.id, meetingId, startedAt)) return;
    let cancelled = false;
    void navigator.locks
      ?.query?.()
      .then(({ held }) => {
        if (
          !cancelled &&
          held &&
          !held.some((lock) => lock.name === recordingLockName(meetingId)) &&
          isLocalRecordingTake(user.id, meetingId, startedAt)
        )
          setAbandonedTake({ meetingId, startedAt });
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [browserLive, endedAt, meetingId, startedAt, user.id]);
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
      .get(doc.id, {
        transcript: true,
        ...(focus.seg ? { seg: focus.seg } : {}),
        ...(focus.t !== undefined ? { t: focus.t } : {}),
      })
      .then((next) => {
        if (!cancelled) setInfo(next);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [doc.id, focus.seg, focus.t, recordingHere, recording.status, recording.pending]);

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
      .get(doc.id, {
        transcript: true,
        ...(focus.seg ? { seg: focus.seg } : {}),
        ...(focus.t !== undefined ? { t: focus.t } : {}),
      })
      .then((next) => {
        if (cancelled) return;
        setInfo((current) => (current.transcript === undefined ? next : current));
        if (linkKey) setFocusState({ key: linkKey });
      })
      .catch(() => {
        if (!cancelled) setTranscriptError(true);
      });
    return () => {
      cancelled = true;
    };
  }, [doc.id, focus.seg, focus.t, linkKey, shouldLoadTranscript]);

  // The highlighted line: from the deep link, then whatever the user clicks.
  const bounds = info.transcript !== undefined ? info.transcriptWindow : initial.transcriptWindow;
  const linked = useMemo(() => focusedLine(lines, focus, bounds), [lines, focus, bounds]);
  const [loadingEarlier, setLoadingEarlier] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [pageError, setPageError] = useState<string | null>(null);
  // SSR already loaded a window centered on the initial deep link; only fetch if a client-side deep link
  // change targets a line outside the currently loaded window.
  const needsFocusFetch = Boolean(
    linkKey && !linked && (bounds?.hasBefore || bounds?.hasAfter) && focusState?.key !== linkKey,
  );
  const loadingFocus = needsFocusFetch;
  const focusError = focusState?.key === linkKey && Boolean(focusState.error);
  useEffect(() => {
    if (!needsFocusFetch || !linkKey) return;
    let cancelled = false;
    void meetingApi
      .get(doc.id, {
        transcript: true,
        ...(focus.seg ? { seg: focus.seg } : {}),
        ...(focus.t !== undefined ? { t: focus.t } : {}),
      })
      .then((next) => {
        if (cancelled) return;
        setInfo(next);
        setFocusState({ key: linkKey });
      })
      .catch(() => {
        if (cancelled) return;
        setFocusState({ key: linkKey, error: true });
      });
    return () => {
      cancelled = true;
    };
  }, [doc.id, focus.seg, focus.t, linkKey, needsFocusFetch]);

  const loadEarlier = useCallback(() => {
    const first = lines[0];
    if (!first || loadingEarlier) return;
    setLoadingEarlier(true);
    setPageError(null);
    void meetingApi
      .get(doc.id, { transcript: true, beforeMs: first.startMs, beforeId: first.id })
      .then((next) => {
        setInfo((current) => {
          const existing = current.transcript ?? lines;
          const existingWindow =
            current.transcript !== undefined ? current.transcriptWindow : bounds;
          const seen = new Set(existing.map((l) => l.id));
          const prepended = (next.transcript ?? []).filter((l) => !seen.has(l.id));
          return {
            ...current,
            transcript: [...prepended, ...existing],
            transcriptWindow: {
              hasBefore: next.transcriptWindow?.hasBefore ?? false,
              hasAfter: existingWindow?.hasAfter ?? false,
            },
          };
        });
      })
      .catch(() => setPageError('Couldn’t load earlier lines. Please try again.'))
      .finally(() => setLoadingEarlier(false));
  }, [bounds, doc.id, lines, loadingEarlier]);

  const loadMore = useCallback(() => {
    const last = lines.at(-1);
    if (!last || loadingMore) return;
    setLoadingMore(true);
    setPageError(null);
    void meetingApi
      .get(doc.id, { transcript: true, afterMs: last.startMs, afterId: last.id })
      .then((next) => {
        setInfo((current) => {
          const existing = current.transcript ?? lines;
          const existingWindow =
            current.transcript !== undefined ? current.transcriptWindow : bounds;
          const seen = new Set(existing.map((l) => l.id));
          const appended = (next.transcript ?? []).filter((l) => !seen.has(l.id));
          return {
            ...current,
            transcript: [...existing, ...appended],
            transcriptWindow: {
              hasBefore: existingWindow?.hasBefore ?? false,
              hasAfter: next.transcriptWindow?.hasAfter ?? false,
            },
          };
        });
      })
      .catch(() => setPageError('Couldn’t load later lines. Please try again.'))
      .finally(() => setLoadingMore(false));
  }, [bounds, doc.id, lines, loadingMore]);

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
          setInfo((current) => {
            const existingWindow =
              current.transcript !== undefined ? current.transcriptWindow : bounds;
            return {
              ...next,
              transcript: appendLines(
                current.transcript ?? lines,
                next.transcript ?? [],
                lastStart,
              ),
              ...(next.transcriptWindow
                ? {
                    transcriptWindow: {
                      hasBefore: existingWindow?.hasBefore ?? false,
                      hasAfter: next.transcriptWindow.hasAfter,
                    },
                  }
                : existingWindow
                  ? { transcriptWindow: existingWindow }
                  : {}),
            };
          });
          setNow(Date.now());
        })
        .catch(() => !stop && setNow(Date.now()));
    }, POLL_MS);
    return () => {
      stop = true;
      clearTimeout(timer);
    };
  }, [bounds, polling, doc.id, lastStart, lines, now]);

  const items = useMemo(
    () => transcriptItems(lines, recordingHere ? recording.segments : []),
    [lines, recordingHere, recording.segments],
  );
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
          inferLive={!abandonedHere}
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
          focusMissing={
            linkKey !== null && !loadingFocus && items.length > 0 && focusId === undefined
          }
          focusError={focusError}
          hasBefore={bounds?.hasBefore ?? false}
          hasAfter={bounds?.hasAfter ?? false}
          loadingEarlier={loadingEarlier}
          loadingMore={loadingMore}
          pageError={pageError}
          onLoadEarlier={loadEarlier}
          onLoadMore={loadMore}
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
                <Button size="sm" variant="ghost" onClick={() => setDeleteOpen(true)}>
                  <IconMicrophoneOff data-icon="inline-start" />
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
                {...(bounds?.hasBefore || bounds?.hasAfter
                  ? {
                      loadCopyItems: async () =>
                        transcriptItems(
                          await getCompleteTranscript(doc.id),
                          recordingHere ? recording.segments : [],
                        ),
                    }
                  : {})}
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
  focusMissing,
  focusError,
  hasBefore,
  hasAfter,
  loadingEarlier,
  loadingMore,
  pageError,
  onLoadEarlier,
  onLoadMore,
  onSelect,
  live,
  activeId,
  playheadKey,
}: {
  items: readonly TranscriptItem[];
  focusId: string | undefined;
  focusMissing: boolean;
  focusError: boolean;
  hasBefore: boolean;
  hasAfter: boolean;
  loadingEarlier: boolean;
  loadingMore: boolean;
  pageError: string | null;
  onLoadEarlier: () => void;
  onLoadMore: () => void;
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
  const first = items[0]!;
  const last = items[items.length - 1]!;
  return (
    <>
      {focusMissing && (
        <p
          role="status"
          data-testid="transcript-focus-missing"
          className="shrink-0 border-b border-gray-alpha-400 bg-gray-100/60 px-4 py-2 text-copy-13 text-gray-900"
        >
          {focusError
            ? 'Couldn’t load the linked transcript line.'
            : 'Couldn’t find the linked line in this transcript.'}
        </p>
      )}
      {hasBefore && (
        <div
          data-testid="transcript-earlier-bar"
          className="flex shrink-0 items-center justify-between gap-2 border-b border-gray-alpha-400 px-4 py-1.5 text-label-12 text-gray-900"
        >
          <span>Showing from {clock(first.startMs)}</span>
          <Button
            variant="ghost"
            size="xs"
            disabled={loadingEarlier}
            onClick={onLoadEarlier}
            data-testid="transcript-load-earlier"
          >
            {loadingEarlier ? 'Loading…' : 'Load earlier'}
          </Button>
        </div>
      )}
      <TranscriptList
        segments={items}
        focusId={focusId}
        onSelect={onSelect}
        follow={live && !focusId}
        activeId={activeId}
        {...(playheadKey !== undefined ? { playheadKey } : {})}
        className="min-h-0"
      />
      {pageError && (
        <p role="alert" className="shrink-0 px-4 py-1.5 text-copy-13 text-red-900">
          {pageError}
        </p>
      )}
      {hasAfter && (
        <div
          data-testid="transcript-more-bar"
          className="flex shrink-0 items-center justify-between gap-2 border-t border-gray-alpha-400 px-4 py-1.5 text-label-12 text-gray-900"
        >
          <span>Showing through {clock(last.startMs)}</span>
          <Button
            variant="ghost"
            size="xs"
            disabled={loadingMore}
            onClick={onLoadMore}
            data-testid="transcript-load-more"
          >
            {loadingMore ? 'Loading…' : 'Load later'}
          </Button>
        </div>
      )}
    </>
  );
}
