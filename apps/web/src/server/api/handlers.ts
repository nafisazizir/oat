import { DocumentKindSchema, DocumentVisibilitySchema, FolderVisibilitySchema } from '@oat/core';
import type { Db } from '@oat/db';
import { z } from 'zod';
import {
  listDocumentPage,
  listSidebarNodesById,
  listSidebarPage,
} from '@oat/services/document-pages';
import { listFolderPage } from '@oat/services/folder-pages';
import {
  HOME_PAGE_SIZE,
  MAX_FOLDER_CHILDREN_PAGES,
  SIDEBAR_ID_BATCH_SIZE,
  TRASH_LOOKUP_BATCH_SIZE,
  type FolderContents,
  type HomePage,
  type SidebarShellPage,
  type SidebarPage,
} from '@oat/services/dto/api-types';
import { listTrashPage } from '@oat/services/trash-pages';
import { documentNode, folderNode } from '@/lib/tree';

import {
  createDocument,
  deleteDocumentForever,
  getDocument,
  listDocuments,
  moveDocument,
  restoreDocument,
  trashDocument,
  updateDocument,
} from '../documents';
import { exportOwnNotes, exportResponse } from '../export/notes';
import {
  createFolder,
  deleteFolder,
  listFolders,
  listMoveDestinations,
  MAX_NAME_LENGTH,
  moveFolder,
  renameFolder,
  searchFolders,
} from '../folders';
import { getSharing, updateSharing } from '../sharing';
import type { RateLimiter } from '@oat/auth';
import type { Actor } from '../actor';

import { ApiError, badRequest } from './errors';
import { type ApiDeps, apiRoute, readJson } from './route';

/*
 * The documents/folders HTTP API (route handlers; the desktop app syncs through the same routes in 3.5).
 * Every handler is: session → zod-validated input → a data-access function that checks `@oat/core`
 * permissions. Shapes: `src/lib/api-types.ts`. Errors: `{ error: { code, message } }` with
 *   401 no session · 403 not allowed (or cross-site cookie write) · 404 unknown or not readable
 *   · 400 bad input / invalid content · 409 stale `baseVersion` (+ `document`: server copy) or
 *   "not in trash" · 422 `confirm_private` (move would make the item private; resend with makePrivate).
 *
 *   GET    /api/documents?workspaceId=…[&trash=1]   live (or trashed) documents the actor can read
 *          with trash=1, optional ids limits reconciliation to those document IDs
 *   GET    /api/documents/trash?workspaceId=…[&cursor=…]  one page of readable trashed documents
 *   POST   /api/documents                            create → 201 DocumentDetail
 *   GET    /api/documents/:id                        DocumentDetail (incl. trashed, if readable)
 *   PATCH  /api/documents/:id                        { baseVersion, title?, contentJson? }
 *   DELETE /api/documents/:id                        move to trash; `?permanent=1` deletes a trashed doc
 *   POST   /api/documents/:id/move                   { folderId, makePrivate? }
 *   POST   /api/documents/:id/restore                out of the trash
 *   GET    /api/documents/:id/share                  DocumentSharing (5.3)
 *   PATCH  /api/documents/:id/share                  { visibility?, shareTranscript?, rotateLink? }
 *                                                    (409 `private_folder` inside a private folder)
 *   GET    /api/folders?workspaceId=…                folders the actor can see
 *   GET    /api/folders/destinations                 bounded suggestions or path matches for Move to
 *   POST   /api/folders/search                       bounded folder title matches for the palette
 *   POST   /api/folders                              create → 201 FolderSummary
 *   PATCH  /api/folders/:id                          { name }
 *   DELETE /api/folders/:id                          delete folder + subfolders, trash their documents
 *   GET    /api/folders/:id/children                 readable direct children (one page by default)
 *   POST   /api/folders/:id/move                     { parentId, makePrivate? }
 *   GET    /api/workspaces/:id/export                 my own notes in that workspace, as a zip of Markdown
 *                                                    (D-36; 404 unless I am a member)
 */

