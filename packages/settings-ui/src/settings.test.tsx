// @vitest-environment jsdom
import { createOatClient, type OatRequest } from '@oat/client';
import type {
  NotionConnectionInfo,
  NotionTargetOption,
  NotionTargetsPage,
  SetNotionTargetInput,
} from '@oat/services/dto/api-types';
import { PROFILE_LIMITS, type ProfileDto } from '@oat/services/dto/profile';
import type { InvitePage, InviteView, WorkspaceSettings } from '@oat/services/dto/workspaces';
import { TooltipProvider } from '@oat/ui/components/tooltip';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useEffect, useState } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import {
  SettingsPanel,
  SettingsShell,
  type SettingsSectionId,
  type SettingsServices,
} from './index';
import { SettingsResourceCache } from './resource';

const profile: ProfileDto = {
  name: 'Ada',
  email: 'ada@example.test',
  role: 'Engineer',
  team: 'Design',
  about: '',
  vocabulary: [],
  updatedAt: null,
};
const workspace: WorkspaceSettings = {
  workspace: { id: 'team', name: 'Design', icon: null, slug: 'design' },
  role: 'owner',
  canManage: true,
  canLeave: true,
  canDelete: true,
  lastWorkspace: false,
  restoreDays: 30,
  joining: {
    policy: 'invite_only',
    domains: ['example.test'],
    ownDomain: { domain: 'example.test', listed: true },
  },
  members: [
    {
      userId: 'you',
      name: 'Ada',
      email: profile.email,
      image: null,
      role: 'owner',
      isYou: true,
      assignableRoles: [],
      canRemove: false,
    },
  ],
  inviteRoles: ['owner', 'admin', 'member', 'viewer'],
  approveRoles: [],
  joinRequests: [],
};

