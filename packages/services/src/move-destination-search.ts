import type { FolderDestination } from './dto/api-types.ts';

type Folder = Omit<FolderDestination, 'path'> & { parentId: string | null };

const normalize = (text: string) => text.toLowerCase().replace(/\s+/g, ' ').trim();

function containsInOrder(text: string, needle: string) {
  let start = 0;
  for (const char of needle) {
    const at = text.indexOf(char, start);
    if (at === -1) return false;
    start = at + char.length;
  }
  return true;
}

export function matchMoveDestinations(
  folders: readonly Folder[],
  query: string,
  excludeFolderId: string | undefined,
  limit: number,
): FolderDestination[] {
  const byId = new Map(folders.map((folder) => [folder.id, folder]));
  const paths = new Map<string, string | null>();
  if (excludeFolderId) paths.set(excludeFolderId, null);
  const q = normalize(query);

  function pathTo(folder: Folder) {
    const chain: Folder[] = [];
    const seen = new Set<string>();
    let path: string | null = '';
    let current: Folder | undefined = folder;
    while (current && !seen.has(current.id)) {
      const cached = paths.get(current.id);
      if (cached !== undefined) {
        path = cached;
        break;
      }
      seen.add(current.id);
      chain.push(current);
      current = current.parentId ? byId.get(current.parentId) : undefined;
    }
    for (const segment of chain.reverse()) {
      const title = segment.name.trim() || 'Untitled folder';
      if (path !== null) path = path ? `${path} / ${title}` : title;
      paths.set(segment.id, path);
    }
    return path;
  }

  const matches = folders.flatMap((folder) => {
    const { id, name, visibility, ownerId } = folder;
    const path = pathTo(folder);
    if (path === null) return [];
    const title = normalize(name);
    const full = normalize(path);
    const rank =
      full === q
        ? 0
        : title === q
          ? 1
          : title.startsWith(q)
            ? 2
            : title.includes(q)
              ? 3
              : full.includes(q)
                ? 4
                : containsInOrder(full, q)
                  ? 5
                  : -1;
    return rank < 0 ? [] : [{ rank, destination: { id, name, visibility, ownerId, path } }];
  });
  return matches
    .sort(
      (a, b) =>
        a.rank - b.rank ||
        a.destination.path.localeCompare(b.destination.path) ||
        a.destination.id.localeCompare(b.destination.id),
    )
    .slice(0, limit)
    .map(({ destination }) => destination);
}
