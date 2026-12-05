import { canReadDocument, roleIn } from '@oat/core';
import { type Db, document } from '@oat/db';
import { and, asc, desc, eq, gt, isNotNull, ne, or, sql } from 'drizzle-orm';
import { z } from 'zod';

import type { Actor } from './actor.ts';
import { summaryColumns, toSummary } from './documents.ts';
import type { TrashPage } from './dto/api-types.ts';
import { badRequest } from './errors.ts';
import { requireMember } from './folders.ts';

export const TRASH_PAGE_SIZE = 24;

const Cursor = z.tuple([
  z.iso.datetime({ precision: 6 }).refine((value) => !value.startsWith('0000')),
  z
    .string()
    .min(1)
    .max(100)
    .refine((value) => !value.includes('\0')),
]);

function decodeCursor(cursor: string): z.infer<typeof Cursor> {
  try {
    if (cursor.length <= 1024) return Cursor.parse(JSON.parse(cursor));
  } catch {
    // Malformed cursor.
  }
  throw badRequest('Invalid trash cursor.');
}

export async function listTrashPage(
  db: Db,
  actor: Actor,
  workspaceId: string,
  cursor: string | null,
): Promise<TrashPage> {
  requireMember(actor, workspaceId);
  const after = cursor === null ? null : decodeCursor(cursor);
  const role = roleIn(actor.ctx, workspaceId);
  const own = eq(document.ownerId, actor.userId);
  const rows = await db
    .select({
      ...summaryColumns,
      // Preserve Postgres microseconds rather than rounding through a JavaScript Date.
      cursorTime: sql<string>`to_char(${document.deletedAt} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`,
    })
    .from(document)
    .where(
      and(
        eq(document.workspaceId, workspaceId),
        isNotNull(document.deletedAt),
        // Match the trashed branch of canReadDocument before applying the page bound.
        role === 'owner' || role === 'admin' ? or(own, ne(document.visibility, 'private')) : own,
        after
          ? or(
              sql`${document.deletedAt} < ${after[0]}::timestamptz`,
              and(sql`${document.deletedAt} = ${after[0]}::timestamptz`, gt(document.id, after[1])),
            )
          : undefined,
      ),
    )
    .orderBy(desc(document.deletedAt), asc(document.id))
    .limit(TRASH_PAGE_SIZE + 1);

  const page = rows.slice(0, TRASH_PAGE_SIZE);
  const last = page.at(-1);
  return {
    documents: page
      .filter((row) => canReadDocument(actor.ctx, row))
      .map((row) => toSummary(actor, row)),
    nextCursor:
      last && rows.length > TRASH_PAGE_SIZE ? JSON.stringify([last.cursorTime, last.id]) : null,
  };
}