function show(
  active: SettingsSectionId,
  options: {
    canManage?: boolean;
    canLeave?: boolean;
    recordingActive?: boolean;
    profileLoadError?: string;
    inviteError?: string;
    invites?: InviteView[];
    invitesPageSize?: number;
    invitesLoadError?: string;
    disconnect?: {
      provider: 'notion' | 'calendar';
      failure: 'delete' | 'refresh';
    };
    notion?: {
      connection: NotionConnectionInfo;
      targets: NotionTargetOption[];
      search: (query: string, cursor?: string) => Promise<NotionTargetsPage>;
      autoSend?: boolean;
    };
  } = {},
) {
  let settings = {
    ...workspace,
    canManage: options.canManage ?? workspace.canManage,
    canLeave: options.canLeave ?? workspace.canLeave,
    inviteRoles: (options.canManage ?? workspace.canManage) ? workspace.inviteRoles : [],
  };
  let invites = [...(options.invites ?? [])];
  const invitesPageSize = options.invitesPageSize ?? 25;
  let invitesLoadError = options.invitesLoadError;
  let profileLoadError = options.profileLoadError;
  let inviteError = options.inviteError;
  let notion = options.notion?.connection ?? null;
  let disconnected = false;
  const transport = vi.fn(async ({ path, method, body, query }: OatRequest) => {
    const disconnect = options.disconnect;
    if (
      disconnect &&
      path ===
        (disconnect.provider === 'notion' ? '/api/integrations/notion' : '/api/calendar/google')
    ) {
      if (method === 'DELETE' && disconnect.failure !== 'delete') {
        disconnected = true;
        return disconnect.provider === 'notion'
          ? { status: 204, json: async () => undefined }
          : { status: 200, json: async () => ({ ok: true }) };
      }
      if (method === 'DELETE' || (method === 'GET' && disconnected)) {
        return {
          status: 503,
          json: async () => ({
            error: {
              code: 'unavailable',
              message: method === 'DELETE' ? 'Disconnect unavailable' : 'Refresh unavailable',
            },
          }),
        };
      }
    }
    let result: unknown;
    switch (path) {
      case '/api/profile':
        if (method === 'GET' && profileLoadError) {
          const message = profileLoadError;
          profileLoadError = undefined;
          return {
            status: 503,
            json: async () => ({ error: { code: 'unavailable', message } }),
          };
        }
        result = method === 'PUT' ? { ...profile, ...(body as object) } : profile;
        break;
      case '/api/settings/environment':
        result = { ai: 'mock', stt: 'mock', calendar: 'mock', notion: 'mock', oauth: 'mock' };
        break;
      case '/api/settings/pipeline':
        result = {
          autoEnhance: method === 'PUT',
          autoSendToNotion: options.notion?.autoSend ?? null,
        };
        break;
      case '/api/calendar/google':
        result =
          options.disconnect?.provider === 'calendar'
            ? { connected: true, email: profile.email, connectedAt: null, hasCalendarScope: true }
            : { connected: false, email: null, connectedAt: null, hasCalendarScope: false };
        break;
      case '/api/integrations/notion':
        result = notion;
        break;
      case '/api/integrations/notion/targets':
        result = await options.notion?.search(
          String(query?.q ?? ''),
          typeof query?.cursor === 'string' ? query.cursor : undefined,
        );
        break;
      case '/api/integrations/notion/target': {
        const { id } = body as SetNotionTargetInput;
        const target = options.notion?.targets.find((option) => option.id === id);
        if (!notion || !target) throw new Error('Unexpected Notion target: ' + id);
        notion = { ...notion, target };
        result = notion;
        break;
      }
      case '/api/workspaces/team':
        if (method === 'PATCH') {
          settings = { ...settings, workspace: { ...settings.workspace, ...(body as object) } };
          result = { ok: true };
        } else result = settings;
        break;
      case '/api/workspaces/team/invites': {
        if (method === 'GET') {
          if (invitesLoadError) {
            const message = invitesLoadError;
            invitesLoadError = undefined;
            return {
              status: 503,
              json: async () => ({ error: { code: 'unavailable', message } }),
            };
          }
          const search = typeof query?.q === 'string' ? query.q.trim().toLowerCase() : '';
          const filtered = search
            ? invites.filter((item) => item.email.toLowerCase().includes(search))
            : invites;
          const offset = typeof query?.cursor === 'string' ? Number(query.cursor) : 0;
          const limit =
            typeof query?.limit === 'number'
              ? query.limit
              : typeof query?.limit === 'string'
                ? Number(query.limit)
                : invitesPageSize;
          const slice = filtered.slice(offset, offset + limit);
          const page: InvitePage = {
            invites: slice,
            total: filtered.length,
            nextCursor:
              offset + slice.length < filtered.length ? String(offset + slice.length) : null,
          };
          result = page;
          break;
        }
        if (method === 'POST' && inviteError) {
          const message = inviteError;
          inviteError = undefined;
          return {
            status: 400,
            json: async () => ({ error: { code: 'invalid_request', message } }),
          };
        }
        if (method === 'POST') {
          const payload = body as { email: string; role: InviteView['role'] };
          invites = [
            {
              id: `inv-${invites.length + 1}`,
              email: payload.email.trim(),
              role: payload.role,
              state: 'pending',
              expiresAt: new Date(Date.now() + 7 * 86_400_000).toISOString(),
              invitedBy: 'Ada',
              canResend: true,
            },
            ...invites,
          ];
        }
        result = { ok: true };
        break;
      }
      default: {
        const revokeMatch = /^\/api\/workspaces\/team\/invites\/([^/]+)$/.exec(path);
        if (revokeMatch && method === 'DELETE') {
          invites = invites.filter((item) => item.id !== revokeMatch[1]);
          result = { ok: true };
          break;
        }
        const resendMatch = /^\/api\/workspaces\/team\/invites\/([^/]+)\/resend$/.exec(path);
        if (resendMatch && method === 'POST') {
          invites = invites.map((item) =>
            item.id === resendMatch[1]
              ? {
                  ...item,
                  state: 'pending',
                  expiresAt: new Date(Date.now() + 7 * 86_400_000).toISOString(),
                }
              : item,
          );
          result = { ok: true };
          break;
        }
        throw new Error('Unexpected request: ' + path);
      }
    }
    return { status: 200, json: async () => result };
  });
  const connect = vi.fn(async () => {});
  const exportNotes = vi.fn<SettingsServices['exportNotes']>(async () => ({
    count: 2,
    truncated: false,
  }));
  render(
    <TooltipProvider>
      <SettingsResourceCache>
        <SettingsPanel
          active={active}
          workspaceName="Design"
          theme="light"
          setTheme={vi.fn()}
          services={{
            client: createOatClient(transport),
            workspaceId: 'team',
            connect,
            exportNotes,
            onWorkspaceExited: vi.fn(),
            recordingActive: options.recordingActive,
          }}
        />
      </SettingsResourceCache>
    </TooltipProvider>,
  );
  return { transport, connect, exportNotes };
}

