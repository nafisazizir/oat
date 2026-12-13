/**
 * Folders API (3.3, D-18) against a throwaway database and a real in-process Better Auth: create, list,
 * rename, move (cycles, private conversion of a whole subtree, cross-workspace) and delete (documents go
 * to the trash), with deny cases for anonymous users, non-members, viewers and other people's private
 * folders.
 */
import { findFirstWorkspaceId } from '@oat/auth';
import { document, folder } from '@oat/db';
import { eq, inArray } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { listDocumentPage } from '@oat/services/document-pages';
import type { HomePage, SidebarShellPage } from '@oat/services/dto/api-types';
import { loadActor } from '@oat/services/actor';

import type {
  DocumentDetail,
  FolderContentsPage,
  FolderDestination,
  FolderSummary,
  SidebarPage,
} from '@/lib/api-types';

import { call, createHarness, denies, type Harness, type TestUser } from './test-harness';

let h: Harness;
let owner: TestUser;
let admin: TestUser;
let member: TestUser;
let viewer: TestUser;
let outsider: TestUser;
let team: string;
let ownerOwnWs: string;

beforeAll(async () => {
  h = await createHarness();
  [owner, admin, member, viewer, outsider] = await Promise.all([
    h.signUp('owner'),
    h.signUp('admin'),
    h.signUp('member'),
    h.signUp('viewer'),
    h.signUp('outsider'),
  ]);
  team = await h.teamWorkspace(owner, [
    [admin, 'admin'],
    [member, 'member'],
    [viewer, 'viewer'],
  ]);
  ownerOwnWs = (await findFirstWorkspaceId(h.db, owner.id))!;
}, 60_000);

afterAll(async () => {
  await h?.close();
});

const createFolder = (as: TestUser | null, body: Record<string, unknown>) =>
  call<FolderSummary>(h.api.folders.POST, 'POST', '/api/folders', { as, body });
async function folderOf(as: TestUser, body: Record<string, unknown>): Promise<FolderSummary> {
  const res = await createFolder(as, body);
  expect(res.status, JSON.stringify(res.error)).toBe(201);
  return res.body;
}
const listFolders = (as: TestUser | null, workspaceId: string) =>
  call<FolderSummary[]>(h.api.folders.GET, 'GET', `/api/folders?workspaceId=${workspaceId}`, {
    as,
  });
const searchFolders = (
  as: TestUser | null,
  workspaceId: string,
  q: string,
  excludeIds: string[] = [],
) =>
  call<Pick<FolderSummary, 'id' | 'name'>[]>(
    h.api.folderSearch.POST,
    'POST',
    '/api/folders/search',
    { as, body: { workspaceId, q, excludeIds } },
  );
const moveDestinations = (
  as: TestUser | null,
  workspaceId: string,
  query: Record<string, string> = {},
) =>
  call<FolderDestination[]>(
    h.api.folderDestinations.GET,
    'GET',
    `/api/folders/destinations?${new URLSearchParams({ workspaceId, ...query })}`,
    { as },
  );
const rename = (as: TestUser | null, id: string, name: string) =>
  call<FolderSummary>(h.api.folder.PATCH, 'PATCH', `/api/folders/${id}`, {
    as,
    body: { name },
    params: { id },
  });
const remove = (as: TestUser | null, id: string) =>
  call<{ trashedDocumentIds: string[] }>(h.api.folder.DELETE, 'DELETE', `/api/folders/${id}`, {
    as,
    params: { id },
  });
const moveFolder = (as: TestUser | null, id: string, body: unknown) =>
  call<FolderSummary>(h.api.folderMove.POST, 'POST', `/api/folders/${id}/move`, {
    as,
    body,
    params: { id },
  });
async function docIn(
  as: TestUser,
  folderId: string | null,
  extra: Record<string, unknown> = {},
): Promise<DocumentDetail> {
  const res = await call<DocumentDetail>(h.api.documents.POST, 'POST', '/api/documents', {
    as,
    body: { workspaceId: team, folderId, ...extra },
  });
  expect(res.status, JSON.stringify(res.error)).toBe(201);
  return res.body;
}

