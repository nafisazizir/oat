// @vitest-environment jsdom
import { createOatClient, OatApiError } from '@oat/client';
import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState, type ReactNode } from 'react';
import { useAppShortcut } from '@oat/ui/hooks/use-app-shortcut';
import { describe, expect, it, vi } from 'vitest';
import { FeatureUiProvider, type FeatureUiAdapter, type LinkComponent } from './provider';
import { SearchDialog } from './search-dialog';
import { SearchView } from './search-view';
import type { SearchSource } from './sources';
import { useSearch } from './use-search';

const hit = {
  id: 'doc',
  workspaceId: 'w',
  kind: 'page' as const,
  title: 'Found',
  titleHtml: '<mark>Found</mark>',
  snippetHtml: 'Text',
  visibility: 'private' as const,
  updatedAt: '2026-11-21T00:00:00Z',
};
function adapter(sources: SearchSource[]): FeatureUiAdapter {
  const transport = vi.fn(async () => ({ status: 200, json: async () => ({}) }));
  return {
    client: createOatClient(transport),
    transport,
    searchSources: sources,
    navigate: vi.fn(),
    workspaceId: 'w',
    user: { id: 'u', name: 'User', email: 'u@example.com' },
    notify: { success: vi.fn(), error: vi.fn() },
  };
}
const found: SearchSource = {
  id: 'local',
  search: async (q) => ({ query: q, notes: { items: [hit], nextCursor: null } }),
};
function wrap(value: FeatureUiAdapter) {
  return function Wrapper({ children }: { children: ReactNode }) {
    return <FeatureUiProvider value={value}>{children}</FeatureUiProvider>;
  };
}

describe('search lifecycle', () => {
  it('does not search blank input and aborts in-flight searches on keystroke and unmount', async () => {
    const signals: AbortSignal[] = [];
    const search = vi.fn((_q: string, { signal }: { signal: AbortSignal }) => {
      signals.push(signal);
      return new Promise<never>(() => {});
    });
    const { rerender, unmount } = renderHook(({ q }) => useSearch(q, { type: 'all', delay: 0 }), {
      initialProps: { q: '' },
      wrapper: wrap(adapter([{ id: 'local', search }])),
    });
    expect(search).not.toHaveBeenCalled();
    rerender({ q: 'one' });
    await waitFor(() => expect(signals).toHaveLength(1));
    rerender({ q: 'two' });
    expect(signals[0]?.aborted).toBe(true);
    await waitFor(() => expect(signals).toHaveLength(2));
    unmount();
    expect(signals[1]?.aborted).toBe(true);
  });

  it('ignores late results from a superseded source', async () => {
    let finish!: (data: { query: string }) => void;
    const source: SearchSource = {
      id: 'local',
      search: (q) =>
        q === 'old'
          ? new Promise((resolve) => {
              finish = resolve;
            })
          : Promise.resolve({ query: q }),
    };
    const { result, rerender } = renderHook(({ q }) => useSearch(q, { type: 'all', delay: 0 }), {
      initialProps: { q: 'old' },
      wrapper: wrap(adapter([source])),
    });
    await waitFor(() => expect(finish).toBeDefined());
    rerender({ q: 'new' });
    await waitFor(() => expect(result.current.status).toBe('done'));
    await act(async () => finish({ query: 'old' }));
    expect(result.current).toMatchObject({ status: 'done', data: { query: 'new' } });
  });
});

