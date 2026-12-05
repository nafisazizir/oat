// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import {
  ConflictCompareDialog,
  ConflictNotice,
  NoteEditConflict,
  type ConflictComparison,
} from './conflicts';
afterEach(cleanup);
const data: ConflictComparison = {
  original: [
    { text: 'Other title', changed: false },
    { text: 'Other text', changed: true },
  ],
  copy: [
    { text: 'Copy title', changed: false },
    { text: 'Copy text', changed: true },
  ],
  canKeepCopy: true,
  canKeepOriginal: true,
};
it('shares status and comparison triggers with both hosts', () => {
  const compare = vi.fn();
  render(
    <ConflictNotice title="Conflicted copy" onCompare={compare}>
      Both versions were kept.
    </ConflictNotice>,
  );
  expect(screen.getByRole('status').textContent).toContain('Both versions');
  expect(screen.getByRole('status').className).toContain('bg-background-200');
  expect(screen.getByRole('status').className).not.toContain('bg-amber-100');
  expect(screen.getByRole('button', { name: 'Compare' }).className).toContain('bg-gray-100');
  fireEvent.click(screen.getByRole('button', { name: 'Compare' }));
  expect(compare).toHaveBeenCalledOnce();
});
it('renders changed lines and explicitly selects each local/server resolution', () => {
  const keep = vi.fn();
  render(
    <ConflictCompareDialog open onOpenChange={vi.fn()} pending={null} data={data} onKeep={keep} />,
  );
  expect(screen.getByTestId('compare-copy').textContent).toContain('Copy text');
  expect(screen.getByText('Other text').className).toContain('bg-amber-200');
  fireEvent.click(screen.getByRole('button', { name: 'Keep this copy' }));
  fireEvent.click(screen.getByRole('button', { name: 'Keep other version' }));
  expect(keep.mock.calls).toEqual([['copy'], ['original']]);
});
it('keeps empty bodies readable and missing originals non-replaceable', () => {
  render(
    <ConflictCompareDialog
      open
      onOpenChange={vi.fn()}
      pending={null}
      data={{ ...data, original: null, copy: [], canKeepCopy: false }}
      onKeep={vi.fn()}
    />,
  );
  expect(screen.getByText('The note this was copied from is gone.')).toBeTruthy();
  expect(
    (screen.getByRole('button', { name: 'Keep this copy' }) as HTMLButtonElement).disabled,
  ).toBe(true);
});
it('exposes load errors with retry instead of keeping the skeleton forever', () => {
  const retry = vi.fn();
  render(
    <ConflictCompareDialog
      open
      onOpenChange={vi.fn()}
      pending={null}
      loadError="Couldn’t load this copy."
      onRetry={retry}
      onKeep={vi.fn()}
    />,
  );
  expect(screen.getByText('Couldn’t load this copy.')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  expect(retry).toHaveBeenCalledOnce();
  expect(
    (screen.getByRole('button', { name: 'Keep this copy' }) as HTMLButtonElement).disabled,
  ).toBe(true);
});
it('blocks permission-restricted and pending resolution actions and shows their status', () => {
  const keep = vi.fn();
  render(
    <ConflictCompareDialog
      open
      onOpenChange={vi.fn()}
      pending="original"
      data={{ ...data, canKeepCopy: false, permissionMessage: 'You can’t edit the note.' }}
      onKeep={keep}
      error="Resolve failed."
    />,
  );
  expect(screen.getByText('Resolve failed.')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Keep this copy' }));
  fireEvent.click(screen.getByRole('button', { name: /Keep other version/ }));
  expect(keep).not.toHaveBeenCalled();
});

const compareNote = (conflict: Parameters<typeof NoteEditConflict>[0]['conflict']) => {
  render(
    <NoteEditConflict
      conflict={conflict}
      autosave={{ error: null, resolving: false, loadLatest: vi.fn(), keepLocal: vi.fn() }}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Compare versions' }));
  return {
    local: within(screen.getByTestId('compare-local')),
    remote: within(screen.getByTestId('compare-remote')),
  };
};

it('highlights formatting, new link targets and task due dates even when visible text is unchanged', () => {
  const version = (href: string, due: string, bold: boolean) => ({
    title: 'Note',
    contentJson: {
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [
            {
              type: 'text',
              text: 'Oat',
              marks: [{ type: 'link', attrs: { href } }, ...(bold ? [{ type: 'bold' }] : [])],
            },
          ],
        },
        {
          type: 'taskList',
          content: [
            {
              type: 'taskItem',
              attrs: { checked: false, due },
              content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Follow up' }] }],
            },
          ],
        },
      ],
    },
  });
  const { local, remote } = compareNote({
    local: version('https://example.com/new', '2026-12-05', true),
    remote: version('https://example.com/old', '2026-12-01', false),
  });
  expect(local.getByText('[**Oat**](https://example.com/new)').className).toContain('bg-amber-200');
  expect(remote.getByText('[Oat](https://example.com/old)').className).toContain('bg-amber-200');
  expect(local.getByText(/Follow up \(due 2026-12-05\)/).className).toContain('bg-amber-200');
  expect(remote.getByText(/Follow up \(due 2026-12-01\)/).className).toContain('bg-amber-200');
});

it('warns when canonical editor data differs but both bodies have identical Markdown', () => {
  const version = (origin: string) => ({
    title: 'Note',
    contentJson: {
      type: 'doc',
      content: [
        { type: 'paragraph', attrs: { origin }, content: [{ type: 'text', text: 'Same text' }] },
      ],
    },
  });
  const { local, remote } = compareNote({ local: version('me'), remote: version('ai') });
  expect(local.getByText('Same text').className).not.toContain('bg-amber-200');
  expect(remote.getByText('Same text').className).not.toContain('bg-amber-200');
  expect(screen.getByRole('note').textContent).toContain('their editor data differs');
});