beforeEach(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }));
  Element.prototype.scrollIntoView = () => {};
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('loads Profile only once when it is the active settings panel', async () => {
  const { transport } = show('profile');
  expect(await screen.findByLabelText('Name')).toHaveProperty('value', profile.name);

  expect(
    transport.mock.calls.filter(
      ([{ method, path }]) => method === 'GET' && path === '/api/profile',
    ),
  ).toHaveLength(1);
});

it('saves profile fields through the typed client', async () => {
  const { transport } = show('profile');
  const name = await screen.findByLabelText('Name');
  await userEvent.clear(name);
  await userEvent.type(name, 'Ada Lovelace');
  await userEvent.click(screen.getByTestId('profile-save'));
  await waitFor(() =>
    expect(transport).toHaveBeenCalledWith(
      expect.objectContaining({
        method: 'PUT',
        path: '/api/profile',
        body: expect.objectContaining({ name: 'Ada Lovelace' }),
      }),
    ),
  );
});

const vocabularyAtLimit = Array.from({ length: PROFILE_LIMITS.vocabularyTerms }, (_, i) =>
  i === 0 ? 'x'.repeat(PROFILE_LIMITS.vocabularyTermLength) : `Term ${i}`,
);

it.each([
  {
    violation: 'too many terms',
    terms: [...vocabularyAtLimit, 'Extra term'],
    message: 'Keep the list to 100 terms or fewer.',
  },
  {
    violation: 'a term that is too long',
    terms: ['x'.repeat(PROFILE_LIMITS.vocabularyTermLength + 1), ...vocabularyAtLimit.slice(1)],
    message: 'Keep each term to 60 characters or fewer.',
  },
  {
    violation: 'both limits exceeded',
    terms: ['x'.repeat(PROFILE_LIMITS.vocabularyTermLength + 1), ...vocabularyAtLimit],
    message: 'Keep the list to 100 terms or fewer.',
  },
])('blocks invalid vocabulary until it is corrected ($violation)', async ({ terms, message }) => {
  const { transport } = show('profile');
  const vocabulary = await screen.findByLabelText('Names and terms');
  const save = screen.getByTestId('profile-save');
  const draft = terms.join('\n');

  fireEvent.change(vocabulary, { target: { value: draft } });

  expect(vocabulary).toHaveProperty('value', draft);
  expect(vocabulary.getAttribute('aria-invalid')).toBe('true');
  const alert = screen.getByRole('alert');
  expect(alert.textContent).toBe(message);
  expect(vocabulary.getAttribute('aria-describedby')?.split(' ')).toContain(alert.id);
  expect(save).toHaveProperty('disabled', true);

  fireEvent.submit(screen.getByTestId('profile-form'));
  expect(transport).not.toHaveBeenCalledWith(expect.objectContaining({ method: 'PUT' }));

  fireEvent.change(vocabulary, { target: { value: vocabularyAtLimit.join('\n') } });

  expect(vocabulary.hasAttribute('aria-invalid')).toBe(false);
  expect(screen.queryByRole('alert')).toBeNull();
  expect(save).toHaveProperty('disabled', false);
  await userEvent.click(save);
  await waitFor(() =>
    expect(transport).toHaveBeenCalledWith(
      expect.objectContaining({
        method: 'PUT',
        path: '/api/profile',
        body: expect.objectContaining({ vocabulary: vocabularyAtLimit }),
      }),
    ),
  );
});

it('hides server error details when the profile fails to load and lets the user try again', async () => {
  const profileLoadError = 'Upstream connection reset by peer';
  show('profile', { profileLoadError });

  const alert = await screen.findByRole('alert');
  expect(alert.textContent).toContain('Couldn’t load these settings.');
  expect(alert.textContent).not.toContain(profileLoadError);

  await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
  expect(await screen.findByLabelText('Name')).toHaveProperty('value', profile.name);
  expect(screen.queryByRole('alert')).toBeNull();
});

it('shows the shared theme and server environment', async () => {
  show('preferences');
  expect(screen.getByRole('button', { name: 'Theme: Light' })).toBeTruthy();
  expect((await screen.findByTestId('integration-ai')).textContent).toBe('Local mock');
});

it('saves the workspace pipeline switch and delegates consent to the platform', async () => {
  const { transport, connect } = show('integrations');
  await userEvent.click(await screen.findByRole('switch', { name: 'Auto-enhance after meetings' }));
  await waitFor(() =>
    expect(transport).toHaveBeenCalledWith(
      expect.objectContaining({
        method: 'PUT',
        path: '/api/settings/pipeline',
        body: { workspaceId: 'team', autoEnhance: true },
      }),
    ),
  );
  await userEvent.click(await screen.findByRole('button', { name: 'Connect Notion' }));
  expect(connect).toHaveBeenCalledWith('notion', 'team');
});