describe('SearchDialog', () => {
  function TogglePalette() {
    const [open, setOpen] = useState(true);
    useAppShortcut('palette', () => setOpen((value) => !value));
    return (
      <>
        <output data-testid="palette-state">{open ? 'open' : 'closed'}</output>
        <SearchDialog open={open} onOpenChange={setOpen} />
      </>
    );
  }
  it.each(['ctrlKey', 'metaKey'] as const)(
    'closes exactly once on %s+K before cmdk consumes the chord',
    (modifier) => {
      render(<TogglePalette />, { wrapper: wrap(adapter([])) });
      fireEvent.keyDown(screen.getByRole('combobox'), { key: 'k', [modifier]: true });
      expect(screen.getByTestId('palette-state').textContent).toBe('closed');
    },
  );
  it.each([{ shiftKey: true }, { altKey: true }, { repeat: true }])(
    'retains palette shortcut guards for %j',
    (extra) => {
      render(<TogglePalette />, { wrapper: wrap(adapter([])) });
      fireEvent.keyDown(screen.getByRole('combobox'), { key: 'k', ctrlKey: true, ...extra });
      expect(screen.getByTestId('palette-state').textContent).toBe('open');
    },
  );
  it('does not close when a palette descendant already handled the chord', () => {
    render(<TogglePalette />, { wrapper: wrap(adapter([])) });
    const event = new KeyboardEvent('keydown', {
      key: 'k',
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    });
    event.preventDefault();
    fireEvent(screen.getByRole('combobox'), event);
    expect(screen.getByTestId('palette-state').textContent).toBe('open');
  });
  it('supports keyboard navigation and selection of host commands', async () => {
    const first = vi.fn();
    const second = vi.fn();
    const close = vi.fn();
    render(
      <SearchDialog
        open
        onOpenChange={close}
        commandGroups={[
          {
            heading: 'Actions',
            items: [
              { value: 'one', text: 'One', icon: null, onSelect: first },
              { value: 'two', text: 'Two', icon: null, onSelect: second },
            ],
          },
        ]}
      />,
      { wrapper: wrap(adapter([found])) },
    );
    const input = screen.getByRole('combobox');
    await userEvent.click(input);
    await userEvent.keyboard('{ArrowDown}{Enter}');
    expect(second).toHaveBeenCalledOnce();
    expect(first).not.toHaveBeenCalled();
    expect(close).toHaveBeenCalledWith(false);
  });

  it('searches and navigates to a result, and aborts on close', async () => {
    const value = adapter([found]);
    const { rerender } = render(<SearchDialog open onOpenChange={vi.fn()} />, {
      wrapper: wrap(value),
    });
    expect(screen.getByRole('dialog', { name: 'Command palette' })).toBeTruthy();
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'Found' } });
    await screen.findByTestId('search-result-note');
    await userEvent.keyboard('{Enter}');
    expect(value.navigate).toHaveBeenCalledWith({ kind: 'document', id: 'doc' });
    rerender(<SearchDialog open={false} onOpenChange={vi.fn()} />);
    expect(screen.queryByRole('heading', { name: 'Command palette' })).toBeNull();
  });

  it('shows an empty response without removing search-all', async () => {
    const value = adapter([
      {
        id: 'server',
        search: async () => ({ query: 'missing', notes: { items: [], nextCursor: null } }),
      },
    ]);
    render(<SearchDialog open onOpenChange={vi.fn()} />, { wrapper: wrap(value) });
    const status = screen.getByRole('status');
    expect(status.getAttribute('aria-live')).toBe('polite');
    expect(status.getAttribute('aria-atomic')).toBe('true');
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'missing' } });
    expect(status.textContent).toBe('Searching…');
    expect(await screen.findByText('No notes or transcripts match “missing”.')).toBeTruthy();
    expect(screen.getByText('Search all results for “missing”')).toBeTruthy();
    expect(screen.getByRole('status')).toBe(status);
    expect(status.textContent).toBe('No notes or transcripts match.');
  });

  it('shows search errors and keeps search-all available', async () => {
    render(<SearchDialog open onOpenChange={vi.fn()} />, {
      wrapper: wrap(
        adapter([
          {
            id: 'server',
            search: async () => {
              throw new Error('unavailable');
            },
          },
        ]),
      ),
    });
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'missing' } });
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.getByText('Search all results for “missing”')).toBeTruthy();
  });

  it('keeps an overlong paste editable without sending a search', async () => {
    const search = vi.fn(async (query: string) => ({ query }));
    render(<SearchDialog open onOpenChange={vi.fn()} />, {
      wrapper: wrap(adapter([{ id: 'server', search }])),
    });
    const user = userEvent.setup();
    const input = screen.getByRole<HTMLInputElement>('combobox');
    await user.click(input);
    const pasted = 'word '.repeat(210);
    await user.paste(pasted);
    expect((await screen.findByRole('alert')).textContent).toContain(
      'Search queries can be up to 200 characters.',
    );
    expect(input.value).toBe(pasted);
    expect(search).not.toHaveBeenCalled();

    await user.clear(input);
    await user.type(input, 'word');
    await waitFor(() => expect(search).toHaveBeenCalledExactlyOnceWith('word', expect.anything()));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('shows a validation message rather than an outage for an API 400', async () => {
    const search = vi.fn().mockRejectedValue(new OatApiError(400, 'bad_request', 'Invalid query.'));
    render(<SearchDialog open onOpenChange={vi.fn()} />, {
      wrapper: wrap(adapter([{ id: 'server', search }])),
    });
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'word' } });
    expect((await screen.findByRole('alert')).textContent).toContain('Invalid query.');
    expect(screen.queryByRole('option', { name: 'Try again' })).toBeNull();
  });

  it('retries a failed search in place and keeps local commands working', async () => {
    const search = vi
      .fn()
      .mockRejectedValueOnce(new Error('unavailable'))
      .mockResolvedValue({ query: 'Found', notes: { items: [hit], nextCursor: null } });
    const openSettings = vi.fn();
    const onOpenChange = vi.fn();
    const value = adapter([{ id: 'server', search }]);
    render(
      <SearchDialog
        open
        onOpenChange={onOpenChange}
        commandGroups={[
          {
            heading: 'Go to',
            items: [
              { value: 'Settings', text: 'Settings Found', icon: null, onSelect: openSettings },
            ],
          },
        ]}
      />,
      { wrapper: wrap(value) },
    );
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'Found' } });
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.getByRole('option', { name: 'Settings Found' })).toBeTruthy();

    await userEvent.click(screen.getByRole('option', { name: 'Try again' }));
    expect(await screen.findByTestId('search-result-note')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByRole('option', { name: 'Try again' })).toBeNull();
    expect(search).toHaveBeenCalledTimes(2);
    expect(search.mock.calls.map(([q]) => q)).toEqual(['Found', 'Found']);
    expect(document.activeElement).toBe(screen.getByRole('combobox'));
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(value.navigate).not.toHaveBeenCalled();
  });

  it('selects Try again after a failure so Enter retries', async () => {
    const search = vi
      .fn()
      .mockRejectedValueOnce(new Error('unavailable'))
      .mockResolvedValue({ query: 'Found', notes: { items: [hit], nextCursor: null } });
    render(<SearchDialog open onOpenChange={vi.fn()} />, {
      wrapper: wrap(adapter([{ id: 'server', search }])),
    });
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'Found' } });
    const retry = await screen.findByRole('option', { name: 'Try again' });
    expect(retry.getAttribute('aria-selected')).toBe('true');
    await userEvent.keyboard('{Enter}');
    const result = await screen.findByTestId('search-result-note');
    expect(result.getAttribute('aria-selected')).toBe('true');
  });

  it.each(['click', 'keyboard'])(
    'exposes a single native option/link and navigates once on %s',
    async (mode) => {
      const Link: LinkComponent = (props) => <a {...props} data-host-link />;
      const value = { ...adapter([found]), hrefFor: () => '/d/doc', Link };
      render(<SearchDialog open onOpenChange={vi.fn()} />, {
        wrapper: wrap(value),
      });
      fireEvent.change(screen.getByRole('combobox'), { target: { value: 'Found' } });
      const result = await screen.findByTestId('search-result-note');
      expect(result.getAttribute('href')).toBe('/d/doc');
      expect(result.hasAttribute('data-host-link')).toBe(true);
      expect(result.getAttribute('role')).toBe('option');
      expect(result.querySelector('a')).toBeNull();
      if (mode === 'click') await userEvent.click(result);
      else await userEvent.keyboard('{Enter}');
      expect(value.navigate).toHaveBeenCalledExactlyOnceWith({ kind: 'document', id: 'doc' });
    },
  );

  it('does not select or open stale results while a new query is pending', async () => {
    const orchidHit = {
      ...hit,
      id: 'orchid-doc',
      title: 'Orchid Planning',
      titleHtml: '<mark>Orchid</mark> Planning',
    };
    let resolveNext!: (response: {
      query: string;
      notes: { items: (typeof hit)[]; nextCursor: null };
    }) => void;
    const source: SearchSource = {
      id: 'server',
      search: (q) =>
        q === 'Orchid'
          ? Promise.resolve({
              query: q,
              notes: { items: [orchidHit], nextCursor: null },
            })
          : new Promise((resolve) => {
              resolveNext = resolve;
            }),
    };
    const value = adapter([source]);
    render(<SearchDialog open onOpenChange={vi.fn()} />, { wrapper: wrap(value) });
    const input = screen.getByRole('combobox');
    fireEvent.change(input, { target: { value: 'Orchid' } });
    expect(await screen.findByTestId('search-result-note')).toBeTruthy();

    fireEvent.change(input, { target: { value: 'zzzxxyy' } });
    expect(screen.queryByTestId('search-result-note')).toBeNull();
    expect(screen.getByText('Searching…', { selector: '[aria-hidden="true"]' })).toBeTruthy();
    expect(
      screen
        .getByRole('option', { name: 'Search all results for “zzzxxyy”' })
        .getAttribute('aria-selected'),
    ).toBe('true');

    await userEvent.keyboard('{Enter}');
    expect(value.navigate).toHaveBeenCalledExactlyOnceWith({ kind: 'search', q: 'zzzxxyy' });

    await act(async () =>
      resolveNext?.({ query: 'zzzxxyy', notes: { items: [], nextCursor: null } }),
    );
  });

  it('keeps local commands selectable on Enter while a new search is pending', async () => {
    const openSettings = vi.fn();
    const source: SearchSource = {
      id: 'server',
      search: (q) =>
        q === 'Orchid'
          ? Promise.resolve({
              query: q,
              notes: { items: [hit], nextCursor: null },
            })
          : new Promise(() => {}),
    };
    const value = adapter([source]);
    render(
      <SearchDialog
        open
        onOpenChange={vi.fn()}
        commandGroups={[
          {
            heading: 'Go to',
            items: [{ value: 'Settings', text: 'Settings', icon: null, onSelect: openSettings }],
          },
        ]}
      />,
      { wrapper: wrap(value) },
    );
    const input = screen.getByRole('combobox');
    fireEvent.change(input, { target: { value: 'Orchid' } });
    await screen.findByTestId('search-result-note');

    fireEvent.change(input, { target: { value: 'Settings' } });
    expect(screen.queryByTestId('search-result-note')).toBeNull();
    await userEvent.keyboard('{Enter}');
    expect(openSettings).toHaveBeenCalledOnce();
    expect(value.navigate).not.toHaveBeenCalled();
  });

  it('ignores a late folder response when the palette query changes', async () => {
    const value = adapter([]);
    let finishOld!: (rows: Array<{ id: string; name: string }>) => void;
    const searchFolders = vi.spyOn(value.client.folders, 'search').mockImplementation(({ q }) =>
      q === 'Old'
        ? new Promise((resolve) => {
            finishOld = resolve;
          })
        : Promise.resolve([{ id: 'new', name: 'New archive' }]),
    );
    const items = Array.from({ length: 50 }, (_, index) => ({
      value: `page:${index}`,
      text: `Loaded page ${index}`,
      icon: null,
      onSelect: vi.fn(),
    }));
    render(
      <SearchDialog
        open
        onOpenChange={vi.fn()}
        commandGroups={[{ heading: 'Pages', kind: 'documents', items }]}
        loadedFolderIds={['loaded-folder']}
      />,
      { wrapper: wrap(value) },
    );
    const input = screen.getByRole('combobox');
    expect(screen.getAllByRole('option')).toHaveLength(48);
    expect(searchFolders).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: 'Old' } });
    await waitFor(() => expect(finishOld).toBeDefined());
    expect(searchFolders.mock.calls[0]?.[0]).toMatchObject({ excludeIds: ['loaded-folder'] });
    const oldSignal = searchFolders.mock.calls[0]?.[1]?.signal;
    fireEvent.change(input, { target: { value: 'New' } });
    expect(oldSignal?.aborted).toBe(true);
    await screen.findByRole('option', { name: 'New archive', selected: true });
    await act(async () => finishOld([{ id: 'old', name: 'Old New archive' }]));
    expect(screen.queryByRole('option', { name: 'Old New archive' })).toBeNull();
    await userEvent.keyboard('{Enter}');
    expect(value.navigate).toHaveBeenCalledExactlyOnceWith({ kind: 'document', id: 'new' });
  });
});