const Id = z.string().min(1).max(100);
const FolderChildrenPages = z.coerce.number().int().min(1).max(MAX_FOLDER_CHILDREN_PAGES);
const PageOffset = z.coerce.number().int().min(0).max(2_147_483_000);
const Title = z.string().max(1000);
/** TipTap JSON; the shape is checked by `validateDoc` in the data layer. */
const Content = z.looseObject({ type: z.literal('doc') });

const CreateDocument = z.strictObject({
  workspaceId: Id,
  folderId: Id.nullish(),
  kind: DocumentKindSchema.optional(),
  title: Title.optional(),
  visibility: z.enum(['private', 'workspace']).optional(),
  contentJson: Content.optional(),
});

const UpdateDocument = z.strictObject({
  baseVersion: z.number().int().min(0),
  title: Title.optional(),
  contentJson: Content.optional(),
});

const MoveDocument = z.strictObject({
  folderId: Id.nullable(),
  makePrivate: z.boolean().optional(),
});

const UpdateSharing = z.strictObject({
  visibility: DocumentVisibilitySchema.optional(),
  shareTranscript: z.boolean().optional(),
  rotateLink: z.boolean().optional(),
});

const CreateFolder = z.strictObject({
  workspaceId: Id,
  parentId: Id.nullish(),
  name: z.string().max(1000),
  visibility: FolderVisibilitySchema.optional(),
});

const RenameFolder = z.strictObject({ name: z.string().max(1000) });
const FolderSearch = z.strictObject({
  workspaceId: Id,
  q: z.string().trim().min(1).max(MAX_NAME_LENGTH),
  excludeIds: z.array(Id),
});
const MoveDestinations = z.object({
  q: z.string().trim().max(1000),
  excludeFolderId: Id.optional(),
});

const MoveFolder = z.strictObject({ parentId: Id.nullable(), makePrivate: z.boolean().optional() });

type IdParams = { id: string };

function workspaceParam(url: URL): string {
  const parsed = Id.safeParse(url.searchParams.get('workspaceId'));
  if (!parsed.success) throw badRequest('workspaceId is required.');
  return parsed.data;
}

const flag = (url: URL, name: string) => ['1', 'true'].includes(url.searchParams.get(name) ?? '');

async function readHomePage(
  db: Db,
  actor: Actor,
  workspaceId: string,
  offset: number,
): Promise<HomePage> {
  const { documents, hasMore } = await listDocumentPage(db, actor, workspaceId, offset);
  return {
    documents: documents.map(({ id, title, kind, updatedAt }) => ({ id, title, kind, updatedAt })),
    nextOffset: hasMore ? offset + HOME_PAGE_SIZE : null,
  };
}

const toSidebarPage = (page: Awaited<ReturnType<typeof listSidebarPage>>): SidebarPage => ({
  nodes: [...page.folders.map(folderNode), ...page.documents.map(documentNode)],
  nextOffset: page.nextOffset,
});

/** An export is one request that reads and compresses up to 2000 notes: a few a minute is plenty. */
export const EXPORTS_PER_MINUTE = 5;

