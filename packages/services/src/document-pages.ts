import { type Actor } from './actor.ts';
import { summaryColumns, toSummary } from './documents.ts';
import { notFound } from './errors.ts';
import { HOME_PAGE_SIZE } from './dto/api-types.ts';
import { readableFolder, requireMember, toFolderSummary } from './folders.ts';
import { canReadDocument, canReadFolder } from '@oat/core';
import type { SidebarSection } from '@oat/core/sections';
import { type Db, document, folder } from '@oat/db';
import { alias } from 'drizzle-orm/pg-core';
import {
  and,
  asc,
  desc,
  eq,
  inArray,
  isNull,
  ne,
  notExists,
  or,
  type SQLWrapper,
} from 'drizzle-orm';

export const DOCUMENT_PAGE_SIZE = HOME_PAGE_SIZE;

export async function listSidebarNodesById(
  db: Db,
  actor: Actor,
  workspaceId: string,
  ids: string[],
) {
  requireMember(actor, workspaceId);
  const [folders, documents] = await Promise.all([
    db
      .select()
      .from(folder)
      .where(and(eq(folder.workspaceId, workspaceId), inArray(folder.id, ids))),
    db
      .select(summaryColumns)
      .from(document)
      .where(
        and(
          eq(document.workspaceId, workspaceId),
          inArray(document.id, ids),
          isNull(document.deletedAt),
        ),
      ),
  ]);
  return {
    folders: folders
      .filter((row) => canReadFolder(actor.ctx, row))
      .map((row) => toFolderSummary(actor, row)),
    documents: documents
      .filter((row) => canReadDocument(actor.ctx, row))
      .map((row) => toSummary(actor, row)),
  };
}

type Branch = { area: SidebarSection; parentId?: string | null };

function inSection(
  table: { visibility: SQLWrapper; ownerId: SQLWrapper },
  area: SidebarSection,
  userId: string,
) {
  return area === 'private'
    ? and(eq(table.visibility, 'private'), eq(table.ownerId, userId))
    : ne(table.visibility, 'private');
}

/** A bounded page of immediate children, or of the section roots (including cross-section items). */
export async function listSidebarPage(
  db: Db,
  actor: Actor,
  workspaceId: string,
  branch: Branch,
  offset: number,
) {
  requireMember(actor, workspaceId);
  if (typeof branch.parentId === 'string') {
    const parent = await readableFolder(db, actor, branch.parentId);
    if (
      parent.workspaceId !== workspaceId ||
      (parent.visibility === 'private' ? 'private' : 'shared') !== branch.area
    )
      throw notFound('Folder');
  }
  const containingFolder = alias(folder, 'containing_folder');
  const under = (column: typeof folder.parentId | typeof document.folderId) =>
    branch.parentId === undefined
      ? undefined
      : branch.parentId !== null
        ? eq(column, branch.parentId)
        : notExists(
            db
              .select({ id: containingFolder.id })
              .from(containingFolder)
              .where(
                and(
                  eq(containingFolder.id, column),
                  eq(containingFolder.workspaceId, workspaceId),
                  inSection(containingFolder, branch.area, actor.userId),
                ),
              ),
          );

  const [folders, documents] = await Promise.all([
    db
      .select()
      .from(folder)
      .where(
        and(
          eq(folder.workspaceId, workspaceId),
          inSection(folder, branch.area, actor.userId),
          under(folder.parentId),
        ),
      )
      .orderBy(asc(folder.createdAt), asc(folder.id))
      .offset(offset)
      .limit(DOCUMENT_PAGE_SIZE + 1),
    db
      .select(summaryColumns)
      .from(document)
      .where(
        and(
          eq(document.workspaceId, workspaceId),
          isNull(document.deletedAt),
          inSection(document, branch.area, actor.userId),
          under(document.folderId),
        ),
      )
      .orderBy(asc(document.createdAt), asc(document.id))
      .offset(offset)
      .limit(DOCUMENT_PAGE_SIZE + 1),
  ]);
  return {
    folders: folders
      .slice(0, DOCUMENT_PAGE_SIZE)
      .filter((row) => canReadFolder(actor.ctx, row))
      .map((row) => toFolderSummary(actor, row)),
    documents: documents
      .slice(0, DOCUMENT_PAGE_SIZE)
      .filter((row) => canReadDocument(actor.ctx, row))
      .map((row) => toSummary(actor, row)),
    nextOffset:
      folders.length > DOCUMENT_PAGE_SIZE || documents.length > DOCUMENT_PAGE_SIZE
        ? offset + DOCUMENT_PAGE_SIZE
        : null,
  };
}

/** Home's newest visible live notes. */
export async function listDocumentPage(db: Db, actor: Actor, workspaceId: string, offset: number) {
  requireMember(actor, workspaceId);
  const rows = await db
    .select(summaryColumns)
    .from(document)
    .where(
      and(
        eq(document.workspaceId, workspaceId),
        isNull(document.deletedAt),
        or(ne(document.visibility, 'private'), eq(document.ownerId, actor.userId)),
      ),
    )
    .orderBy(desc(document.updatedAt), asc(document.id))
    .offset(offset)
    .limit(DOCUMENT_PAGE_SIZE + 1);
  return {
    documents: rows
      .slice(0, DOCUMENT_PAGE_SIZE)
      .filter((row) => canReadDocument(actor.ctx, row))
      .map((row) => toSummary(actor, row)),
    hasMore: rows.length > DOCUMENT_PAGE_SIZE,
  };
}