for (const [provider, badge, connect] of [
  ['notion', 'notion-status', 'Connect Notion'],
  ['calendar', 'google-calendar-status', 'Connect Google Calendar'],
] as const) {
  function showConnected(failure: 'delete' | 'refresh') {
    return show('integrations', {
      disconnect: { provider, failure },
      notion:
        provider === 'notion'
          ? {
              connection: {
                workspaceId: 'team',
                notionWorkspaceName: 'Mock Notion',
                notionWorkspaceIcon: null,
                connectedAt: '2026-01-01T00:00:00Z',
                needsReconnect: false,
                target: null,
              },
              targets: [],
              search: async () => ({ options: [], nextCursor: null }),
              autoSend: true,
            }
          : undefined,
    });
  }

  it(`shows ${provider} disconnected when only the status refresh fails`, async () => {
    const { transport } = showConnected('refresh');
    const path = provider === 'notion' ? '/api/integrations/notion' : '/api/calendar/google';
    expect((await screen.findByTestId(badge)).textContent).toBe('Connected');
    transport.mockClear();

    await act(async () => {
      await userEvent.click(screen.getByRole('button', { name: 'Disconnect' }));
    });

    expect(
      transport.mock.calls
        .filter(([request]) => request.path === path)
        .map(([{ method }]) => method),
    ).toEqual(['DELETE', 'GET']);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByTestId(badge).textContent).toBe('Not connected');
    expect(screen.getByRole('button', { name: connect })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Disconnect' })).toBeNull();
    expect(screen.queryByTestId('notion-target')).toBeNull();
  });

  it(`keeps ${provider} connected when disconnect itself fails`, async () => {
    showConnected('delete');
    expect((await screen.findByTestId(badge)).textContent).toBe('Connected');

    await userEvent.click(screen.getByRole('button', { name: 'Disconnect' }));

    expect((await screen.findByRole('alert')).textContent).toContain('Disconnect unavailable');
    expect(screen.getByTestId(badge).textContent).toBe('Connected');
    expect(screen.getByRole('button', { name: 'Disconnect' })).toBeTruthy();
  });
}

it.each(['pointer', 'keyboard'])(
  'does not save a previous Notion search result through the %s',
  async (input) => {
    const makeOption = (id: string, title: string): NotionTargetOption => ({
      id,
      title,
      type: 'page',
      icon: null,
      url: null,
    });
    const saved = makeOption('team-home', 'Team Home');
    const scratchpad = makeOption('scratchpad', 'Scratchpad');
    const meetings = makeOption('meetings', 'Meetings');
    let resolveSearch!: (options: NotionTargetOption[]) => void;
    const response = new Promise<NotionTargetOption[]>((resolve) => {
      resolveSearch = resolve;
    });
    const search = vi.fn(async (query: string) => ({
      options: query === 'meet' ? await response : [scratchpad, saved],
      nextCursor: null,
    }));
    const { transport } = show('integrations', {
      notion: {
        connection: {
          workspaceId: 'team',
          notionWorkspaceName: 'Mock Notion',
          notionWorkspaceIcon: null,
          connectedAt: '2026-01-01T00:00:00Z',
          needsReconnect: false,
          target: saved,
        },
        targets: [scratchpad, saved, meetings],
        search,
      },
    });
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Change' }));
    await screen.findByRole('option', { name: /Scratchpad/ });
    await user.type(screen.getByPlaceholderText('Search Notion…'), 'meet');
    await waitFor(() => expect(search).toHaveBeenCalledWith('meet', undefined));

    const stale = screen.queryByRole('option', { name: /Scratchpad/ });
    if (input === 'keyboard') await user.keyboard('{Enter}');
    else if (stale) await user.click(stale);

    const write = { method: 'PUT', path: '/api/integrations/notion/target' };
    expect(transport).not.toHaveBeenCalledWith(expect.objectContaining(write));
    expect(stale).toBeNull();
    expect(screen.getByText('Searching…')).toBeTruthy();
    expect(screen.getByTestId('notion-target').textContent).toContain('Team Home');

    resolveSearch([meetings]);
    const match = await screen.findByRole('option', { name: /Meetings/ });
    if (input === 'keyboard') await user.keyboard('{ArrowDown}{Enter}');
    else await user.click(match);

    await waitFor(() =>
      expect(screen.getByTestId('notion-target').textContent).toContain('Meetings'),
    );
    expect(transport).toHaveBeenCalledWith(
      expect.objectContaining({
        ...write,
        body: { workspaceId: 'team', type: 'page', id: 'meetings' },
      }),
    );
  },
);

