import {
  decodePendingInviteCursor,
  findGoogleCalendarConnection,
  findInvite,
  findLiveWorkspace,
  getJoinSettings,
  getJoinChoices,
  lastActiveWorkspaceId,
  listJoinRequests,
  listMembers,
  listPendingInvitesPage,
  listUserWorkspaces,
  loadPermissionContext,
  MAX_PENDING_INVITES_PAGE_SIZE,
  PENDING_INVITES_PAGE_SIZE,
  pickActiveWorkspace,
  type GoogleCalendarConnection,
} from '@oat/auth';
import { assertCan } from '@oat/core';
import { joinRequest } from '@oat/db';
import type { CalendarSourceState } from '@oat/services/dto/calendar';
import {
  ActiveWorkspaceSchema,
  CreateWorkspaceSchema,
  DeleteWorkspaceSchema,
  InviteMemberSchema,
  InviteTokenSchema,
  JoinPolicyInputSchema,
  MemberRoleSchema,
  RemoveDomainSchema,
  UpdateWorkspaceSchema,
  type CalendarConnectionStatus,
  type InvitePage,
  type WorkspaceList,
  type WorkspaceSettings,
  type JoinChoices,
} from '@oat/services/dto/workspaces';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';

import { workspaceIcon } from '@/lib/workspace';

import type { OperationContext } from '../operation-context';
import * as calendar from '../operations/calendar';
import * as joining from '../operations/joining';
import * as members from '../operations/members';
import * as workspaces from '../operations/workspaces';
import { loadInviteLanding } from '../invite-landing';
import { buildInviteViews, buildWorkspaceSettings } from '../workspace-settings';
import { ApiError, badRequest, notFound, unauthorized } from './errors';
import { apiRoute, readJson, type ApiDeps } from './route';

const InviteListQuerySchema = z.object({
  q: z.string().max(254).optional(),
  cursor: z.string().min(1).max(512).optional(),
  limit: z.coerce.number().int().min(1).max(MAX_PENDING_INVITES_PAGE_SIZE).optional(),
});

export type WorkspaceApiDeps = {
  context(userId: string, headers: Headers): Promise<OperationContext>;
  checkCalendarAccess(
    connection: GoogleCalendarConnection,
    userId: string,
  ): Promise<CalendarSourceState>;
};

function result<T extends { ok: boolean; error?: string; status?: number }>(value: T): T {
  if (!value.ok) {
    const status = value.status ?? 400;
    throw new ApiError(
      status,
      status === 403 ? 'forbidden' : status === 404 ? 'not_found' : 'bad_request',
      value.error!,
    );
  }
  return value;
}

