'use client';

import { errorMessage, useSettings, useWorkspaceAction } from './services';
import { Alert, AlertDescription } from '@oat/ui/components/alert';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@oat/ui/components/alert-dialog';
import { Avatar, AvatarFallback, AvatarImage } from '@oat/ui/components/avatar';
import { Badge } from '@oat/ui/components/badge';
import { Button } from '@oat/ui/components/button';
import { InputGroup, InputGroupAddon, InputGroupInput } from '@oat/ui/components/input-group';
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemMedia,
  ItemTitle,
} from '@oat/ui/components/item';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@oat/ui/components/select';
import { Spinner } from '@oat/ui/components/spinner';
import { Tooltip, TooltipContent, TooltipTrigger } from '@oat/ui/components/tooltip';
import {
  IconAlertCircle,
  IconMail,
  IconSearch,
  IconUserMinus,
  IconUserPlus,
} from '@tabler/icons-react';
import type { Role } from '@oat/core';
import {
  useCallback,
  useEffect,
  useOptimistic,
  useReducer,
  useRef,
  useState,
  useTransition,
} from 'react';
import { toast } from 'sonner';

import { applyMembersAction, type MembersAction, runOptimistic } from './members-optimistic';
import { settingsCacheKeys, useSettingsCacheRead, useSettingsCacheWrite } from './resource';
import { expiresIn, isRole, ROLE_INFO, ROLES_DESC } from './workspace';
import {
  PENDING_INVITES_PAGE_SIZE,
  type InvitePage,
  type InviteView,
  type JoinRequestView,
  type MemberView,
  type WorkspaceSettings,
} from '@oat/services/dto/workspaces';

import { InviteDialog } from './invite-dialog';
import { SettingsHeading, SettingsSection } from './section';

type Apply = (action: MembersAction) => void;

/**
 * Rows share one column grid so roles and actions line up down the list. Only the bottom edge is drawn
 * (`Item` has a border on all four sides, transparent by default).
 */
const ROW = 'px-0 py-3 not-last:border-b not-last:border-b-gray-alpha-400 rounded-none';
const MAX_TIMEOUT_MS = 2_147_483_647;
const INVITE_TTL_MS = 7 * 86_400_000;