it('loads more Notion destinations even when the first page was filtered out', async () => {
  const page = (id: string, title: string): NotionTargetOption => ({
    id,
    title,
    type: 'page',
    icon: null,
    url: null,
  });
  const earlier = page('earlier', 'Earlier page');
  const later = page('later', 'Later page');
  const search = vi.fn(async (_query: string, cursor?: string): Promise<NotionTargetsPage> => {
    if (cursor === 'page-2') return { options: [earlier], nextCursor: 'page-3' };
    if (cursor === 'page-3') return { options: [earlier, later], nextCursor: null };
    return { options: [], nextCursor: 'page-2' };
  });
  show('integrations', {
    notion: {
      connection: {
        workspaceId: 'team',
        notionWorkspaceName: 'Mock Notion',
        notionWorkspaceIcon: null,
        connectedAt: '2026-01-01T00:00:00Z',
        needsReconnect: false,
        target: null,
      },
      targets: [earlier, later],
      search,
    },
  });
  const user = userEvent.setup();
  await user.click(await screen.findByRole('button', { name: 'Choose page or database' }));
  const more = await screen.findByRole('button', { name: 'Load more' });
  expect(screen.queryByText(/Nothing found/)).toBeNull();
  await user.click(more);
  await screen.findByRole('option', { name: /Earlier page/ });
  expect(search).toHaveBeenCalledWith('', 'page-2');
  await user.click(more);
  const last = await screen.findByRole('option', { name: /Later page/ });
  expect(screen.getAllByRole('option', { name: /Earlier page/ })).toHaveLength(1);
  expect(screen.queryByRole('button', { name: 'Load more' })).toBeNull();
  await user.click(last);
  await waitFor(() =>
    expect(screen.getByTestId('notion-target').textContent).toContain('Later page'),
  );
});

