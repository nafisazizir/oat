import 'server-only';

import { type Db, meeting, transcriptSegment } from '@oat/db';
import { and, asc, count, eq, gte } from 'drizzle-orm';

import type { TranscriptLine } from '@/lib/transcript';

import type { Actor } from './actor';
import { getDocument } from './documents';

/** Longest transcript the in-app reader renders (a few hours of speech). */
const MAX_LINES = 5000;

const finalLines = (meetingId: string) =>
  and(eq(transcriptSegment.meetingId, meetingId), eq(transcriptSegment.isFinal, true));

/** The reader's line count without loading the text (the caller has checked read access). */
export async function transcriptLineCount(db: Db, meetingId: string): Promise<number> {
  const slice = db
    .select({ id: transcriptSegment.id })
    .from(transcriptSegment)
    .where(finalLines(meetingId))
    .limit(MAX_LINES)
    .as('transcript_slice');
  const [row] = await db.select({ total: count() }).from(slice);
  return row?.total ?? 0;
}

/**
 * The final transcript of a meeting note, for the document page's transcript reader (6.4: citation and search
 * deep links `?t=<seconds>&seg=<id>`). Read access is checked through the documents API (`getDocument`: 404
 * when the actor can't read it); a page or a meeting without a recording has no transcript (`null`).
 */
export async function loadTranscript(
  db: Db,
  actor: Actor,
  documentId: string,
): Promise<TranscriptLine[] | null> {
  const doc = await getDocument(db, actor, documentId);
  if (doc.kind !== 'meeting') return null;
  const [meet] = await db
    .select({ id: meeting.id })
    .from(meeting)
    .where(eq(meeting.documentId, doc.id));
  if (!meet) return null;
  return transcriptLines(db, meet.id);
}

/** A meeting's final transcript in time order (the caller has checked read access to its note). */
export async function transcriptLines(
  db: Db,
  meetingId: string,
  /** Only lines starting at or after this (ms): what's new since the last poll. */
  afterMs?: number,
): Promise<TranscriptLine[]> {
  const rows = await db
    .select({
      id: transcriptSegment.id,
      source: transcriptSegment.source,
      speakerLabel: transcriptSegment.speakerLabel,
      startMs: transcriptSegment.startMs,
      text: transcriptSegment.text,
    })
    .from(transcriptSegment)
    .where(
      and(
        finalLines(meetingId),
        afterMs === undefined ? undefined : gte(transcriptSegment.startMs, afterMs),
      ),
    )
    .orderBy(asc(transcriptSegment.startMs), asc(transcriptSegment.id))
    .limit(MAX_LINES);
  return rows.map((s) => ({
    id: s.id,
    source: s.source,
    speaker: s.source === 'mic' ? 'Me' : s.speakerLabel?.trim() || 'Them',
    startMs: s.startMs,
    text: s.text,
  }));
}