describe('SearchView', () => {
  it('keeps an overlong paste editable without sending it to the Search page route', async () => {
    const onQueryChange = vi.fn();
    const search = vi.fn(async (query: string) => ({ query }));
    render(
      <SearchView query="word" type="notes" onQueryChange={onQueryChange} onTypeChange={vi.fn()} />,
      { wrapper: wrap(adapter([{ id: 'server', search }])) },
    );
    const user = userEvent.setup();
    const input = screen.getByRole<HTMLInputElement>('searchbox');
    await user.click(input);
    await user.keyboard('{Control>}a{/Control}');
    const pasted = 'word '.repeat(210);
    await user.paste(pasted);
    expect(onQueryChange).not.toHaveBeenCalled();
    expect(input.value).toBe(pasted);
    expect((await screen.findByRole('alert')).textContent).toContain(
      'Search queries can be up to 200 characters.',
    );

    await user.keyboard('{Control>}a{/Control}');
    await user.paste('shorter');
    expect(onQueryChange).toHaveBeenCalledExactlyOnceWith('shorter');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('explains an overlong query from the URL without searching or offering retry', async () => {
    const search = vi.fn();
    render(
      <SearchView
        query={'w'.repeat(201)}
        type="notes"
        onQueryChange={vi.fn()}
        onTypeChange={vi.fn()}
      />,
      { wrapper: wrap(adapter([{ id: 'server', search }])) },
    );
    expect((await screen.findByRole('alert')).textContent).toContain(
      'Search queries can be up to 200 characters.',
    );
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
    expect(search).not.toHaveBeenCalled();
  });

  it('renders controlled query/filter changes and real hrefs on the web', async () => {
    const value = { ...adapter([found]), hrefFor: () => '/d/doc' };
    const onTypeChange = vi.fn();
    const onQueryChange = vi.fn();
    render(
      <SearchView
        query="Found"
        type="notes"
        onQueryChange={onQueryChange}
        onTypeChange={onTypeChange}
      />,
      { wrapper: wrap(value) },
    );
    expect((await screen.findByTestId('search-page-note')).getAttribute('href')).toBe('/d/doc');
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'changed' } });
    expect(onQueryChange).toHaveBeenCalledWith('changed');
    await userEvent.click(screen.getByRole('tab', { name: /Transcripts/ }));
    expect(onTypeChange).toHaveBeenCalledWith('transcripts');
  });

  it('shows a quiet offline state and navigates natively without an href', async () => {
    const value = adapter([
      {
        id: 'server',
        search: async () => {
          throw new OatApiError(0, 'unavailable', 'offline');
        },
      },
      found,
    ]);
    render(
      <SearchView query="Found" type="notes" onQueryChange={vi.fn()} onTypeChange={vi.fn()} />,
      { wrapper: wrap(value) },
    );
    expect(await screen.findByText('Offline — showing notes on this device')).toBeTruthy();
    const link = screen.getByTestId('search-page-note');
    expect(link.hasAttribute('href')).toBe(false);
    link.focus();
    await userEvent.keyboard('{Enter}');
    expect(value.navigate).toHaveBeenCalledWith({ kind: 'document', id: 'doc' });
  });

  it('renders an empty prompt without searching', () => {
    const search = vi.fn();
    render(<SearchView query="" type="notes" onQueryChange={vi.fn()} onTypeChange={vi.fn()} />, {
      wrapper: wrap(adapter([{ id: 'local', search }])),
    });
    expect(screen.getByText('Search your workspace')).toBeTruthy();
    expect(search).not.toHaveBeenCalled();
  });

  it('offers retry for search errors', async () => {
    const search = vi
      .fn()
      .mockRejectedValueOnce(new Error('broken'))
      .mockResolvedValue({ query: 'Found', notes: { items: [hit], nextCursor: null } });
    render(
      <SearchView query="Found" type="notes" onQueryChange={vi.fn()} onTypeChange={vi.fn()} />,
      { wrapper: wrap(adapter([{ id: 'server', search }])) },
    );
    await userEvent.click(await screen.findByRole('button', { name: 'Try again' }));
    expect(await screen.findByTestId('search-page-note')).toBeTruthy();
  });

  it('loads the next page with the typed source cursor', async () => {
    const search = vi.fn(async (_q, options) => ({
      query: 'Found',
      notes: {
        items: [{ ...hit, id: options.cursor ? 'next' : 'doc' }],
        nextCursor: options.cursor ? null : 'o20',
      },
    }));
    function View() {
      const [q, setQ] = useState('Found');
      return <SearchView query={q} onQueryChange={setQ} type="notes" onTypeChange={vi.fn()} />;
    }
    render(<View />, { wrapper: wrap(adapter([{ id: 'server', search }])) });
    await userEvent.click(await screen.findByRole('button', { name: 'Load more' }));
    await waitFor(() => expect(screen.getAllByTestId('search-page-note')).toHaveLength(2));
    const status = screen.getByRole('status');
    expect(status.textContent).toBe('1 more note loaded. 2 notes shown.');
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'New query' } });
    expect(screen.getByRole('status')).toBe(status);
    expect(status.textContent).toBe('Searching…');
    expect(search).toHaveBeenLastCalledWith(
      'Found',
      expect.objectContaining({ cursor: 'o20', type: 'notes' }),
    );
  });

  it('dedupes repeated pages and replaces a cached note with its later server result and count', async () => {
    let releasePage!: () => void;
    const pagePending = new Promise<void>((resolve) => {
      releasePage = resolve;
    });
    const search = vi.fn(async (_q, options) => {
      if (options.cursor === 'o20') await pagePending;
      return {
        query: 'Found',
        notes: {
          items: [
            options.cursor
              ? { ...hit, title: 'Server cached', titleHtml: 'Server cached' }
              : { ...hit, id: 'first', titleHtml: 'First server' },
          ],
          nextCursor: options.cursor === 'o40' ? null : options.cursor ? 'o40' : 'o20',
        },
      };
    });
    const local: SearchSource = {
      id: 'local',
      search: async () => ({
        query: 'Found',
        notes: {
          items: [
            { ...hit, titleHtml: 'Cached local' },
            { ...hit, id: 'first', titleHtml: 'Stale local' },
          ],
          nextCursor: null,
        },
      }),
    };
    render(
      <SearchView query="Found" type="notes" onQueryChange={vi.fn()} onTypeChange={vi.fn()} />,
      {
        wrapper: wrap(adapter([local, { id: 'server', search }])),
      },
    );
    await screen.findByText('Cached local');
    const status = screen.getByRole('status');
    expect(status.textContent).toBe('2 notes shown.');
    await userEvent.click(screen.getByRole('button', { name: 'Load more' }));
    expect(status.textContent).toBe('Loading more notes…');
    releasePage();
    await screen.findByText('Server cached');
    expect(screen.getByRole('status')).toBe(status);
    expect(status.textContent).toBe('2 notes shown.');
    expect(screen.queryByText('Cached local')).toBeNull();
    expect(screen.queryByText('Stale local')).toBeNull();
    expect(screen.getAllByTestId('search-page-note')).toHaveLength(2);
    await userEvent.click(screen.getByRole('button', { name: 'Load more' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Load more' })).toBeNull());
    expect(screen.getAllByTestId('search-page-note')).toHaveLength(2);
    expect(screen.getByRole('tab', { name: /^Notes\s*2$/ })).toBeTruthy();
  });

  it('retains rows and a retryable cursor when loading another page fails', async () => {
    const search = vi.fn(async (_q, options) => {
      if (options.cursor) throw new OatApiError(500, 'unavailable', 'server failed');
      return { query: 'Found', notes: { items: [hit], nextCursor: 'o20' } };
    });
    const value = adapter([{ id: 'server', search }]);
    render(
      <SearchView query="Found" type="notes" onQueryChange={vi.fn()} onTypeChange={vi.fn()} />,
      { wrapper: wrap(value) },
    );
    await userEvent.click(await screen.findByRole('button', { name: 'Load more' }));
    await waitFor(() =>
      expect(value.notify.error).toHaveBeenCalledWith('Couldn’t load more results.'),
    );
    expect(screen.getByRole('status').textContent).toBe('1 note shown.');
    expect(screen.getAllByTestId('search-page-note')).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Load more' }).hasAttribute('disabled')).toBe(false);
  });
});
