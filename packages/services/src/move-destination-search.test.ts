import { expect, it } from 'vitest';

import { matchMoveDestinations } from './move-destination-search.ts';

const folder = (id: string, name: string, parentId: string | null = null) => ({
  id,
  name,
  parentId,
  ownerId: 'owner',
  visibility: 'private' as const,
});

it('finds full paths and ranks matches by name before fuzzy path matches', () => {
  const rows = [
    folder('leaf', 'Archive', 'branch'),
    folder('other', 'Archive draft'),
    folder('branch', 'Release planning', 'root'),
    folder('root', 'Projects'),
  ];
  expect(matchMoveDestinations(rows, 'Archive', undefined, 1)).toEqual([
    {
      id: 'leaf',
      name: 'Archive',
      path: 'Projects / Release planning / Archive',
      ownerId: 'owner',
      visibility: 'private',
    },
  ]);
  expect(matchMoveDestinations(rows, 'planning / arch', undefined, 20).map(({ id }) => id)).toEqual(
    ['leaf'],
  );
  expect(matchMoveDestinations(rows, 'prjcts arch', undefined, 20).map(({ id }) => id)).toEqual([
    'leaf',
  ]);
});

it('skips the moved folder and descendants even when descendants precede their parents', () => {
  const rows = [
    folder('leaf', 'Archive', 'branch'),
    folder('branch', 'Release planning', 'root'),
    folder('outside', 'Archive'),
    folder('root', 'Projects'),
  ];
  expect(matchMoveDestinations(rows, 'Archive', 'root', 20).map(({ id }) => id)).toEqual([
    'outside',
  ]);
});

it('keeps an exact path ahead of earlier-sorting partial paths at the result cap', () => {
  const rows = [
    folder('projects', 'Projects'),
    folder('exact', 'Archive', 'projects'),
    ...Array.from({ length: 20 }, (_, i) => [
      folder(`alpha-${i}`, `Alpha ${i}`),
      folder(`project-${i}`, 'Projects', `alpha-${i}`),
      folder(`archive-${i}`, 'Archive', `project-${i}`),
    ]).flat(),
  ];

  const matches = matchMoveDestinations(rows, 'Projects / Archive', undefined, 20);
  expect(matches).toHaveLength(20);
  expect(matches[0]?.id).toBe('exact');
});

it('stops walking missing and cyclic ancestors', () => {
  const rows = [
    folder('other', 'Orphan', 'missing'),
    folder('a', 'Alpha', 'b'),
    folder('b', 'Beta', 'a'),
  ];
  expect(matchMoveDestinations(rows, 'Orphan', undefined, 20)[0]?.path).toBe('Orphan');
  expect(matchMoveDestinations(rows, 'Alpha', undefined, 20)[0]?.path).toBe('Beta / Alpha');
});