export function createApi(deps: ApiDeps, options: { rateLimiter?: () => RateLimiter } = {}) {
  return {
    sidebar: {
      GET: apiRoute(deps, async ({ db, actor, url }) => {
        if (flag(url, 'shell')) {
          const workspaceId = workspaceParam(url);
          const [privatePage, sharedPage, home] = await Promise.all([
            listSidebarPage(db, actor, workspaceId, { area: 'private', parentId: null }, 0),
            listSidebarPage(db, actor, workspaceId, { area: 'shared', parentId: null }, 0),
            readHomePage(db, actor, workspaceId, 0),
          ]);
          const visible = new Map(
            [...privatePage.documents, ...sharedPage.documents].map((doc) => [doc.id, doc]),
          );
          return {
            private: toSidebarPage(privatePage),
            shared: toSidebarPage(sharedPage),
            home: {
              ...home,
              documents: home.documents.map((doc) => {
                const node = visible.get(doc.id);
                return node?.updatedAt === doc.updatedAt &&
                  node.title === doc.title &&
                  node.kind === doc.kind
                  ? doc.id
                  : doc;
              }),
            },
          } satisfies SidebarShellPage;
        }
        const ids = url.searchParams.get('ids');
        if (ids !== null) {
          let input: unknown;
          try {
            input = JSON.parse(ids);
          } catch {
            throw badRequest('Invalid sidebar item IDs.');
          }
          const parsed = z.array(Id).min(1).max(SIDEBAR_ID_BATCH_SIZE).safeParse(input);
          if (!parsed.success) throw badRequest('Invalid sidebar item IDs.');
          const rows = await listSidebarNodesById(db, actor, workspaceParam(url), parsed.data);
          return {
            nodes: [...rows.folders.map(folderNode), ...rows.documents.map(documentNode)],
            nextOffset: null,
          } satisfies SidebarPage;
        }
        const parsed = z
          .object({
            area: z.enum(['private', 'shared']),
            parentId: Id.optional(),
            offset: PageOffset,
          })
          .safeParse(Object.fromEntries(url.searchParams));
        if (!parsed.success) throw badRequest('Invalid sidebar page.');
        const { area, parentId, offset } = parsed.data;
        const page = await listSidebarPage(
          db,
          actor,
          workspaceParam(url),
          { area, parentId: parentId ?? null },
          offset,
        );
        return toSidebarPage(page);
      }),
    },
    /** `/api/documents` */
    documents: {
      GET: apiRoute(deps, async ({ db, actor, url }) => {
        const trash = flag(url, 'trash');
        const rawIds = url.searchParams.get('ids');
        let ids: string[] | undefined;
        if (rawIds !== null) {
          if (!trash) throw badRequest('Trash is required for a document ID lookup.');
          let input: unknown;
          try {
            input = JSON.parse(rawIds);
          } catch {
            throw badRequest('Invalid document IDs.');
          }
          const parsed = z.array(Id).min(1).max(TRASH_LOOKUP_BATCH_SIZE).safeParse(input);
          if (!parsed.success) throw badRequest('Invalid document IDs.');
          ids = parsed.data;
        }
        return listDocuments(db, actor, workspaceParam(url), {
          trash,
          ids,
        });
      }),
      POST: apiRoute(
        deps,
        async ({ db, actor, request }) =>
          createDocument(db, actor, await readJson(request, CreateDocument)),
        { status: 201 },
      ),
    },
    homePage: {
      GET: apiRoute(deps, async ({ db, actor, url }) => {
        const parsed = PageOffset.safeParse(url.searchParams.get('offset') ?? '0');
        if (!parsed.success) throw badRequest('Invalid Home page.');
        return readHomePage(db, actor, workspaceParam(url), parsed.data);
      }),
    },
    trashPage: {
      GET: apiRoute(deps, async ({ db, actor, url }) =>
        listTrashPage(db, actor, workspaceParam(url), url.searchParams.get('cursor')),
      ),
    },
    /** `/api/documents/[id]` */
    document: {
      GET: apiRoute<IdParams>(deps, async ({ db, actor, params }) =>
        getDocument(db, actor, params.id),
      ),
      PATCH: apiRoute<IdParams>(deps, async ({ db, actor, params, request }) =>
        updateDocument(db, actor, params.id, await readJson(request, UpdateDocument)),
      ),
      DELETE: apiRoute<IdParams>(deps, async ({ db, actor, params, url }) => {
        if (flag(url, 'permanent')) return deleteDocumentForever(db, actor, params.id);
        return trashDocument(db, actor, params.id);
      }),
    },
    /** `/api/documents/[id]/move` */
    documentMove: {
      POST: apiRoute<IdParams>(deps, async ({ db, actor, params, request }) =>
        moveDocument(db, actor, params.id, await readJson(request, MoveDocument)),
      ),
    },
    /** `/api/documents/[id]/restore` */
    documentRestore: {
      POST: apiRoute<IdParams>(deps, async ({ db, actor, params }) =>
        restoreDocument(db, actor, params.id),
      ),
    },
    /** `/api/documents/[id]/share` */
    documentShare: {
      GET: apiRoute<IdParams>(deps, async ({ db, actor, params }) =>
        getSharing(db, actor, params.id),
      ),
      PATCH: apiRoute<IdParams>(deps, async ({ db, actor, params, request }) =>
        updateSharing(db, actor, params.id, await readJson(request, UpdateSharing)),
      ),
    },
    /** `/api/workspaces/[id]/export` */
    workspaceExport: {
      GET: apiRoute<IdParams>(deps, async ({ db, actor, params }) => {
        const id = Id.safeParse(params.id);
        if (!id.success) throw badRequest('Unknown workspace.');
        // Per user, across workspaces, before anything is read.
        if (options.rateLimiter) {
          const hit = await options
            .rateLimiter()
            .hit(`export:${actor.userId}`, EXPORTS_PER_MINUTE, 60);
          if (!hit.allowed) {
            throw new ApiError(
              429,
              'rate_limited',
              'You’ve exported your notes several times just now. Wait a minute and try again.',
              { retryAfter: hit.retryAfter },
            );
          }
        }
        return exportResponse(await exportOwnNotes(db, actor, id.data));
      }),
    },
    /** `/api/folders` */
    folders: {
      GET: apiRoute(deps, async ({ db, actor, url }) =>
        listFolders(db, actor, workspaceParam(url)),
      ),
      POST: apiRoute(
        deps,
        async ({ db, actor, request }) =>
          createFolder(db, actor, await readJson(request, CreateFolder)),
        { status: 201 },
      ),
    },
    /** `/api/folders/search` */
    folderSearch: {
      POST: apiRoute(deps, async ({ db, actor, request }) => {
        const { workspaceId, q, excludeIds } = await readJson(request, FolderSearch);
        return searchFolders(db, actor, workspaceId, q, excludeIds);
      }),
    },
    /** `/api/folders/destinations` */
    folderDestinations: {
      GET: apiRoute(deps, async ({ db, actor, url }) => {
        const parsed = MoveDestinations.safeParse({
          q: url.searchParams.get('q') ?? '',
          excludeFolderId: url.searchParams.get('excludeFolderId') ?? undefined,
        });
        if (!parsed.success) throw badRequest('Invalid move destination search.');
        return listMoveDestinations(
          db,
          actor,
          workspaceParam(url),
          parsed.data.q,
          parsed.data.excludeFolderId,
        );
      }),
    },
    /** `/api/folders/[id]` */
    folder: {
      PATCH: apiRoute<IdParams>(deps, async ({ db, actor, params, request }) =>
        renameFolder(db, actor, params.id, await readJson(request, RenameFolder)),
      ),
      DELETE: apiRoute<IdParams>(deps, async ({ db, actor, params }) =>
        deleteFolder(db, actor, params.id),
      ),
    },
    folderChildren: {
      GET: apiRoute<IdParams>(deps, async ({ db, actor, params, url }) => {
        const pages = FolderChildrenPages.safeParse(url.searchParams.get('pages') ?? 1);
        if (!pages.success) throw badRequest('Invalid folder page count.');
        const { folder, folders, documents, nextCursor } = await listFolderPage(
          db,
          actor,
          params.id,
          url.searchParams.get('cursor'),
          pages.data,
        );
        return {
          folder,
          nodes: [...folders.map(folderNode), ...documents.map(documentNode)],
          nextCursor,
        } satisfies FolderContents;
      }),
    },
    /** `/api/folders/[id]/move` */
    folderMove: {
      POST: apiRoute<IdParams>(deps, async ({ db, actor, params, request }) =>
        moveFolder(db, actor, params.id, await readJson(request, MoveFolder)),
      ),
    },
  };
}

export type Api = ReturnType<typeof createApi>;
