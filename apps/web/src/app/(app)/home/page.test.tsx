import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import HomePage from './page';

const shell = vi.hoisted(() => ({
  getShellData: vi.fn(),
}));
const sidebar = vi.hoisted(() => ({ open: true, isMobile: false }));
const treeActions = vi.hoisted(() => ({ canCreate: true }));

const calendar = vi.hoisted(() => ({ getGoogleCalendarConnection: vi.fn() }));

vi.mock('@/server/shell', () => shell);
vi.mock('@/server/calendar', () => calendar);
vi.mock('@/components/app-shell/new-note-button', () => ({
  NewNoteButton: () => <button>New note</button>,
}));
vi.mock('@oat/ui/components/sidebar', () => ({ useSidebar: () => sidebar }));
vi.mock('@oat/workspace-ui/tree-actions', () => ({ useTreeActions: () => treeActions }));
vi.mock('@/components/calendar/upcoming-meetings', () => ({
  UpcomingMeetings: () => <div>Upcoming meetings</div>,
  UpcomingMeetingsSkeleton: () => <div>Loading meetings</div>,
}));

describe('Home', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    shell.getShellData.mockResolvedValue({ user: { id: 'u1' }, documents: [] });
    calendar.getGoogleCalendarConnection.mockResolvedValue({ accountId: 'g1' });
    Object.assign(sidebar, { open: true, isMobile: false });
    treeActions.canCreate = true;
  });

  it('shows a shared empty state without duplicating the shell note action', async () => {
    const html = renderToStaticMarkup(await HomePage());
    expect(html).toContain('No notes yet');
    expect(html).toContain('data-slot="empty"');
    expect(html).toContain('Create a note or start a meeting to capture what matters.');
    expect(html).not.toContain('New note');
    expect(html).not.toContain('Pages you edit show up here.');
    expect(html).toContain('Upcoming meetings');
  });

  it('offers New note on an empty Home while the sidebar and its New note are out of sight', async () => {
    sidebar.isMobile = true;
    expect(renderToStaticMarkup(await HomePage())).toContain('New note');
    Object.assign(sidebar, { isMobile: false, open: false });
    expect(renderToStaticMarkup(await HomePage())).toContain('New note');
  });

  it('offers no New note to viewers, who cannot create one', async () => {
    sidebar.isMobile = true;
    treeActions.canCreate = false;
    const html = renderToStaticMarkup(await HomePage());
    expect(html).toContain('No notes yet');
    expect(html).not.toContain('New note');
    expect(html).not.toContain('data-slot="empty-content"');
  });

  it('offers to connect a calendar on a first run without one, after New note', async () => {
    calendar.getGoogleCalendarConnection.mockResolvedValue(undefined);
    expect(renderToStaticMarkup(await HomePage())).toContain('Connect calendar');
    expect(calendar.getGoogleCalendarConnection).toHaveBeenCalledWith('u1');
    sidebar.isMobile = true;
    const html = renderToStaticMarkup(await HomePage());
    expect(html.indexOf('New note')).toBeLessThan(html.indexOf('Connect calendar'));
    expect(html).toContain('href="/settings/integrations"');
  });

  it('offers no calendar once a calendar is connected', async () => {
    const html = renderToStaticMarkup(await HomePage());
    expect(html).not.toContain('Connect calendar');
  });

  it('links recent notes and pages without redundant sharing metadata', async () => {
    const document = {
      id: 'note-1',
      title: 'Design sync',
      kind: 'meeting',
      updatedAt: '2026-01-01T12:00:00Z',
    };
    shell.getShellData.mockResolvedValue({
      documents: [document, { ...document, id: 'page-1', title: 'Ideas', kind: 'page' }],
    });
    const html = renderToStaticMarkup(await HomePage());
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
    shell.getShellData.mockRejectedValue(new Error('Unavailable'));
    await expect(HomePage()).rejects.toThrow('Unavailable');
  });
});