it('does not append a Notion continuation after the query changes', async () => {
  const old: NotionTargetOption = {
    id: 'old',
    title: 'Old continuation',
    type: 'page',
    icon: null,
    url: null,
  };
  const match = { ...old, id: 'match', title: 'New match' };
  let finish!: (page: NotionTargetsPage) => void;
  const continuation = new Promise<NotionTargetsPage>((resolve) => {
    finish = resolve;
  });
  show('integrations', {
    notion: {
      connection: {
        workspaceId: 'team',
        notionWorkspaceName: 'Mock Notion',
        notionWorkspaceIcon: null,
        connectedAt: '2026-01-01T00:00:00Z',
        needsReconnect: false,
        target: null,
      },
      targets: [match],
      search: async (query, cursor) => {
        if (cursor) return continuation;
        if (query) return { options: [match], nextCursor: null };
        return { options: [], nextCursor: 'old-cursor' };
      },
    },
  });
  const user = userEvent.setup();
  await user.click(await screen.findByRole('button', { name: 'Choose page or database' }));
  await user.click(await screen.findByRole('button', { name: 'Load more' }));
  await user.type(screen.getByPlaceholderText('Search Notion…'), 'new');
  await screen.findByRole('option', { name: /New match/ });
  await act(async () => finish({ options: [old], nextCursor: 'another-old-cursor' }));
  expect(screen.queryByRole('option', { name: /Old continuation/ })).toBeNull();
  expect(screen.getByRole('option', { name: /New match/ })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Load more' })).toBeNull();
});

it.each([false, true])(
  'disables Notion auto-send without a target (saved: %s)',
  async (autoSend) => {
    const { transport } = show('integrations', {
      notion: {
        connection: {
          workspaceId: 'team',
          notionWorkspaceName: 'Notion workspace',
          notionWorkspaceIcon: null,
          connectedAt: '2026-01-01T00:00:00.000Z',
          needsReconnect: false,
          target: null,
        },
        targets: [],
        search: async () => ({ options: [], nextCursor: null }),
        autoSend,
      },
    });
    const toggle = await screen.findByRole('switch', { name: 'Auto-send meeting notes to Notion' });

    expect(toggle.getAttribute('aria-disabled')).toBe('true');
    expect(toggle.getAttribute('aria-checked')).toBe('false');
    expect(screen.getByText('Choose a Notion page or database to enable auto-send.')).toBeTruthy();
    expect(
      screen.queryByText('When a meeting ends, its notes go to the page or database above.'),
    ).toBeNull();

    await userEvent.click(toggle);
    expect(transport).not.toHaveBeenCalledWith(
      expect.objectContaining({ method: 'PUT', path: '/api/settings/pipeline' }),
    );
  },
);

it('updates workspace details and delegates the ZIP export', async () => {
  const { transport, exportNotes } = show('workspace');
  const name = await screen.findByLabelText('Name');
  await userEvent.clear(name);
  await userEvent.type(name, 'Studio');
  await userEvent.click(screen.getByRole('button', { name: 'Save changes' }));
  await waitFor(() =>
    expect(transport).toHaveBeenCalledWith(
      expect.objectContaining({
        method: 'PATCH',
        path: '/api/workspaces/team',
        body: { name: 'Studio', icon: null },
      }),
    ),
  );
  await userEvent.click(screen.getByRole('button', { name: 'Leave workspace' }));
  await userEvent.click(screen.getByTestId('export-notes'));
  expect(exportNotes).toHaveBeenCalledWith('team');
  expect(await screen.findByText(/Saved 2 notes/)).toBeTruthy();
});

it('shows the viewer’s membership and management controls from the API', async () => {
  show('members');
  expect((await screen.findByTestId('member-row')).textContent).toContain('Ada');
  expect(screen.getByRole('button', { name: 'Invite people' })).toBeTruthy();
});

it('does not fetch pending invites on General Settings and loads workspace settings once', async () => {
  const { transport } = show('workspace', {
    invites: [
      {
        id: 'i1',
        email: 'a@example.test',
        role: 'member',
        state: 'pending',
        expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
        invitedBy: 'Ada',
        canResend: true,
      },
    ],
  });
  expect(await screen.findByLabelText('Name')).toHaveProperty('value', 'Design');
  expect(
    transport.mock.calls.filter(
      ([{ method, path }]) => method === 'GET' && path === '/api/workspaces/team',
    ),
  ).toHaveLength(1);
  expect(
    transport.mock.calls.filter(([{ path }]) => path === '/api/workspaces/team/invites'),
  ).toHaveLength(0);
});

it('paginates, searches, resends, and revokes pending invites on Members without loading all rows at once', async () => {
  const many: InviteView[] = Array.from({ length: 5 }, (_, i) => ({
    id: `inv-${i + 1}`,
    email: `person-${i + 1}@example.test`,
    role: 'member',
    state: i === 0 ? 'expired' : 'pending',
    expiresAt: new Date(Date.now() + (i === 0 ? -60_000 : 86_400_000)).toISOString(),
    invitedBy: 'Ada',
    canResend: true,
  }));
  show('members', { invites: many, invitesPageSize: 2 });

  expect(await screen.findAllByTestId('invite-row')).toHaveLength(2);
  expect(screen.getByTestId('invite-count').textContent).toBe('Showing 2 of 5');

  // Load more appends page 2
  await userEvent.click(screen.getByTestId('invite-load-more'));
  await waitFor(() => expect(screen.getAllByTestId('invite-row')).toHaveLength(4));
  expect(screen.getByTestId('invite-count').textContent).toBe('Showing 4 of 5');

  // Resend renews an expired invite in place
  const firstRow = within(screen.getAllByTestId('invite-row')[0]!);
  expect(firstRow.getByText('expired')).toBeTruthy();
  await userEvent.click(firstRow.getByRole('button', { name: 'Resend' }));
  await waitFor(() =>
    expect(within(screen.getAllByTestId('invite-row')[0]!).getByText(/expires in/)).toBeTruthy(),
  );

  // Search narrows the list server-side
  const search = screen.getByTestId('invite-search');
  await userEvent.type(search, 'person-5');
  await waitFor(() => {
    const rows = screen.getAllByTestId('invite-row');
    expect(rows).toHaveLength(1);
    expect(rows[0]?.textContent).toContain('person-5@example.test');
  });

  // Revoke removes the matched invite optimistically and shows the empty search state
  await userEvent.click(
    within(screen.getAllByTestId('invite-row')[0]!).getByRole('button', { name: 'Revoke' }),
  );
  expect(await screen.findByText(/No pending invites match/)).toBeTruthy();
});

it('refills the invite list after revoking the last loaded invite when more pages exist', async () => {
  const many: InviteView[] = Array.from({ length: 3 }, (_, i) => ({
    id: `inv-${i + 1}`,
    email: `refill-${i + 1}@example.test`,
    role: 'member',
    state: 'pending',
    expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
    invitedBy: 'Ada',
    canResend: true,
  }));
  show('members', { invites: many, invitesPageSize: 1 });

  expect(await screen.findAllByTestId('invite-row')).toHaveLength(1);
  expect(screen.getByTestId('invite-row').textContent).toContain('refill-1@example.test');
  await userEvent.click(
    within(screen.getByTestId('invite-row')).getByRole('button', { name: 'Revoke' }),
  );
  await waitFor(() =>
    expect(screen.getByTestId('invite-row').textContent).toContain('refill-2@example.test'),
  );
  expect(screen.getByTestId('invite-count').textContent).toBe('Showing 1 of 2');
});

it('does not fetch pending invites for non-manager members', async () => {
  const { transport } = show('members', { canManage: false });
  expect((await screen.findByTestId('member-row')).textContent).toContain('Ada');
  expect(
    transport.mock.calls.filter(([{ path }]) => path === '/api/workspaces/team/invites'),
  ).toHaveLength(0);
});

it('marks a loaded pending invite as expired at its deadline without refetching', async () => {
  vi.useFakeTimers();
  const now = new Date('2026-11-14T12:00:00Z');
  vi.setSystemTime(now);
  const pending = {
    id: 'pending',
    email: 'pending@example.test',
    role: 'member',
    state: 'pending',
    expiresAt: new Date(now.getTime() + 1_000).toISOString(),
    invitedBy: 'Ada',
    canResend: true,
  } as const;
  const { transport } = show('members', {
    invites: [
      pending,
      { ...pending, id: 'server-expired', email: 'expired@example.test', state: 'expired' },
    ],
  });
  await act(async () => {});

  const [pendingRow, serverExpiredRow] = screen
    .getAllByTestId('invite-row')
    .map((row) => within(row));
  if (!pendingRow || !serverExpiredRow) throw new Error('Expected both invite rows');
  expect(
    pendingRow.getByText(/expires in less than an hour/).classList.contains('text-red-900'),
  ).toBe(false);
  expect(serverExpiredRow.getByText('expired').classList.contains('text-red-900')).toBe(true);

  transport.mockClear();
  await act(() => vi.advanceTimersByTimeAsync(1_000));

  expect(pendingRow.getByText('expired').classList.contains('text-red-900')).toBe(true);
  expect(pendingRow.queryByText(/expires expired/)).toBeNull();
  expect(transport).not.toHaveBeenCalled();
});

it('resets the invite role and error when closing via Cancel, Escape, or after sending', async () => {
  show('members', { inviteError: 'Already a member' });
  const inviteButton = await screen.findByRole('button', { name: 'Invite people' });

  const openAndPickAdmin = async () => {
    await userEvent.click(inviteButton);
    const dialog = await screen.findByTestId('invite-dialog');
    const roleTrigger = screen.getByRole('combobox', { name: 'Role' });
    expect(roleTrigger.textContent).toBe('Member');
    await userEvent.click(roleTrigger);
    await userEvent.click(await screen.findByRole('option', { name: 'Admin' }));
    expect(roleTrigger.textContent).toBe('Admin');
    return dialog;
  };

  // 1. Footer Cancel after picking Admin and seeing a server error
  await openAndPickAdmin();
  await userEvent.type(screen.getByLabelText('Email'), 'bob@example.test');
  await userEvent.click(screen.getByRole('button', { name: 'Send invite' }));
  expect((await screen.findByRole('alert')).textContent).toContain('Already a member');
  await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  await waitFor(() => expect(screen.queryByTestId('invite-dialog')).toBeNull());

  // Reopening should start fresh at Member with no lingering error
  await userEvent.click(inviteButton);
  await screen.findByTestId('invite-dialog');
  expect(screen.getByRole('combobox', { name: 'Role' }).textContent).toBe('Member');
  expect(screen.queryByRole('alert')).toBeNull();
  await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  await waitFor(() => expect(screen.queryByTestId('invite-dialog')).toBeNull());

  // 2. Escape after picking Admin
  await openAndPickAdmin();
  await userEvent.keyboard('{Escape}');
  await waitFor(() => expect(screen.queryByTestId('invite-dialog')).toBeNull());

  // 3. Successful submission after picking Admin
  await openAndPickAdmin();
  await userEvent.type(screen.getByLabelText('Email'), 'carol@example.test');
  await userEvent.click(screen.getByRole('button', { name: 'Send invite' }));
  await waitFor(() => expect(screen.queryByTestId('invite-dialog')).toBeNull());

  // Reopening after success should also start fresh at Member
  await userEvent.click(inviteButton);
  await screen.findByTestId('invite-dialog');
  expect(screen.getByRole('combobox', { name: 'Role' }).textContent).toBe('Member');
});

it.each([false, true])(
  'exports independently of leave permission while recording=%s',
  async (recordingActive) => {
    const { exportNotes } = show('workspace', { canLeave: false, recordingActive });
    const button = await screen.findByRole('button', { name: 'Export my notes' });
    expect(screen.getByRole('button', { name: 'Leave workspace' }).hasAttribute('disabled')).toBe(
      true,
    );
    await userEvent.click(button);
    expect(exportNotes).toHaveBeenCalledWith('team');
    expect(await screen.findByText('Saved 2 notes to a ZIP file.')).toBeTruthy();
  },
);

it('handles empty, cancelled and failed standalone exports', async () => {
  const { exportNotes } = show('workspace', { canLeave: false });
  exportNotes.mockResolvedValueOnce({ count: 0, truncated: false });
  const button = await screen.findByRole('button', { name: 'Export my notes' });
  await userEvent.click(button);
  expect(await screen.findByText(/file is empty/)).toBeTruthy();
  exportNotes.mockResolvedValueOnce(null);
  await userEvent.click(button);
  expect(screen.queryByText(/file is empty/)).toBeNull();
  exportNotes.mockRejectedValueOnce(new Error('failed'));
  await userEvent.click(button);
  expect(await screen.findByRole('alert')).toHaveProperty(
    'textContent',
    expect.stringContaining('Couldn’t export'),
  );
});

it('SettingsShell mounts device panels lazily on first visit and keeps visited panels mounted', async () => {
  const onMount = vi.fn();
  function Probe({ id }: { id: string }) {
    const [count, setCount] = useState(0);
    useEffect(() => {
      onMount(id);
    }, [id]);
    return (
      <button type="button" data-testid={`probe-${id}`} onClick={() => setCount((c) => c + 1)}>
        {id}:{count}
      </button>
    );
  }
  function Harness() {
    const [active, setActive] = useState<SettingsSectionId>('preferences');
    return (
      <SettingsShell
        active={active}
        workspaceName="Design"
        renderLink={(id, props) => (
          <button type="button" key={id} onClick={() => setActive(id)} {...props} />
        )}
        devicePanels={{
          setup: <Probe id="setup" />,
          recording: <Probe id="recording" />,
          storage: <Probe id="storage" />,
        }}
      >
        <div data-testid="shared-panel">{active}</div>
      </SettingsShell>
    );
  }

  render(<Harness />);
  // Unvisited device panels stay listed in navigation and searchable, but are not mounted.
  expect(screen.getByTestId('settings-section-storage')).toBeTruthy();
  expect(screen.queryByTestId('probe-storage')).toBeNull();
  expect(screen.queryByTestId('probe-recording')).toBeNull();
  expect(screen.queryByTestId('probe-setup')).toBeNull();
  expect(onMount).not.toHaveBeenCalled();

  // Search still finds unmounted device sections.
  const search = screen.getByRole('searchbox', { name: 'Search settings' });
  await userEvent.type(search, 'retention');
  expect(screen.getByTestId('settings-section-storage')).toBeTruthy();
  await userEvent.clear(search);

  // Visiting storage mounts only storage; local state survives leaving and returning.
  await userEvent.click(screen.getByTestId('settings-section-storage'));
  expect(onMount).toHaveBeenCalledTimes(1);
  expect(onMount).toHaveBeenCalledWith('storage');
  expect(screen.queryByTestId('probe-recording')).toBeNull();
  await userEvent.click(screen.getByTestId('probe-storage'));
  expect(screen.getByTestId('probe-storage').textContent).toBe('storage:1');

  await userEvent.click(screen.getByTestId('settings-section-preferences'));
  expect(screen.getByTestId('probe-storage').closest('[hidden]')).toBeTruthy();

  await userEvent.click(screen.getByTestId('settings-section-storage'));
  expect(screen.getByTestId('probe-storage').closest('[hidden]')).toBeNull();
  expect(screen.getByTestId('probe-storage').textContent).toBe('storage:1');
  expect(onMount).toHaveBeenCalledTimes(1);
});