export function createWorkspaceApi(deps: ApiDeps, operations: WorkspaceApiDeps) {
  const route = <P = Record<string, never>>(
    handler: (context: OperationContext, params: P, request: Request) => Promise<unknown>,
  ) =>
    apiRoute<P>(deps, async ({ actor, params, request }) => {
      const context = await operations.context(actor.userId, request.headers);
      if (context.user.id !== actor.userId) throw unauthorized();
      return handler(context, params, request);
    });

  async function settings(context: OperationContext, id: string): Promise<WorkspaceSettings> {
    const { db, user } = context;
    const [row, ctx] = await Promise.all([
      findLiveWorkspace(db, id),
      loadPermissionContext(db, user.id),
    ]);
    if (!row || !ctx.memberships.has(id)) throw notFound('Workspace');
    const manages = ctx.memberships.get(id) === 'owner' || ctx.memberships.get(id) === 'admin';
    const [people, policy, requests] = await Promise.all([
      listMembers(db, id),
      manages ? getJoinSettings(db, id) : undefined,
      manages ? listJoinRequests(db, id) : [],
    ]);
    return buildWorkspaceSettings({
      userId: user.id,
      ctx,
      workspace: { id: row.id, name: row.name, slug: row.slug, icon: workspaceIcon(row.logo) },
      members: people,
      viewer: user,
      joining: policy,
      joinRequests: requests,
    });
  }
  async function manage(context: OperationContext, id: string) {
    const ctx = await loadPermissionContext(context.db, context.user.id);
    if (!ctx.memberships.has(id)) throw notFound('Workspace');
    assertCan('manageMembers', ctx, { id });
    return ctx;
  }
  async function invitation(context: OperationContext, id: string, inviteId: string) {
    await manage(context, id);
    const invite = await findInvite(context.db, inviteId);
    if (!invite || invite.workspaceId !== id) throw notFound('Invitation');
  }
  async function requestIn(context: OperationContext, id: string, requestId: string) {
    await manage(context, id);
    const [row] = await context.db
      .select({ id: joinRequest.id })
      .from(joinRequest)
      .where(and(eq(joinRequest.id, requestId), eq(joinRequest.workspaceId, id)));
    if (!row) throw notFound('Request');
  }
  return {
    joinable: { GET: route(async (c): Promise<JoinChoices> => getJoinChoices(c.db, c.user.id)) },
    workspaces: {
      GET: route(async (c): Promise<WorkspaceList> => {
        const rows = await listUserWorkspaces(c.db, c.user.id);
        const session = await c.auth.api.getSession({ headers: c.headers });
        const active = pickActiveWorkspace(
          rows,
          session?.session.activeOrganizationId,
          await lastActiveWorkspaceId(c.db, c.user.id),
        );
        return {
          workspaces: rows.map(({ logo, joinedAt, ...row }) => ({
            ...row,
            icon: workspaceIcon(logo),
            joinedAt: joinedAt.toISOString(),
          })),
          activeWorkspaceId: active?.id ?? null,
        };
      }),
      POST: route(async (c, _, req) =>
        result(
          await workspaces.createWorkspace(c, (await readJson(req, CreateWorkspaceSchema)).name),
        ),
      ),
    },
    active: {
      PUT: route(async (c, _, req) =>
        result(
          await workspaces.switchWorkspace(
            c,
            (await readJson(req, ActiveWorkspaceSchema)).workspaceId,
          ),
        ),
      ),
    },
    workspace: {
      GET: route<{ id: string }>((c, p) => settings(c, p.id)),
      PATCH: route<{ id: string }>(async (c, p, req) =>
        result(
          await members.updateWorkspace(c, {
            ...(await readJson(req, UpdateWorkspaceSchema)),
            workspaceId: p.id,
          }),
        ),
      ),
      DELETE: route<{ id: string }>(async (c, p, req) =>
        result(
          await members.deleteWorkspace(c, {
            ...(await readJson(req, DeleteWorkspaceSchema)),
            workspaceId: p.id,
          }),
        ),
      ),
    },
    leave: {
      POST: route<{ id: string }>(async (c, p) => result(await members.leaveWorkspace(c, p.id))),
    },
    members: { GET: route<{ id: string }>(async (c, p) => (await settings(c, p.id)).members) },
    member: {
      PATCH: route<{ id: string; memberId: string }>(async (c, p, req) =>
        result(
          await members.changeRole(c, {
            ...(await readJson(req, MemberRoleSchema)),
            workspaceId: p.id,
            userId: p.memberId,
          }),
        ),
      ),
      DELETE: route<{ id: string; memberId: string }>(async (c, p) =>
        result(await members.removeMember(c, { workspaceId: p.id, userId: p.memberId })),
      ),
    },
    invites: {
      GET: route<{ id: string }>(async (c, p, req): Promise<InvitePage> => {
        const ctx = await manage(c, p.id);
        const url = new URL(req.url);
        const raw = Object.fromEntries(
          [...url.searchParams].filter(
            ([key]) => key === 'q' || key === 'cursor' || key === 'limit',
          ),
        );
        const parsed = InviteListQuerySchema.safeParse(raw);
        if (!parsed.success) {
          const issue = parsed.error.issues[0]!;
          throw badRequest(`${issue.path.join('.') || 'query'}: ${issue.message}`);
        }
        const cursor = parsed.data.cursor ? decodePendingInviteCursor(parsed.data.cursor) : null;
        if (parsed.data.cursor && !cursor) {
          throw badRequest('Invalid cursor.');
        }
        const page = await listPendingInvitesPage(c.db, p.id, {
          query: parsed.data.q,
          cursor,
          limit: parsed.data.limit ?? PENDING_INVITES_PAGE_SIZE,
        });
        return {
          invites: buildInviteViews(ctx, p.id, page.invites),
          total: page.total,
          nextCursor: page.nextCursor,
        };
      }),
      POST: route<{ id: string }>(async (c, p, req) =>
        result(
          await members.inviteMember(c, {
            ...(await readJson(req, InviteMemberSchema)),
            workspaceId: p.id,
          }),
        ),
      ),
    },
    resend: {
      POST: route<{ id: string; inviteId: string }>(async (c, p) => {
        await invitation(c, p.id, p.inviteId);
        return result(await members.resendInvite(c, p.inviteId));
      }),
    },
    invite: {
      DELETE: route<{ id: string; inviteId: string }>(async (c, p) => {
        await invitation(c, p.id, p.inviteId);
        return result(await members.revokeInvite(c, p.inviteId));
      }),
    },
    accept: {
      POST: route(async (c, _, req) =>
        result(await members.acceptInvite(c, (await readJson(req, InviteTokenSchema)).token)),
      ),
    },
    lookup: {
      POST: route(async (c, _, req) =>
        loadInviteLanding(c.db, (await readJson(req, InviteTokenSchema)).token, c.user),
      ),
    },
    decline: {
      POST: route(async (c, _, req) =>
        result(await members.declineInvite(c, (await readJson(req, InviteTokenSchema)).token)),
      ),
    },
    policy: {
      PUT: route<{ id: string }>(async (c, p, req) =>
        result(
          await joining.setJoinPolicy(c, {
            ...(await readJson(req, JoinPolicyInputSchema)),
            workspaceId: p.id,
          }),
        ),
      ),
    },
    domains: {
      POST: route<{ id: string }>(async (c, p) => result(await joining.allowMyDomain(c, p.id))),
      DELETE: route<{ id: string }>(async (c, p, req) =>
        result(
          await joining.removeAllowedDomain(c, {
            ...(await readJson(req, RemoveDomainSchema)),
            workspaceId: p.id,
          }),
        ),
      ),
    },
    requests: {
      GET: route<{ id: string }>(async (c, p) => {
        await manage(c, p.id);
        return (await settings(c, p.id)).joinRequests;
      }),
    },
    approve: {
      POST: route<{ id: string; requestId: string }>(async (c, p, req) => {
        await requestIn(c, p.id, p.requestId);
        return result(
          await joining.approveJoinRequest(c, {
            ...(await readJson(req, MemberRoleSchema)),
            requestId: p.requestId,
          }),
        );
      }),
    },
    reject: {
      POST: route<{ id: string; requestId: string }>(async (c, p) => {
        await requestIn(c, p.id, p.requestId);
        return result(await joining.declineJoinRequest(c, p.requestId));
      }),
    },
    join: {
      POST: route<{ id: string }>(async (c, p) => result(await joining.joinWorkspace(c, p.id))),
    },
    request: {
      POST: route<{ id: string }>(async (c, p) => result(await joining.requestAccess(c, p.id))),
    },
    mine: { POST: route(async (c) => result(await joining.createMyWorkspace(c))) },
    calendar: {
      GET: route(async (c): Promise<CalendarConnectionStatus> => {
        const connection = await findGoogleCalendarConnection(c.db, c.user.id);
        const state = connection && (await operations.checkCalendarAccess(connection, c.user.id));
        return {
          connected: connection !== null,
          email: connection?.email ?? null,
          hasCalendarScope: connection?.hasCalendarScope ?? false,
          connectedAt: connection?.connectedAt.toISOString() ?? null,
          needsReconnect: state === 'reconnect',
        };
      }),
      DELETE: route(async (c) => result(await calendar.disconnectGoogleCalendarAction(c))),
    },
  };
}
