import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import HomePage from './page';

const shell = vi.hoisted(() => ({
  loadHomeNotes: vi.fn(),
}));

vi.mock('@/server/shell', () => shell);
vi.mock('@/components/app-shell/new-note-button', () => ({
  NewNoteButton: () => <button>New note</button>,
}));
vi.mock('@/components/calendar/upcoming-meetings', () => ({
  UpcomingMeetings: () => <div>Upcoming meetings</div>,
  UpcomingMeetingsSkeleton: () => <div>Loading meetings</div>,
}));

describe('Home', () => {
  const firstPage = { searchParams: Promise.resolve({}) };
  beforeEach(() => {
    vi.resetAllMocks();
    shell.loadHomeNotes.mockResolvedValue({ documents: [], hasMore: false });
  });

  it('shows a shared empty state without duplicating the shell note action', async () => {
    const html = renderToStaticMarkup(await HomePage(firstPage));
    expect(html).toContain('No notes yet');
    expect(html).toContain('data-slot="empty"');
    expect(html).toContain('Create a note or start a meeting to capture what matters.');
    expect(html).not.toContain('New note');
    expect(html).not.toContain('Pages you edit show up here.');
    expect(html).toContain('Upcoming meetings');
  });

  it('links recent notes and pages without redundant sharing metadata', async () => {
    const document = {
      id: 'note-1',
      title: 'Design sync',
      kind: 'meeting',
      updatedAt: '2026-01-01T12:00:00Z',
    };
    shell.loadHomeNotes.mockResolvedValue({
      documents: [document, { ...document, id: 'page-1', title: 'Ideas', kind: 'page' }],
    });
    const html = renderToStaticMarkup(await HomePage(firstPage));
    expect(html).toContain('href="/d/note-1"');
    expect(html).toContain('href="/d/page-1"');
    expect(html).toContain('Design sync');
    expect(html).toContain('Ideas');
    expect(html).not.toContain('No meeting notes yet');
    expect(html).not.toContain('Shared ·');
    expect(html).not.toContain('Private ·');
    expect(html).toContain('data-testid="home-notes"');
  });

  it('lets loader failures reach the route error boundary', async () => {
    shell.loadHomeNotes.mockRejectedValue(new Error('Unavailable'));
    await expect(HomePage(firstPage)).rejects.toThrow('Unavailable');
  });

  it('links to adjacent bounded pages', async () => {
    shell.loadHomeNotes.mockResolvedValue({ documents: [], hasMore: true });
    const html = renderToStaticMarkup(
      await HomePage({ searchParams: Promise.resolve({ page: '2' }) }),
    );
    expect(shell.loadHomeNotes).toHaveBeenCalledWith(2);
    expect(html).toContain('href="/home"');
    expect(html).toContain('href="/home?page=3"');
    expect(html).toMatch(/<a [^>]*href="\/home\?page=3"[^>]*>Load more<\/a>/);
  });
});