describe('folders', () => {
  it('pages visible direct children in folder-first order, across ties and deleted cursors', async () => {
    denies('GET /api/folders/[id]/children');
    const parent = await folderOf(owner, {
      workspaceId: team,
      name: 'Paged',
      visibility: 'workspace',
    });
    const secret = await folderOf(owner, { workspaceId: team, name: 'Secret paged folder' });
    const createdAt = new Date('2026-01-01T00:00:00Z');
    const folders = Array.from(
      { length: 25 },
      (_, i) => `page-folder-${String(i).padStart(2, '0')}`,
    );
    const notes = Array.from({ length: 26 }, (_, i) => `page-note-${String(i).padStart(2, '0')}`);
    await h.db.insert(folder).values([
      ...folders.toReversed().map((id) => ({
        id,
        name: id,
        parentId: parent.id,
        workspaceId: team,
        ownerId: owner.id,
        visibility: 'workspace' as const,
        createdAt,
      })),
      {
        id: 'page-folder-private',
        name: 'Hidden folder',
        parentId: parent.id,
        workspaceId: team,
        ownerId: owner.id,
        visibility: 'private',
        createdAt,
      },
    ]);
    await h.db.insert(document).values([
      ...notes.toReversed().map((id) => ({
        id,
        folderId: parent.id,
        workspaceId: team,
        ownerId: owner.id,
        kind: 'page' as const,
        visibility: 'workspace' as const,
        createdAt,
      })),
      {
        id: 'page-note-own',
        folderId: parent.id,
        workspaceId: team,
        ownerId: member.id,
        kind: 'page',
        visibility: 'private',
        createdAt,
      },
      {
        id: 'page-note-private',
        folderId: parent.id,
        workspaceId: team,
        ownerId: owner.id,
        kind: 'page',
        visibility: 'private',
        createdAt,
      },
      {
        id: 'page-note-trashed',
        folderId: parent.id,
        workspaceId: team,
        ownerId: owner.id,
        kind: 'page',
        visibility: 'workspace',
        createdAt,
        deletedAt: createdAt,
      },
      {
        id: 'page-note-grandchild',
        folderId: folders[0],
        workspaceId: team,
        ownerId: owner.id,
        kind: 'page',
        visibility: 'workspace',
        createdAt,
      },
    ]);
    const read = (
      as: TestUser | null,
      id: string,
      cursor: string | null = null,
      pages?: string,
    ) => {
      const query = new URLSearchParams();
      if (cursor !== null) query.set('cursor', cursor);
      if (pages !== undefined) query.set('pages', pages);
      return call<FolderContentsPage>(
        h.api.folderChildren.GET,
        'GET',
        `/api/folders/${id}/children?${query}`,
        { as, params: { id } },
      );
    };
    const first = await read(member, parent.id);
    expect(first.status).toBe(200);
    expect(first.body.nodes.map(({ id }) => id)).toEqual(folders.slice(0, 24));
    expect(first.body.nextCursor).not.toBeNull();
    // A cursor keeps its place even if the boundary item is deleted before the next request.
    await h.db.delete(folder).where(eq(folder.id, folders[23]!));
    const second = await read(member, parent.id, first.body.nextCursor);
    expect(second.body.nodes.map(({ id }) => id)).toEqual([folders[24], ...notes.slice(0, 23)]);
    expect(second.body.nextCursor).not.toBeNull();
    const last = await read(member, parent.id, second.body.nextCursor);
    expect(last.body.nodes.map(({ id }) => id)).toEqual([...notes.slice(23), 'page-note-own']);
    expect(last.body.nextCursor).toBeNull();

    const batched = await read(member, parent.id, first.body.nextCursor, '2');
    expect(batched.status).toBe(200);
    expect(batched.body.nodes).toEqual([...second.body.nodes, ...last.body.nodes]);
    expect(batched.body.nextCursor).toBeNull();
    const prefix = await read(member, parent.id, null, '2');
    expect(prefix.body.nodes.map(({ id }) => id)).toEqual([
      ...folders.filter((_, i) => i !== 23),
      ...notes.slice(0, 24),
    ]);
    expect(
      (await read(member, parent.id, prefix.body.nextCursor)).body.nodes.map(({ id }) => id),
    ).toEqual([...notes.slice(24), 'page-note-own']);
    for (const invalid of ['0', '1.5', '11', 'no']) {
      expect((await read(member, parent.id, null, invalid)).status).toBe(400);
    }
    expect((await read(member, secret.id, first.body.nextCursor, '2')).status).toBe(404);

    expect((await read(member, folders[0]!)).body.nodes.map(({ id }) => id)).toEqual([
      'page-note-grandchild',
    ]);
    expect((await read(member, secret.id, first.body.nextCursor)).status).toBe(404);
    expect((await read(outsider, parent.id)).status).toBe(404);
    expect((await read(null, parent.id)).status).toBe(401);
    expect((await read(member, parent.id, 'invalid')).status).toBe(400);
  });

  it('paginates the sidebar without showing private or trashed documents', async () => {
    denies('GET /api/sidebar');
    denies('GET /api/documents/home');
    const ws = await h.teamWorkspace(owner, [[member, 'member']]);
    const [shared] = await h.db
      .insert(folder)
      .values({
        workspaceId: ws,
        ownerId: owner.id,
        name: 'Shared',
        visibility: 'workspace',
      })
      .returning();
    const [secret] = await h.db
      .insert(folder)
      .values({
        workspaceId: ws,
        ownerId: owner.id,
        name: 'Secret',
        visibility: 'private',
      })
      .returning();
    await h.db.insert(document).values([
      ...Array.from({ length: 25 }, (_, n) => ({
        id: `sidebar-shared-${n}`,
        workspaceId: ws,
        ownerId: owner.id,
        kind: 'page' as const,
        visibility: 'workspace' as const,
        createdAt: new Date(2026, 0, n + 1),
        updatedAt: new Date(2026, 0, 25 - n),
      })),
      {
        id: 'sidebar-child',
        workspaceId: ws,
        ownerId: owner.id,
        folderId: shared!.id,
        kind: 'page',
        visibility: 'workspace',
      },
      {
        id: 'sidebar-private-child',
        workspaceId: ws,
        ownerId: owner.id,
        folderId: shared!.id,
        kind: 'page',
        visibility: 'private',
      },
      {
        id: 'sidebar-trashed',
        workspaceId: ws,
        ownerId: owner.id,
        kind: 'page',
        visibility: 'workspace',
        deletedAt: new Date(),
      },
    ]);
    const list = (as: TestUser, query: string) =>
      call<SidebarPage>(h.api.sidebar.GET, 'GET', `/api/sidebar?workspaceId=${ws}&${query}`, {
        as,
      });
    expect((await list(outsider, 'area=shared&offset=0')).status).toBe(404);
    expect((await list(member, `area=private&offset=0&parentId=${secret!.id}`)).status).toBe(404);
    const first = await list(member, 'area=shared&offset=0');
    expect(first.body.nodes).toHaveLength(25);
    expect(first.body.nodes[0]?.id).toBe(shared!.id);
    expect(first.body.nodes[1]?.id).toBe('sidebar-shared-0');
    expect(first.body.nextOffset).toBe(24);
    const second = await list(member, 'area=shared&offset=24');
    expect(second.body.nodes.map((item) => item.id)).toEqual(['sidebar-shared-24']);
    expect(second.body.nextOffset).toBeNull();
    const ids = encodeURIComponent(
      JSON.stringify([secret!.id, shared!.id, 'sidebar-shared-24', 'sidebar-trashed']),
    );
    const retained = await list(member, `ids=${ids}`);
    expect(retained.status).toBe(200);
    expect(retained.body.nodes.map(({ id }) => id)).toEqual([shared!.id, 'sidebar-shared-24']);
    expect((await list(outsider, `ids=${ids}`)).status).toBe(404);
    expect((await list(member, 'ids=invalid')).status).toBe(400);
    const nested = await list(member, `area=shared&offset=0&parentId=${shared!.id}`);
    expect(nested.body.nodes.map((item) => item.id)).toEqual(['sidebar-child']);
    const privateRoots = await list(owner, 'area=private&offset=0');
    expect(privateRoots.body.nodes.map((item) => item.id)).toEqual([
      secret!.id,
      'sidebar-private-child',
    ]);
    const actor = await loadActor(h.db, member.id);
    const homeFirst = await listDocumentPage(h.db, actor, ws, 0);
    const homeLast = await listDocumentPage(h.db, actor, ws, 24);
    const desktopHome = (as: TestUser, offset: string) =>
      call<HomePage>(
        h.api.homePage.GET,
        'GET',
        `/api/documents/home?workspaceId=${ws}&offset=${offset}`,
        { as },
      );
    expect((await desktopHome(outsider, '0')).status).toBe(404);
    expect((await desktopHome(member, '-1')).status).toBe(400);
    const homeSummaries = ({ documents }: typeof homeFirst) =>
      documents.map(({ id, title, kind, updatedAt }) => ({ id, title, kind, updatedAt }));
    const shellPage = (as: TestUser) =>
      call<SidebarShellPage>(
        h.api.sidebar.GET,
        'GET',
        `/api/sidebar?workspaceId=${ws}&shell=true`,
        { as },
      );
    expect((await shellPage(outsider)).status).toBe(404);
    const { body: initial } = await shellPage(member);
    expect(initial.shared).toEqual(first.body);
    expect(initial.home.nextOffset).toBe(24);
    expect(initial.home.documents).toContain('sidebar-shared-0');
    expect(initial.home.documents).toContainEqual(expect.objectContaining({ id: 'sidebar-child' }));
    const rootNodes = [...initial.private.nodes, ...initial.shared.nodes];
    expect(
      initial.home.documents.map((entry) =>
        typeof entry === 'string' ? rootNodes.find(({ id }) => id === entry)?.id : entry.id,
      ),
    ).toEqual(homeFirst.documents.map(({ id }) => id));
    expect((await desktopHome(member, '0')).body).toEqual({
      documents: homeSummaries(homeFirst),
      nextOffset: 24,
    });
    expect((await desktopHome(member, '24')).body).toEqual({
      documents: homeSummaries(homeLast),
      nextOffset: null,
    });
    expect(homeFirst.documents).toHaveLength(24);
    expect(homeFirst.hasMore).toBe(true);
    expect(homeLast.documents).toHaveLength(2);
    expect(homeLast.hasMore).toBe(false);
    const homeIds = new Set([...homeFirst.documents, ...homeLast.documents].map((item) => item.id));
    expect(homeIds.size).toBe(26);
    expect(homeIds.has('sidebar-child')).toBe(true);
    expect(homeIds.has('sidebar-private-child')).toBe(false);
    expect(homeIds.has('sidebar-trashed')).toBe(false);
  });

  it('keeps creation and ID order across root and folder page boundaries', async () => {
    const ws = await h.teamWorkspace(owner, [[member, 'member']]);
    const [parent] = await h.db
      .insert(folder)
      .values({ workspaceId: ws, ownerId: owner.id, name: 'Parent', visibility: 'workspace' })
      .returning();
    for (const [branch, folderId] of [
      ['root', null],
      ['child', parent!.id],
    ] as const) {
      const entries = Array.from({ length: 26 }, (_, n) => ({
        id: `ordered-${branch}-${String(n).padStart(2, '0')}`,
        workspaceId: ws,
        ownerId: owner.id,
        folderId,
        kind: 'page' as const,
        visibility: 'workspace' as const,
        createdAt: new Date(2026, 0, Math.floor((n + 1) / 2) + 1),
      }));
      await h.db.insert(document).values(entries.toReversed());
      const list = (offset: number) =>
        call<SidebarPage>(
          h.api.sidebar.GET,
          'GET',
          `/api/sidebar?workspaceId=${ws}&area=shared&offset=${offset}${folderId ? `&parentId=${folderId}` : ''}`,
          { as: member },
        );
      const first = await list(0);
      const second = await list(24);
      expect(
        first.body.nodes.filter((node) => node.kind === 'page').map((node) => node.id),
      ).toEqual(entries.slice(0, 24).map((entry) => entry.id));
      expect(first.body.nextOffset).toBe(24);
      expect(second.body.nodes.map((node) => node.id)).toEqual(
        entries.slice(24).map((entry) => entry.id),
      );
      expect(second.body.nextOffset).toBeNull();
    }
  });

  it('anonymous: 401 everywhere', async () => {
    expect((await createFolder(null, { workspaceId: team, name: 'x' })).status).toBe(401);
    expect((await listFolders(null, team)).status).toBe(401);
    expect((await rename(null, 'x', 'y')).status).toBe(401);
    expect((await remove(null, 'x')).status).toBe(401);
    expect((await moveFolder(null, 'x', { parentId: null })).status).toBe(401);
  });

  it('searches readable folder titles beyond the first page and returns bounded, ranked matches', async () => {
    const prefix = 'Palette %_';
    const root = await folderOf(owner, {
      workspaceId: team,
      name: 'Palette parent',
      visibility: 'workspace',
    });
    const names = Array.from({ length: 25 }, (_, i) => `${prefix} Archive ${i}`);
    await h.db.insert(folder).values(
      names.map((name, i) => ({
        id: `search-folder-${i}`,
        workspaceId: team,
        ownerId: owner.id,
        parentId: root.id,
        visibility: 'workspace' as const,
        name,
      })),
    );
    const exact = await folderOf(owner, {
      workspaceId: team,
      name: prefix,
      visibility: 'workspace',
    });
    const secret = await folderOf(owner, { workspaceId: team, name: `${prefix} Secret` });
    await folderOf(owner, { workspaceId: ownerOwnWs, name: `${prefix} Different workspace` });
    await folderOf(owner, {
      workspaceId: team,
      name: 'Palette xy Not a match',
      visibility: 'workspace',
    });

    const matches = await searchFolders(member, team, prefix.toLowerCase());
    expect(matches.status).toBe(200);
    expect(matches.body).toHaveLength(20);
    expect(matches.body[0]).toEqual({ id: exact.id, name: exact.name });
    expect(matches.body.slice(1).every(({ name }) => names.includes(name))).toBe(true);
    const loadedIds = matches.body.map(({ id }) => id);
    const remaining = await searchFolders(member, team, prefix, loadedIds);
    expect(remaining.status).toBe(200);
    expect(remaining.body).toHaveLength(6);
    expect(remaining.body.every(({ id }) => !loadedIds.includes(id))).toBe(true);
    expect((await searchFolders(member, team, 'pal%_arc24')).body).toEqual([
      { id: 'search-folder-24', name: names[24] },
    ]);
    expect((await searchFolders(member, team, secret.name)).body).toEqual([]);
    expect((await searchFolders(owner, team, secret.name)).body).toEqual([
      { id: secret.id, name: secret.name },
    ]);
    expect((await searchFolders(owner, team, `${prefix} Different workspace`)).body).toEqual([]);
    expect((await searchFolders(outsider, team, prefix)).status).toBe(404);
    expect((await searchFolders(null, team, prefix)).status).toBe(401);
    expect((await searchFolders(member, team, ' ')).status).toBe(400);
  });

  it('create: private by default, inherits a shared parent, always private inside a private one', async () => {
    const mine = await folderOf(owner, { workspaceId: team, name: '  Notes  ' });
    expect(mine).toMatchObject({ name: 'Notes', visibility: 'private', parentId: null });
    const shared = await folderOf(owner, {
      workspaceId: team,
      name: 'Shared',
      visibility: 'workspace',
    });
    const child = await folderOf(member, { workspaceId: team, name: 'Child', parentId: shared.id });
    expect(child.visibility).toBe('workspace');
    const forcedPrivate = await folderOf(owner, {
      workspaceId: team,
      name: 'In private',
      parentId: mine.id,
      visibility: 'workspace',
    });
    expect(forcedPrivate.visibility).toBe('private');
    expect((await createFolder(owner, { workspaceId: team, name: '   ' })).status).toBe(400);
  });

  it('finds unloaded folders with adjacent letters transposed in the palette query', async () => {
    const correct = await folderOf(owner, { workspaceId: team, name: 'Project archive' });
    const exact = await folderOf(owner, { workspaceId: team, name: 'Proejct archive' });
    await folderOf(owner, { workspaceId: team, name: 'Projaect archive' });
    expect((await searchFolders(owner, team, 'Proejct archive')).body).toEqual([
      { id: exact.id, name: exact.name },
      { id: correct.id, name: correct.name },
    ]);
    expect((await searchFolders(owner, team, 'Proejct archive', [exact.id])).body).toEqual([
      { id: correct.id, name: correct.name },
    ]);
  });

  it('deny: non-members 404, viewers 403, other people’s private folders 404', async () => {
    denies(
      'GET /api/folders',
      'POST /api/folders/search',
      'POST /api/folders',
      'PATCH /api/folders/[id]',
      'DELETE /api/folders/[id]',
      'POST /api/folders/[id]/move',
    );
    expect((await createFolder(outsider, { workspaceId: team, name: 'x' })).status).toBe(404);
    expect((await listFolders(outsider, team)).status).toBe(404);
    expect((await createFolder(viewer, { workspaceId: team, name: 'x' })).status).toBe(403);

    const secret = await folderOf(owner, { workspaceId: team, name: 'Secret' });
    expect((await listFolders(member, team)).body.map((f) => f.id)).not.toContain(secret.id);
    expect((await listFolders(owner, team)).body.map((f) => f.id)).toContain(secret.id);
    for (const user of [member, admin, viewer, outsider]) {
      expect((await rename(user, secret.id, 'mine now')).status).toBe(404);
      expect((await remove(user, secret.id)).status).toBe(404);
      expect((await moveFolder(user, secret.id, { parentId: null })).status).toBe(404);
      // Viewers are refused before the folder is looked up (they can't create anywhere).
      expect(
        (await createFolder(user, { workspaceId: team, name: 'in', parentId: secret.id })).status,
      ).toBe(user === viewer ? 403 : 404);
    }
  });

  it('rename: editors rename shared folders, viewers can’t', async () => {
    const shared = await folderOf(owner, { workspaceId: team, name: 'A', visibility: 'workspace' });
    expect((await rename(viewer, shared.id, 'B')).status).toBe(403);
    const ok = await rename(member, shared.id, 'B');
    expect(ok.status).toBe(200);
    expect(ok.body.name).toBe('B');
    expect(ok.body.access.edit).toBe(true);
  });

  it('move: refuses cycles and cross-workspace targets', async () => {
    const a = await folderOf(owner, { workspaceId: team, name: 'a', visibility: 'workspace' });
    const b = await folderOf(owner, { workspaceId: team, name: 'b', parentId: a.id });
    const c = await folderOf(owner, { workspaceId: team, name: 'c', parentId: b.id });
    expect((await moveFolder(owner, a.id, { parentId: a.id })).status).toBe(400);
    expect((await moveFolder(owner, a.id, { parentId: c.id })).status).toBe(400);
    const elsewhere = await folderOf(owner, { workspaceId: ownerOwnWs, name: 'elsewhere' });
    expect((await moveFolder(owner, a.id, { parentId: elsewhere.id })).status).toBe(404);
    const ok = await moveFolder(owner, c.id, { parentId: null });
    expect(ok.status).toBe(200);
    expect(ok.body.parentId).toBeNull();
  });

  it('concurrent moves A→B and B→A: one wins, the other is refused, no cycle', async () => {
    for (let round = 0; round < 5; round++) {
      const a = await folderOf(owner, {
        workspaceId: team,
        name: `A${round}`,
        visibility: 'workspace',
      });
      const b = await folderOf(owner, {
        workspaceId: team,
        name: `B${round}`,
        visibility: 'workspace',
      });
      const results = await Promise.all([
        moveFolder(owner, a.id, { parentId: b.id }),
        moveFolder(owner, b.id, { parentId: a.id }),
      ]);
      expect(results.map((r) => r.status).toSorted()).toEqual([200, 400]);
      const rows = await h.db
        .select()
        .from(folder)
        .where(inArray(folder.id, [a.id, b.id]));
      // Exactly one of them is still at the root.
      expect(rows.filter((r) => r.parentId === null)).toHaveLength(1);
    }
  });

  it('a page created in a subtree while it is moved into a private folder is never swept private', async () => {
    for (let round = 0; round < 5; round++) {
      const shared = await folderOf(owner, {
        workspaceId: team,
        name: `S${round}`,
        visibility: 'workspace',
      });
      const target = await folderOf(owner, { workspaceId: team, name: `P${round}` });
      const [moved, created] = await Promise.all([
        moveFolder(owner, shared.id, { parentId: target.id, makePrivate: true }),
        call<DocumentDetail>(h.api.documents.POST, 'POST', '/api/documents', {
          as: member,
          body: { workspaceId: team, folderId: shared.id },
        }),
      ]);
      if (created.status === 201) {
        // The member's page got in first: the move must have been refused, and the page stays shared.
        expect(moved.status).toBe(403);
        const [row] = await h.db.select().from(document).where(eq(document.id, created.body.id));
        expect(row!.visibility).toBe('workspace');
      } else {
        // The move got in first: the folder is now the owner's private one, invisible to the member.
        expect(moved.status).toBe(200);
        expect(created.status).toBe(404);
      }
    }
  });

  it('move into a private folder converts the whole subtree (after confirmation)', async () => {
    const shared = await folderOf(owner, { workspaceId: team, name: 'S', visibility: 'workspace' });
    const sub = await folderOf(owner, { workspaceId: team, name: 'S/sub', parentId: shared.id });
    const d1 = await docIn(owner, shared.id);
    const d2 = await docIn(owner, sub.id);
    expect([d1.visibility, d2.visibility]).toEqual(['workspace', 'workspace']);
    const target = await folderOf(owner, { workspaceId: team, name: 'Private target' });

    const unconfirmed = await moveFolder(owner, shared.id, { parentId: target.id });
    expect(unconfirmed.status).toBe(422);
    const moved = await moveFolder(owner, shared.id, { parentId: target.id, makePrivate: true });
    expect(moved.status).toBe(200);
    expect(moved.body).toMatchObject({ parentId: target.id, visibility: 'private' });

    const folders = await h.db.select().from(folder).where(eq(folder.id, sub.id));
    expect(folders[0]!.visibility).toBe('private');
    const docs = await h.db
      .select()
      .from(document)
      .where(inArray(document.id, [d1.id, d2.id]));
    expect(docs.map((d) => d.visibility)).toEqual(['private', 'private']);
    expect(docs.every((d) => d.version === 1)).toBe(true);
  });

  it('move into a private folder is refused when the subtree holds someone else’s items', async () => {
    const shared = await folderOf(owner, {
      workspaceId: team,
      name: 'S2',
      visibility: 'workspace',
    });
    await docIn(member, shared.id);
    const target = await folderOf(owner, { workspaceId: team, name: 'P2' });
    const res = await moveFolder(owner, shared.id, { parentId: target.id, makePrivate: true });
    expect(res.status).toBe(403);
  });

  it('delete: trashes documents inside (they restore to the root); refuses others’ items for members', async () => {
    const shared = await folderOf(member, {
      workspaceId: team,
      name: 'D',
      visibility: 'workspace',
    });
    const sub = await folderOf(member, { workspaceId: team, name: 'D/sub', parentId: shared.id });
    const d1 = await docIn(member, shared.id);
    const d2 = await docIn(member, sub.id);
    const others = await docIn(owner, sub.id);

    // The member can't trash the owner's document, so the folder delete is refused as a whole.
    expect((await remove(member, shared.id)).status).toBe(403);
    expect((await remove(viewer, shared.id)).status).toBe(403);

    const res = await remove(admin, shared.id);
    expect(res.status).toBe(200);
    expect(res.body.trashedDocumentIds.toSorted()).toEqual([d1.id, d2.id, others.id].toSorted());
    expect(
      await h.db
        .select()
        .from(folder)
        .where(inArray(folder.id, [shared.id, sub.id])),
    ).toEqual([]);
    const docs = await h.db
      .select()
      .from(document)
      .where(inArray(document.id, [d1.id, d2.id, others.id]));
    expect(docs.every((d) => d.deletedAt !== null && d.folderId === null)).toBe(true);

    const restored = await call<DocumentDetail>(
      h.api.documentRestore.POST,
      'POST',
      `/api/documents/${d1.id}/restore`,
      { as: member, params: { id: d1.id } },
    );
    expect(restored.status).toBe(200);
    expect(restored.body).toMatchObject({ folderId: null, deletedAt: null });
  });

  it('bounds Move to suggestions and filters deep path matches by access and subtree', async () => {
    denies('GET /api/folders/destinations');
    const root = await folderOf(owner, {
      workspaceId: team,
      name: 'Move destinations project',
      visibility: 'workspace',
    });
    const branch = await folderOf(owner, {
      workspaceId: team,
      name: 'Release planning',
      parentId: root.id,
      visibility: 'workspace',
    });
    const leaf = await folderOf(owner, {
      workspaceId: team,
      name: 'Archive',
      parentId: branch.id,
      visibility: 'workspace',
    });
    const secret = await folderOf(owner, { workspaceId: team, name: 'Secret move destination' });
    await h.db.insert(folder).values(
      Array.from({ length: 24 }, (_, i) => ({
        name: `Move destinations project ${i}`,
        workspaceId: team,
        ownerId: owner.id,
        visibility: 'workspace' as const,
      })),
    );

    const suggestions = await moveDestinations(member, team);
    expect(suggestions.status).toBe(200);
    expect(suggestions.body).toHaveLength(20);
    expect(suggestions.body.map(({ id }) => id)).not.toContain(leaf.id);
    expect(
      (await moveDestinations(member, team, { q: 'Move destinations project' })).body,
    ).toHaveLength(20);
    expect((await moveDestinations(member, team, { q: 'planning / archive' })).body).toEqual([
      {
        id: leaf.id,
        name: leaf.name,
        path: 'Move destinations project / Release planning / Archive',
        ownerId: owner.id,
        visibility: 'workspace',
      },
    ]);
    expect(
      (await moveDestinations(member, team, { q: 'planning / archive', excludeFolderId: root.id }))
        .body,
    ).toEqual([]);
    expect((await moveDestinations(member, team, { q: secret.name })).body).toEqual([]);
    expect((await moveDestinations(owner, team, { q: secret.name })).body[0]?.id).toBe(secret.id);
    expect((await moveDestinations(viewer, team, { q: 'archive' })).body).toEqual([]);
    expect((await moveDestinations(outsider, team)).status).toBe(404);
    expect((await moveDestinations(null, team)).status).toBe(401);
  });
});