function RoleControl({
  workspaceId,
  member,
  apply,
}: {
  workspaceId: string;
  member: MemberView;
  apply: Apply;
}) {
  const { client } = useSettings();
  const run = useWorkspaceAction();
  const [, startTransition] = useTransition();
  if (member.assignableRoles.length === 0) {
    return (
      <span className="text-label-14 text-gray-900" data-testid="member-role">
        {ROLE_INFO[member.role].label}
      </span>
    );
  }
  const options = ROLES_DESC.filter((r) => r === member.role || member.assignableRoles.includes(r));
  return (
    <Select
      size="sm"
      variant="ghost"
      items={options.map((value) => ({ value, label: ROLE_INFO[value].label }))}
      value={member.role}
      onValueChange={(value) => {
        // base-ui reports `null` when the items change under it (e.g. the optimistic role swap).
        if (!isRole(value) || value === member.role) return;
        const role = value;
        startTransition(async () => {
          const ok = await runOptimistic(
            () => apply({ type: 'role', userId: member.userId, role }),
            () => run(() => client.workspaces.updateMember(workspaceId, member.userId, { role })),
            (error) => toast.error('Couldn’t change the role', { description: error }),
          );
          if (ok) toast.success(`${member.name} is now ${ROLE_INFO[role].label.toLowerCase()}`);
        });
      }}
    >
      <SelectTrigger
        aria-label={`Role for ${member.name}`}
        data-testid="member-role-select"
        className="min-w-28"
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent align="end" alignItemWithTrigger={false}>
        {options.map((role) => (
          <SelectItem key={role} value={role}>
            {ROLE_INFO[role].label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function MemberRow({
  workspace,
  member,
  apply,
}: {
  workspace: { id: string; name: string };
  member: MemberView;
  apply: Apply;
}) {
  const { client } = useSettings();
  const run = useWorkspaceAction();
  const [removeOpen, setRemoveOpen] = useState(false);
  const [, startTransition] = useTransition();

  const remove = () => {
    setRemoveOpen(false);
    startTransition(async () => {
      const ok = await runOptimistic(
        () => apply({ type: 'remove-member', userId: member.userId }),
        () => run(() => client.workspaces.removeMember(workspace.id, member.userId)),
        (error) => toast.error(`Couldn’t remove ${member.name}`, { description: error }),
      );
      if (ok) toast.success(`Removed ${member.name}`);
    });
  };

  return (
    <Item role="listitem" className={ROW} data-testid="member-row">
      <ItemMedia>
        <Avatar>
          {member.image && <AvatarImage src={member.image} alt="" />}
          <AvatarFallback>{member.name.charAt(0).toUpperCase()}</AvatarFallback>
        </Avatar>
      </ItemMedia>
      <ItemContent className="min-w-0 gap-0">
        <ItemTitle className="w-full min-w-0 text-label-14">
          <span className="truncate">{member.name}</span>
          {member.isYou && <Badge variant="secondary">You</Badge>}
        </ItemTitle>
        <ItemDescription className="truncate text-copy-13">{member.email}</ItemDescription>
      </ItemContent>
      <ItemActions className="gap-1">
        <RoleControl workspaceId={workspace.id} member={member} apply={apply} />
        {member.canRemove ? (
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`Remove ${member.name}`}
                  onClick={() => setRemoveOpen(true)}
                />
              }
            >
              <IconUserMinus />
            </TooltipTrigger>
            <TooltipContent>Remove from workspace</TooltipContent>
          </Tooltip>
        ) : (
          // Holds the remove column so roles line up with rows that have one.
          <span aria-hidden className="size-8 shrink-0" />
        )}
      </ItemActions>
      {member.canRemove && (
        <AlertDialog open={removeOpen} onOpenChange={setRemoveOpen}>
          <AlertDialogContent data-testid="remove-member-dialog">
            <AlertDialogHeader>
              <AlertDialogTitle>Remove {member.name}?</AlertDialogTitle>
              <AlertDialogDescription>
                {member.email} loses access to {workspace.name} and its shared notes right away. You
                can invite them again later.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Cancel</AlertDialogCancel>
              <AlertDialogAction variant="destructive" onClick={remove}>
                Remove
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      )}
    </Item>
  );
}

function InviteRow({
  invite,
  apply,
  onResent,
  onRevoked,
}: {
  invite: InviteView;
  apply: Apply;
  onResent: (inviteId: string) => void;
  onRevoked: (inviteId: string) => void;
}) {
  const { client, workspaceId } = useSettings();
  const run = useWorkspaceAction();
  const [resending, startResend] = useTransition();
  const [, startRevoke] = useTransition();
  const [, refreshExpiry] = useReducer((revision: number) => revision + 1, 0);
  const expiresAt = new Date(invite.expiresAt);
  const expiresAtMs = expiresAt.getTime();
  const expiry = invite.state === 'expired' ? 'expired' : expiresIn(expiresAt);
  const expired = expiry === 'expired';

  useEffect(() => {
    if (expired || !Number.isFinite(expiresAtMs)) return;
    let timer: number;
    const schedule = () => {
      const delay = Math.max(0, Math.min(expiresAtMs - Date.now(), MAX_TIMEOUT_MS));
      timer = window.setTimeout(() => {
        if (Date.now() < expiresAtMs) schedule();
        else refreshExpiry();
      }, delay);
    };
    schedule();
    return () => window.clearTimeout(timer);
  }, [expired, expiresAtMs]);

  return (
    <Item role="listitem" className={ROW} data-testid="invite-row">
      <ItemMedia>
        <span className="flex size-8 items-center justify-center rounded-full bg-gray-100 text-gray-900">
          <IconMail className="size-4" />
        </span>
      </ItemMedia>
      <ItemContent className="min-w-0 gap-0">
        <ItemTitle className="w-full min-w-0 text-label-14">
          <span className="truncate">{invite.email}</span>
        </ItemTitle>
        <ItemDescription className="truncate text-copy-13">
          {ROLE_INFO[invite.role].label} ·{' '}
          {expired ? <span className="text-red-900">{expiry}</span> : `expires ${expiry}`} · invited
          by {invite.invitedBy}
        </ItemDescription>
      </ItemContent>
      <ItemActions className="gap-1">
        {invite.canResend && (
          <Button
            variant="ghost"
            size="sm"
            disabled={resending}
            onClick={() =>
              startResend(async () => {
                const ok = await runOptimistic(
                  () => {},
                  () => run(() => client.workspaces.resendInvite(workspaceId, invite.id), false),
                  (error) => toast.error('Couldn’t resend the invite', { description: error }),
                );
                if (ok) {
                  onResent(invite.id);
                  toast.success(`Invite resent to ${invite.email}`);
                }
              })
            }
          >
            {resending && <Spinner data-icon="inline-start" />}
            Resend
          </Button>
        )}
        <Button
          variant="ghost"
          size="sm"
          onClick={() =>
            startRevoke(async () => {
              const ok = await runOptimistic(
                () => apply({ type: 'remove-invite', inviteId: invite.id }),
                () => run(() => client.workspaces.revokeInvite(workspaceId, invite.id), false),
                (error) => toast.error('Couldn’t revoke the invite', { description: error }),
              );
              if (ok) {
                onRevoked(invite.id);
                toast.success(`Invite to ${invite.email} revoked`);
              }
            })
          }
        >
          Revoke
        </Button>
      </ItemActions>
    </Item>
  );
}

/** Someone asking to join (D-36): pick the role they get and approve, or decline. */
function JoinRequestRow({ request, roles }: { request: JoinRequestView; roles: Role[] }) {
  const { client, workspaceId } = useSettings();
  const run = useWorkspaceAction();
  const [role, setRole] = useState<Role>(
    roles.includes('member') ? 'member' : (roles.at(-1) ?? 'viewer'),
  );
  const [deciding, startDecision] = useTransition();
  const [choice, setChoice] = useState<'approve' | 'decline' | null>(null);
  const options = ROLES_DESC.filter((r) => roles.includes(r));

  const decide = (which: 'approve' | 'decline') => {
    setChoice(which);
    startDecision(async () => {
      const result =
        which === 'approve'
          ? await run(() => client.workspaces.approveJoinRequest(workspaceId, request.id, { role }))
          : await run(() => client.workspaces.declineJoinRequest(workspaceId, request.id));
      if (!result.ok) {
        toast.error(
          which === 'approve' ? `Couldn’t approve ${request.name}` : 'Couldn’t decline the request',
          { description: result.error },
        );
      } else if (which === 'approve') {
        toast.success(`${request.name} joined as ${ROLE_INFO[role].label.toLowerCase()}`);
      } else {
        toast.success(`Request from ${request.name} declined`);
      }
    });
  };

  return (
    <Item role="listitem" className={ROW} data-testid="join-request-row">
      <ItemMedia>
        <Avatar>
          {request.image && <AvatarImage src={request.image} alt="" />}
          <AvatarFallback>{request.name.charAt(0).toUpperCase()}</AvatarFallback>
        </Avatar>
      </ItemMedia>
      <ItemContent className="min-w-0 gap-0">
        <ItemTitle className="w-full min-w-0 text-label-14">
          <span className="truncate">{request.name}</span>
        </ItemTitle>
        <ItemDescription className="truncate text-copy-13">{request.email}</ItemDescription>
      </ItemContent>
      <ItemActions className="gap-1">
        <Select
          size="sm"
          variant="ghost"
          items={options.map((value) => ({ value, label: ROLE_INFO[value].label }))}
          value={role}
          disabled={deciding}
          onValueChange={(value) => {
            if (isRole(value)) setRole(value);
          }}
        >
          <SelectTrigger
            aria-label={`Role for ${request.name}`}
            data-testid="join-request-role"
            className="min-w-28"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent align="end" alignItemWithTrigger={false}>
            {options.map((option) => (
              <SelectItem key={option} value={option}>
                {ROLE_INFO[option].label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Button
          variant="ghost"
          size="sm"
          disabled={deciding}
          aria-label={`Decline ${request.name}`}
          onClick={() => decide('decline')}
        >
          {deciding && choice === 'decline' && <Spinner data-icon="inline-start" />}
          Decline
        </Button>
        <Button
          variant="secondary"
          size="sm"
          disabled={deciding}
          aria-label={`Approve ${request.name}`}
          onClick={() => decide('approve')}
        >
          {deciding && choice === 'approve' && <Spinner data-icon="inline-start" />}
          Approve
        </Button>
      </ItemActions>
    </Item>
  );
}

type InviteListState = InvitePage & { query: string };

/**
 * The members page: who's in, their roles, requests to join and bounded, searchable pending invitations.
 * Member and invite mutations apply optimistically; a decision on a request shows once the server has made it.
 */
export function MembersPanel({ settings }: { settings: WorkspaceSettings }) {
  const { client } = useSettings();
  const [inviteOpen, setInviteOpen] = useState(false);
  const { workspace, inviteRoles } = settings;
  const cacheKey = settingsCacheKeys.workspaceInvites(workspace.id);
  const cachedPage = useSettingsCacheRead<InvitePage>(cacheKey);
  const writeCache = useSettingsCacheWrite();

  const [query, setQuery] = useState('');
  const [invitePage, setInvitePage] = useState<InviteListState | null>(() =>
    settings.canManage && cachedPage ? { ...cachedPage, query: '' } : null,
  );
  const [loadingInvites, setLoadingInvites] = useState(false);
  const [invitesError, setInvitesError] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadMoreError, setLoadMoreError] = useState<string | null>(null);
  const activeRequest = useRef<AbortController | null>(null);
  const loadMoreRequest = useRef<AbortController | null>(null);

  const loadInvitesPage = useCallback(
    async (search: string, limit?: number) => {
      if (!settings.canManage) return;
      activeRequest.current?.abort();
      loadMoreRequest.current?.abort();
      const controller = new AbortController();
      activeRequest.current = controller;
      try {
        const page = await client.workspaces.invites(
          workspace.id,
          {
            ...(search ? { q: search } : {}),
            ...(limit ? { limit } : {}),
          },
          { signal: controller.signal },
        );
        if (controller.signal.aborted) return;
        setInvitePage({ ...page, query: search });
        setInvitesError(null);
        setLoadingMore(false);
        setLoadMoreError(null);
        if (!search && !limit) writeCache(cacheKey, page);
      } catch (error) {
        if (controller.signal.aborted) return;
        setInvitesError(errorMessage(error, 'Couldn’t load pending invites.'));
      } finally {
        if (activeRequest.current === controller) {
          setLoadingInvites(false);
        }
      }
    },
    [cacheKey, client, settings.canManage, workspace.id, writeCache],
  );

  const fetchInvites = useCallback(
    async (search: string, limit?: number) => {
      if (!settings.canManage) return;
      setLoadingInvites(true);
      setInvitesError(null);
      setLoadingMore(false);
      setLoadMoreError(null);
      await loadInvitesPage(search, limit);
    },
    [loadInvitesPage, settings.canManage],
  );

  useEffect(() => {
    if (!settings.canManage) return;
    const trimmed = query.trim();
    if (!trimmed) {
      activeRequest.current?.abort();
      loadMoreRequest.current?.abort();
      const controller = new AbortController();
      activeRequest.current = controller;
      void client.workspaces
        .invites(workspace.id, {}, { signal: controller.signal })
        .then((page) => {
          if (controller.signal.aborted) return;
          setInvitePage({ ...page, query: '' });
          setInvitesError(null);
          setLoadingMore(false);
          setLoadMoreError(null);
          writeCache(cacheKey, page);
        })
        .catch((error) => {
          if (controller.signal.aborted) return;
          setInvitesError(errorMessage(error, 'Couldn’t load pending invites.'));
        })
        .finally(() => {
          if (activeRequest.current === controller) {
            setLoadingInvites(false);
          }
        });
      return () => {
        controller.abort();
        loadMoreRequest.current?.abort();
      };
    }
    const timer = window.setTimeout(() => {
      void fetchInvites(trimmed);
    }, 200);
    return () => {
      window.clearTimeout(timer);
      activeRequest.current?.abort();
      loadMoreRequest.current?.abort();
    };
  }, [cacheKey, client, fetchInvites, query, settings, workspace.id, writeCache]);

  // When every currently loaded invite is revoked while more pages exist on the server, refill automatically.
  useEffect(() => {
    if (!settings.canManage) return;
    if (!invitePage || invitePage.invites.length > 0 || !invitePage.nextCursor) return;
    if (loadingInvites || invitesError) return;
    activeRequest.current?.abort();
    const controller = new AbortController();
    activeRequest.current = controller;
    void client.workspaces
      .invites(workspace.id, invitePage.query ? { q: invitePage.query } : {}, {
        signal: controller.signal,
      })
      .then((page) => {
        if (controller.signal.aborted) return;
        setInvitePage({ ...page, query: invitePage.query });
        setInvitesError(null);
        if (!invitePage.query) writeCache(cacheKey, page);
      })
      .catch((error) => {
        if (controller.signal.aborted) return;
        setInvitesError(errorMessage(error, 'Couldn’t load pending invites.'));
      });
    return () => controller.abort();
  }, [
    cacheKey,
    client,
    invitePage,
    invitesError,
    loadingInvites,
    settings.canManage,
    workspace.id,
    writeCache,
  ]);

  const loadMoreInvites = async () => {
    const current = invitePage;
    if (!current?.nextCursor || loadingMore) return;
    loadMoreRequest.current?.abort();
    const controller = new AbortController();
    loadMoreRequest.current = controller;
    setLoadingMore(true);
    setLoadMoreError(null);
    try {
      const next = await client.workspaces.invites(
        workspace.id,
        {
          ...(current.query ? { q: current.query } : {}),
          cursor: current.nextCursor,
        },
        { signal: controller.signal },
      );
      if (controller.signal.aborted) return;
      setInvitePage((latest) => {
        if (!latest || latest.query !== current.query) return latest;
        const seen = new Set(latest.invites.map((item) => item.id));
        return {
          query: latest.query,
          invites: [...latest.invites, ...next.invites.filter((item) => !seen.has(item.id))],
          total: next.total,
          nextCursor: next.nextCursor,
        };
      });
    } catch (error) {
      if (controller.signal.aborted) return;
      setLoadMoreError(errorMessage(error, 'Couldn’t load more invites.'));
    } finally {
      if (loadMoreRequest.current === controller) {
        setLoadingMore(false);
      }
    }
  };

  const handleInvited = useCallback(async () => {
    if (query !== '') {
      setQuery('');
      return;
    }
    await fetchInvites('');
  }, [fetchInvites, query]);

  const handleResent = useCallback(
    (inviteId: string) => {
      const expiresAt = new Date(Date.now() + INVITE_TTL_MS).toISOString();
      setInvitePage((current) => {
        if (!current) return current;
        const invites = current.invites.map((item) =>
          item.id === inviteId ? { ...item, state: 'pending' as const, expiresAt } : item,
        );
        const updated = { ...current, invites };
        if (current.query === '' && updated.invites.length <= PENDING_INVITES_PAGE_SIZE) {
          writeCache(cacheKey, {
            invites: updated.invites,
            total: updated.total,
            nextCursor: updated.nextCursor,
          });
        }
        return updated;
      });
    },
    [cacheKey, writeCache],
  );

  const handleRevoked = useCallback(
    (inviteId: string) => {
      setInvitePage((current) => {
        if (!current) return current;
        const invites = current.invites.filter((item) => item.id !== inviteId);
        const total = Math.max(0, current.total - 1);
        const updated = { ...current, invites, total };
        if (current.query === '' && updated.invites.length <= PENDING_INVITES_PAGE_SIZE) {
          writeCache(cacheKey, {
            invites: updated.invites,
            total: updated.total,
            nextCursor: updated.nextCursor,
          });
        }
        return updated;
      });
    },
    [cacheKey, writeCache],
  );

  const [{ members, invites }, apply] = useOptimistic(
    { members: settings.members, invites: invitePage?.invites ?? [] },
    applyMembersAction<MemberView, InviteView>,
  );

  const trimmedQuery = query.trim();
  const totalInvites = invitePage?.total ?? 0;
  const hasInvitesSection =
    settings.canManage && (totalInvites > 0 || trimmedQuery.length > 0 || invitesError !== null);
  const showSearch = totalInvites > 0 || trimmedQuery.length > 0;

  return (
    <>
      <SettingsHeading
        action={
          inviteRoles.length > 0 && (
            <Button size="sm" onClick={() => setInviteOpen(true)}>
              <IconUserPlus data-icon="inline-start" />
              Invite people
            </Button>
          )
        }
      >
        Members
      </SettingsHeading>
      <ItemGroup className="gap-0" data-testid="member-list">
        {members.map((member) => (
          <MemberRow key={member.userId} workspace={workspace} member={member} apply={apply} />
        ))}
      </ItemGroup>

      {settings.joinRequests.length > 0 && (
        <SettingsSection title="Requests to join" data-testid="join-requests">
          <ItemGroup className="gap-0" data-testid="join-request-list">
            {settings.joinRequests.map((request) => (
              <JoinRequestRow key={request.id} request={request} roles={settings.approveRoles} />
            ))}
          </ItemGroup>
        </SettingsSection>
      )}

      {hasInvitesSection && (
        <SettingsSection
          title="Pending invites"
          action={
            showSearch ? (
              <InputGroup
                size="sm"
                variant="secondary"
                className="w-56 [--input-group-inset:7px] has-[>[data-align=inline-start]]:[&>input]:ps-2"
              >
                <InputGroupAddon>
                  <IconSearch />
                </InputGroupAddon>
                <InputGroupInput
                  type="search"
                  aria-label="Search pending invites"
                  placeholder="Search invites"
                  data-testid="invite-search"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                />
              </InputGroup>
            ) : undefined
          }
        >
          {invitesError ? (
            <Alert variant="destructive" className="items-center *:[svg]:translate-y-0">
              <IconAlertCircle />
              <AlertDescription className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span>{invitesError}</span>
                <Button size="sm" variant="outline" onClick={() => void fetchInvites(trimmedQuery)}>
                  Try again
                </Button>
              </AlertDescription>
            </Alert>
          ) : invites.length > 0 || invitePage?.nextCursor ? (
            <>
              {invites.length > 0 && (
                <ItemGroup className="gap-0" data-testid="invite-list">
                  {invites.map((invite) => (
                    <InviteRow
                      key={invite.id}
                      invite={invite}
                      apply={apply}
                      onResent={handleResent}
                      onRevoked={handleRevoked}
                    />
                  ))}
                </ItemGroup>
              )}
              {(invitePage?.nextCursor || loadMoreError) && (
                <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                  <p className="text-copy-13 text-gray-900" data-testid="invite-count">
                    {loadMoreError ?? `Showing ${invites.length} of ${totalInvites}`}
                  </p>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={loadingMore}
                    data-testid="invite-load-more"
                    onClick={() => void loadMoreInvites()}
                  >
                    {loadingMore && <Spinner data-icon="inline-start" />}
                    Load more
                  </Button>
                </div>
              )}
            </>
          ) : loadingInvites ? (
            <p className="flex items-center gap-2 text-copy-13 text-gray-900" role="status">
              <Spinner />
              Searching invites…
            </p>
          ) : (
            <p className="text-copy-13 text-gray-900" role="status">
              No pending invites match “{trimmedQuery}”.
            </p>
          )}
        </SettingsSection>
      )}

      {inviteRoles.length > 0 && (
        <InviteDialog
          workspace={workspace}
          roles={inviteRoles}
          open={inviteOpen}
          onOpenChange={setInviteOpen}
          onInvited={handleInvited}
        />
      )}
    </>
  );
}
