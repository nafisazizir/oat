import 'server-only';

import { canReadDocument } from '@oat/core';
import {
  type Db,
  type DocumentSearchAfter,
  MAX_SEARCH_LIMIT,
  searchDocuments,
  type SearchScope,
  searchSegments,
} from '@oat/db';
import { z } from 'zod';

import {
  decodeSearchCursor,
  encodeSearchCursor,
  MAX_SEARCH_OFFSET,
  MAX_SEARCH_QUERY_LENGTH,
  type NoteHit,
  type SearchCursor,
  SEARCH_TYPES,
  SEARCH_QUERY_TOO_LONG_MESSAGE,
  type SearchResponse,
  type SearchSection,
  type SearchType,
  type TranscriptHit,
} from '@/lib/search';

import type { Actor } from './actor';
import { badRequest } from './api/errors';
import { type ApiDeps, apiRoute } from './api/route';
import { requireMember } from './folders';

/*
 * Full-text search (task 3.6, SPEC §4). `@oat/db` filters by permission in SQL (membership + owner or
 * not private, live documents only); every hit is re-checked here with `@oat/core`'s `canReadDocument`
 * before it leaves the server. Snippets are safe HTML (only `<mark>`).
 *
 *   GET /api/search?q=…[&type=all|notes|transcripts][&workspaceId=…][&limit=1..50][&cursor=…]
 *     → SearchResponse. `type=all` (default) returns both sections (no cursor); `cursor` pages one type,
 *     continuing after the previous page's last hit (so hits trashed or shared away meanwhile shift nothing).
 *     Without `workspaceId` it searches every workspace the user belongs to; with one, only that one
 *     (404 if the user isn't a member). An empty `q` returns empty sections.
 */

export type SearchInput = {
  q: string;
  type: SearchType;
  workspaceId?: string;
  limit: number;
  cursor?: SearchCursor;
};

function section<T>(
  items: T[],
  next: (DocumentSearchAfter & { startMs?: number }) | null,
  input: SearchInput,
): SearchSection<T> {
  const served = (input.cursor?.served ?? 0) + input.limit;
  return {
    items,
    // No cursor past the offset cap (it would only be refused with a 400).
    nextCursor:
      next && served <= MAX_SEARCH_OFFSET
        ? encodeSearchCursor({ ...next, served, asOf: next.asOf.getTime() })
        : null,
  };
}

const afterOf = ({ asOf, rank, updatedAt, id }: SearchCursor): DocumentSearchAfter => ({
  asOf: new Date(asOf),
  rank,
  updatedAt,
  id,
});

const scopeOf = (actor: Actor, input: SearchInput): SearchScope =>
  input.workspaceId
    ? { userId: actor.userId, workspaceIds: [input.workspaceId] }
    : { userId: actor.userId };

async function noteSection(db: Db, actor: Actor, input: SearchInput) {
  const { cursor } = input;
  const { items, next } = await searchDocuments(db, scopeOf(actor, input), input.q, {
    limit: input.limit,
    ...(cursor && { after: afterOf(cursor) }),
  });
  const hits: NoteHit[] = items
    .filter((hit) => canReadDocument(actor.ctx, hit))
    .map((hit) => ({
      id: hit.id,
      workspaceId: hit.workspaceId,
      kind: hit.kind,
      title: hit.title,
      visibility: hit.visibility,
      updatedAt: hit.updatedAt.toISOString(),
      titleHtml: hit.titleHtml,
      snippetHtml: hit.snippetHtml,
    }));
  return section(hits, next, input);
}

async function transcriptSection(db: Db, actor: Actor, input: SearchInput) {
  const { cursor } = input;
  const { items, next } = await searchSegments(db, scopeOf(actor, input), input.q, {
    limit: input.limit,
    ...(cursor?.startMs !== undefined && {
      after: { ...afterOf(cursor), startMs: cursor.startMs },
    }),
  });
  const hits: TranscriptHit[] = items
    .filter((hit) => canReadDocument(actor.ctx, hit.document))
    .map((hit) => ({
      id: hit.id,
      documentId: hit.document.id,
      documentTitle: hit.document.title,
      source: hit.source,
      speakerLabel: hit.speakerLabel,
      startMs: hit.startMs,
      endMs: hit.endMs,
      updatedAt: hit.document.updatedAt.toISOString(),
      snippetHtml: hit.snippetHtml,
    }));
  return section(hits, next, input);
}

/** Notes and/or transcript hits the actor can read, best first. */
export async function search(db: Db, actor: Actor, input: SearchInput): Promise<SearchResponse> {
  if (input.workspaceId) requireMember(actor, input.workspaceId);
  const [notes, transcripts] = await Promise.all([
    input.type === 'transcripts' ? undefined : noteSection(db, actor, input),
    input.type === 'notes' ? undefined : transcriptSection(db, actor, input),
  ]);
  return { query: input.q, ...(notes && { notes }), ...(transcripts && { transcripts }) };
}

const Query = z.object({
  q: z.string().max(MAX_SEARCH_QUERY_LENGTH, SEARCH_QUERY_TOO_LONG_MESSAGE).default(''),
  type: z.enum(SEARCH_TYPES).default('all'),
  workspaceId: z.string().min(1).max(100).optional(),
  limit: z.coerce.number().int().min(1).max(MAX_SEARCH_LIMIT).default(10),
  cursor: z.string().max(1000).optional(),
});

/** Parses `/api/search` query parameters (400 on bad input). */
export function parseSearchParams(url: URL): SearchInput {
  const raw = Object.fromEntries(
    [...url.searchParams].filter(([key]) =>
      ['q', 'type', 'workspaceId', 'limit', 'cursor'].includes(key),
    ),
  );
  const parsed = Query.safeParse(raw);
  if (!parsed.success) {
    const issue = parsed.error.issues[0]!;
    throw badRequest(`${issue.path.join('.') || 'query'}: ${issue.message}`);
  }
  const { q, type, workspaceId, limit, cursor } = parsed.data;
  let decoded: SearchCursor | undefined;
  if (cursor !== undefined) {
    if (type === 'all') throw badRequest('cursor: page one type at a time (notes or transcripts).');
    decoded = decodeSearchCursor(cursor) ?? undefined;
    if (!decoded || (type === 'transcripts') !== (decoded.startMs !== undefined)) {
      throw badRequest('cursor: invalid.');
    }
  }
  return {
    q: q.trim(),
    type,
    limit,
    ...(decoded && { cursor: decoded }),
    ...(workspaceId ? { workspaceId } : {}),
  };
}

/** Route handlers for `/api/search` (session auth, cookie or bearer). */
export function createSearchApi(deps: ApiDeps) {
  return {
    GET: apiRoute(deps, async ({ db, actor, url }) => search(db, actor, parseSearchParams(url))),
  };
}
