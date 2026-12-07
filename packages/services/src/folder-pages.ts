import { canReadDocument, canReadFolder } from '@oat/core';
import { type Db, document, folder } from '@oat/db';
import { and, asc, eq, getTableColumns, isNull, ne, or, sql } from 'drizzle-orm';
import { z } from 'zod';

import type { Actor } from './actor.ts';
import { DOCUMENT_PAGE_SIZE } from './document-pages.ts';
import { summaryColumns, toSummary } from './documents.ts';
import { badRequest } from './errors.ts';
import { readableFolder, toFolderSummary } from './folders.ts';

const Cursor = z.tuple([
  z.enum(['folder', 'document']),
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
  throw badRequest('Invalid folder cursor.');
}

/** Direct children only: folders first, then notes, oldest first within each group. */
export async function listFolderPage(
  db: Db,
  actor: Actor,
  folderId: string,
  cursor: string | null,
  pages = 1,
) {
  const parent = await readableFolder(db, actor, folderId);
  const after = cursor === null ? null : decodeCursor(cursor);
  const pageSize = DOCUMENT_PAGE_SIZE * pages;
  const cursorTime = (column: typeof folder.createdAt | typeof document.createdAt) =>
    sql<string>`to_char(${column} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;
  const afterRow = (kind: 'folder' | 'document', table: typeof folder | typeof document) =>
    after?.[0] === kind
      ? sql`(${table.createdAt}, ${table.id}) > (${after[1]}::timestamptz, ${after[2]})`
      : undefined;

  const folders =
    after?.[0] === 'document'
      ? []
      : await db
          .select({ ...getTableColumns(folder), cursorTime: cursorTime(folder.createdAt) })
          .from(folder)
          .where(
            and(
              eq(folder.workspaceId, parent.workspaceId),
              eq(folder.parentId, parent.id),
              or(eq(folder.visibility, 'workspace'), eq(folder.ownerId, actor.userId)),
              afterRow('folder', folder),
            ),
          )
          .orderBy(asc(folder.createdAt), asc(folder.id))
          .limit(pageSize + 1);
  const remaining = pageSize - folders.length;
  const documents =
    remaining < 0
      ? []
      : await db
          .select({ ...summaryColumns, cursorTime: cursorTime(document.createdAt) })
          .from(document)
          .where(
            and(
              eq(document.workspaceId, parent.workspaceId),
              eq(document.folderId, parent.id),
              isNull(document.deletedAt),
              or(ne(document.visibility, 'private'), eq(document.ownerId, actor.userId)),
              afterRow('document', document),
            ),
          )
          .orderBy(asc(document.createdAt), asc(document.id))
          .limit(remaining + 1);

  const folderPage = folders.slice(0, pageSize);
  const documentPage = documents.slice(0, Math.max(0, remaining));
  const last = documentPage.at(-1) ?? folderPage.at(-1);
  return {
    folder: toFolderSummary(actor, parent),
    folders: folderPage
      .filter((row) => canReadFolder(actor.ctx, row))
      .map((row) => toFolderSummary(actor, row)),
    documents: documentPage
      .filter((row) => canReadDocument(actor.ctx, row))
      .map((row) => toSummary(actor, row)),
    nextCursor:
      last && folders.length + documents.length > pageSize
        ? JSON.stringify([documentPage.length ? 'document' : 'folder', last.cursorTime, last.id])
        : null,
  };
}
