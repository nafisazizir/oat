import { mkdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { createDb, invite, membership, newId, user, workspace } from '@oat/db';
import { createMailpit, extractFirstLink, uniqueAddress, waitFor } from '@oat/testkit';
import type { Browser, Page } from '@playwright/test';
import { eq } from 'drizzle-orm';

import { openMagicLink, SIGNED_OUT } from './auth-helpers';
import { expect, hydrationAware, test } from './fixtures';
import { databaseUrlFile } from './paths';

/**
 * Team workspaces (5.1/5.2) with two real users: the owner creates a workspace, invites by email
 * (Mailpit), the invitee signs up by magic link from the invite page and accepts, the owner changes their
 * role and removes them. Fresh users per test: switching workspaces changes the session, so the shared
 * `setup` user stays untouched. `E2E_SCREENSHOTS=1` writes docs/tasks/evidence/5.1.
 */
const mailpit = createMailpit();
const EVIDENCE = fileURLToPath(new URL('../../../docs/tasks/evidence/5.1/', import.meta.url));

test.use({ storageState: SIGNED_OUT, viewport: { width: 1280, height: 860 } });

async function shot(page: Page, name: string) {
  if (!process.env.E2E_SCREENSHOTS) return;
  mkdirSync(EVIDENCE, { recursive: true });
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(300);
  await page.screenshot({
    path: `${EVIDENCE}${name}.png`,
    style: 'nextjs-portal { display: none !important; }',
  });
}

/** The newest email to `to` whose subject matches (an invite and a magic link can arrive close together). */
function mailTo(to: string, subject: RegExp) {
  return waitFor(
    async () => {
      const latest = await mailpit.latestFor(to);
      return latest && subject.test(latest.Subject) ? latest : undefined;
    },
    { timeout: 15_000, message: `no "${subject.source}" email to ${to}` },
  );
}

/** Magic-link sign-in from the current page's sign-in form. */
async function signIn(page: Page, email: string) {
  await page.getByLabel('Work email').fill(email);
  await page.getByRole('button', { name: 'Email me a sign-in link' }).click();
  await expect(page.getByRole('heading', { name: 'Check your email' })).toBeVisible();
  const link = extractFirstLink(await mailTo(email, /^Sign in to Oat$/));
  await openMagicLink(page, link!);
}

async function newUser(browser: Browser, prefix: string) {
  const context = await browser.newContext({ storageState: SIGNED_OUT });
  const page = hydrationAware(await context.newPage());
  const email = uniqueAddress(prefix);
  await page.goto('/sign-in');
  await signIn(page, email);
  await expect(page).toHaveURL(/\/home$/);
  return { context, page, email };
}

async function createTeam(page: Page, name: string) {
  await page.getByTestId('workspace-switcher').click();
  await page.getByRole('menuitem', { name: 'Create workspace' }).click();
  const dialog = page.getByTestId('create-workspace-dialog');
  await dialog.getByLabel('Name').fill(name);
  await dialog.getByRole('button', { name: 'Create workspace' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByTestId('workspace-switcher')).toContainText(name);
}

const memberRow = (page: Page, email: string) =>
  page.getByTestId('member-row').filter({ visible: true }).filter({ hasText: email });

test('saving just the workspace icon preserves a rename from another tab', async ({ browser }) => {
  const { context, page } = await newUser(browser, 'workspace-settings');
  try {
    const stale = hydrationAware(await context.newPage());
    await page.goto('/settings/workspace');
    await stale.goto('/settings/workspace');
    const name = page.getByRole('textbox', { name: 'Name', exact: true });
    const staleName = stale.getByRole('textbox', { name: 'Name', exact: true });
    await expect(name).toHaveValue('My workspace');
    await expect(staleName).toHaveValue('My workspace');

    const workspaceId = await page.getByTestId('app-sidebar').getAttribute('data-workspace-id');
    const api = `/api/workspaces/${workspaceId}`;
    async function readSettings() {
      const response = await page.request.get(api);
      expect(response.ok()).toBe(true);
      const { workspace: saved } = await response.json();
      return { name: saved.name, icon: saved.icon };
    }

    await name.fill('Customer Research');
    await page.getByRole('button', { name: 'Save changes' }).click();
    await expect(page.getByText('Workspace saved', { exact: true })).toBeVisible();
    const afterRename = await readSettings();
    expect(afterRename).toEqual({ name: 'Customer Research', icon: null });

    await expect(staleName).toHaveValue('My workspace');
    await stale.getByTestId('workspace-icon-button').click();
    await stale.getByRole('option', { name: '🌾' }).click();
    const write = stale.waitForResponse(
      (response) => response.request().method() === 'PATCH' && response.url().endsWith(api),
    );
    const save = stale.getByRole('button', { name: 'Save changes' });
    await save.click();
    const response = await write;
    await expect(stale.getByText('Workspace saved', { exact: true })).toBeVisible();
    const afterIcon = await readSettings();
    const patch = response.request().postDataJSON();
    await test.info().attach('workspace-saves', {
      body: JSON.stringify({ afterRename, patch, status: response.status(), afterIcon }, null, 2),
      contentType: 'application/json',
    });
    expect(afterIcon).toEqual({ name: 'Customer Research', icon: '🌾' });
    expect(patch).toEqual({ icon: '🌾' });
    await expect(save).toBeDisabled();
    await expect(staleName).toHaveValue('Customer Research');
    await test.info().attach('workspace-settings-after', {
      body: await stale.screenshot({ style: 'nextjs-portal { display: none !important; }' }),
      contentType: 'image/png',
    });
  } finally {
    await context.close();
  }
});

test('invite → accept → change role → remove, with two users', async ({ browser }) => {
  test.setTimeout(120_000);
  const teamName = `Acme ${Math.random().toString(36).slice(2, 6)}`;
  const owner = await newUser(browser, 'owner');
  await createTeam(owner.page, teamName);

  // General settings: icon + name; the address is read-only.
  await owner.page.goto('/settings/workspace');
  await expect(owner.page.getByRole('heading', { level: 1, name: 'General' })).toBeVisible();
  await expect(owner.page.getByRole('navigation', { name: 'Settings sections' })).toContainText(
    teamName,
  );
  await expect(owner.page.getByTestId('workspace-slug').filter({ visible: true })).toBeVisible();
  await owner.page.getByTestId('workspace-icon-button').click();
  await owner.page.getByRole('option', { name: '🌾' }).click();
  await owner.page.getByRole('button', { name: 'Save changes' }).click();
  await expect(owner.page.getByText('Workspace saved')).toBeVisible();
  await expect(owner.page.getByTestId('workspace-switcher')).toContainText('🌾');
  await shot(owner.page, 'settings-general');

  // Invite by email.
  const inviteeEmail = uniqueAddress('invitee');
  await owner.page.getByRole('link', { name: 'Members' }).click();
  await expect(owner.page).toHaveURL(/\/settings\/workspace\/members$/);
  await owner.page.getByRole('button', { name: 'Invite people' }).click();
  const dialog = owner.page.getByTestId('invite-dialog');
  await dialog.getByLabel('Email').fill(inviteeEmail);
  // Owners may invite with any role; the default is Member.
  await dialog.getByLabel('Role').click();
  await expect(owner.page.getByRole('option')).toHaveText(['Owner', 'Admin', 'Member', 'Viewer']);
  await owner.page.getByRole('option', { name: 'Member' }).click();
  await shot(owner.page, 'invite-dialog');
  await dialog.getByRole('button', { name: 'Send invite' }).click();
  await expect(dialog).toBeHidden();
  const pending = owner.page
    .getByTestId('invite-row')
    .filter({ visible: true })
    .filter({ hasText: inviteeEmail });
  await expect(pending).toContainText('Member');
  await expect(pending).toContainText('expires in 7 days');
  await shot(owner.page, 'members-pending-invite');

  // Our invitation email (Mailpit) links to /invite/<token>.
  const mail = await mailTo(inviteeEmail, /invited you to .* on Oat$/);
  expect(mail.Subject).toContain(teamName);
  const inviteLink = extractFirstLink(mail)!;
  expect(inviteLink).toMatch(/\/invite\/[A-Za-z0-9_-]{20,}$/);
  expect(mail.Text).toContain(inviteLink);
  if (process.env.E2E_SCREENSHOTS) {
    const preview = await owner.context.newPage();
    await preview.setContent(mail.HTML);
    await shot(preview, 'invite-email');
    await preview.close();
  }

  // The invitee (no account yet) opens the link, signs up by magic link, lands back and accepts.
  const inviteeContext = await browser.newContext({ storageState: SIGNED_OUT });
  const invitee = await inviteeContext.newPage();
  const opened = await invitee.goto(inviteLink);
  // The token-bearing page never leaks its URL in a Referer and is never cached.
  expect(opened!.headers()['referrer-policy']).toBe('no-referrer');
  expect(opened!.headers()['cache-control']).toContain('no-store');
  await expect(invitee.getByRole('heading', { level: 1, name: `Join ${teamName}` })).toBeVisible();
  await expect(invitee.getByTestId('invite-card').filter({ visible: true })).toContainText(
    inviteeEmail,
  );
  await shot(invitee, 'invite-signed-out');
  await invitee.getByRole('link', { name: 'Sign in to accept' }).click();
  await expect(invitee).toHaveURL(/\/sign-in\?next=%2Finvite%2F/);
  await signIn(invitee, inviteeEmail);
  await expect(invitee).toHaveURL(new RegExp(`${new URL(inviteLink).pathname}$`));
  await expect(invitee.getByRole('button', { name: 'Accept invitation' })).toBeVisible();
  await expect(invitee.getByRole('link', { name: 'Open in Oat desktop' })).toHaveAttribute(
    'href',
    /^oat:\/\/invite\/[A-Za-z0-9_-]{32}$/,
  );
  await shot(invitee, 'invite-signed-in');
  await invitee.getByRole('button', { name: 'Accept invitation' }).click();
  await invitee.waitForURL(/\/home$/, { waitUntil: 'load' });
  await expect(invitee.getByTestId('workspace-switcher')).toContainText(teamName);
  // D-36: someone who signs up through an invitation joins that workspace and gets no other one.
  await expect(invitee.getByTestId('workspace-switcher')).toHaveAttribute(
    'data-switchable',
    'false',
  );
  await invitee.getByTestId('workspace-switcher').click();
  await expect(invitee.getByRole('menu')).toBeVisible();
  await expect(invitee.getByTestId('workspace-option')).toHaveCount(1);
  await shot(invitee, 'invitee-switcher');
  await invitee.keyboard.press('Escape');

  // As a member they see the list but can't invite or change roles.
  await invitee.goto('/settings/workspace/members');
  await expect(memberRow(invitee, inviteeEmail)).toContainText('You');
  await expect(invitee.getByRole('button', { name: 'Invite people' })).toHaveCount(0);
  await expect(invitee.getByTestId('member-role-select').filter({ visible: true })).toHaveCount(0);
  await expect(invitee.getByRole('button', { name: /^Remove / })).toHaveCount(0);

  // The owner sees the new member, makes them an admin, then removes them.
  await owner.page.reload();
  await expect(owner.page.getByTestId('invite-row').filter({ visible: true })).toHaveCount(0);
  const row = memberRow(owner.page, inviteeEmail);
  await expect(row.getByTestId('member-role-select').filter({ visible: true })).toHaveText(
    'Member',
  );
  await row.getByTestId('member-role-select').filter({ visible: true }).click();
  await owner.page.getByRole('option', { name: 'Admin' }).click();
  await expect(row.getByTestId('member-role-select').filter({ visible: true })).toHaveText('Admin');
  // The row updates optimistically; the toast confirms the server saved it.
  await expect(owner.page.getByText(/is now admin$/)).toBeVisible();
  await shot(owner.page, 'members-role-changed');

  // The new admin now sees the invite button.
  await invitee.reload();
  await expect(invitee.getByRole('button', { name: 'Invite people' })).toBeVisible();

  await row.getByRole('button', { name: /^Remove / }).click();
  const remove = owner.page.getByTestId('remove-member-dialog');
  await expect(remove).toContainText(inviteeEmail);
  await shot(owner.page, 'remove-member-dialog');
  const removed = owner.page.waitForResponse(
    (response) =>
      response.request().method() === 'DELETE' &&
      /^\/api\/workspaces\/[^/]+\/members\/[^/]+$/.test(new URL(response.url()).pathname),
  );
  await remove.getByRole('button', { name: 'Remove' }).click();
  expect((await removed).ok()).toBe(true);
  await expect(owner.page.getByText(/^Removed /)).toBeVisible();
  await expect(remove).toBeHidden();
  await expect(memberRow(owner.page, inviteeEmail)).toHaveCount(0);
  await expect(owner.page.getByTestId('member-row').filter({ visible: true })).toHaveCount(1);

  // Removed from their only workspace: they can't see the team any more, and are not left without a
  // workspace — one of their own is made on the next visit.
  await invitee.goto('/home');
  await expect(invitee.getByTestId('workspace-switcher')).toContainText('My workspace');
  await expect(invitee.getByTestId('workspace-switcher')).not.toContainText(teamName);
  await expect(invitee.getByTestId('workspace-switcher')).toHaveAttribute(
    'data-switchable',
    'false',
  );
  await invitee.getByTestId('workspace-switcher').click();
  await expect(invitee.getByRole('menu')).toBeVisible();
  await expect(invitee.getByTestId('workspace-option')).toHaveCount(1);

  // The used invite link now says so.
  await invitee.goto(inviteLink);
  await expect(
    invitee.getByRole('heading', { name: 'This invitation was already used' }),
  ).toBeVisible();

  await inviteeContext.close();
  await owner.context.close();
});

test('wrong account, revoked invite, leave and delete', async ({ browser }) => {
  test.setTimeout(120_000);
  const teamName = `Beta ${Math.random().toString(36).slice(2, 6)}`;
  const owner = await newUser(browser, 'owner2');
  await createTeam(owner.page, teamName);

  // Invite someone, then open the link signed in as the owner: wrong account.
  const target = uniqueAddress('target');
  await owner.page.goto('/settings/workspace/members');
  await owner.page.getByRole('button', { name: 'Invite people' }).click();
  await owner.page.getByTestId('invite-dialog').getByLabel('Email').fill(target);
  await owner.page
    .getByTestId('invite-dialog')
    .getByRole('button', { name: 'Send invite' })
    .click();
  await expect(owner.page.getByTestId('invite-row').filter({ visible: true })).toHaveCount(1);
  const link = extractFirstLink(await mailTo(target, /invited you to/))!;
  const other = await owner.context.newPage();
  await other.goto(link);
  await expect(other.getByTestId('invite-wrong-account').filter({ visible: true })).toContainText(
    target,
  );
  await expect(other.getByRole('button', { name: 'Accept invitation' })).toHaveCount(0);
  await shot(other, 'invite-wrong-account');
  // Switching account signs out (a POST from the no-referrer page) and returns to the invite.
  const stranger = await newUser(browser, 'stranger');
  await stranger.page.goto(link);
  const switchAccount = stranger.page.getByRole('button', {
    name: 'Sign in with a different account',
  });
  // A failed sign-out keeps the invite open and says so, instead of bouncing back as the same account.
  await stranger.page.route('**/api/auth/sign-out', (route) => route.fulfill({ status: 503 }));
  await switchAccount.click();
  await expect(stranger.page.getByTestId('invite-card').getByRole('alert')).toHaveText(
    'Couldn’t sign out. Try again.',
  );
  await expect(stranger.page).toHaveURL(link);
  await expect(stranger.page.getByTestId('invite-wrong-account')).toContainText(target);
  await expect(switchAccount).toBeEnabled();
  await stranger.page.unroute('**/api/auth/sign-out');
  await switchAccount.click();
  await stranger.page.waitForURL(/\/sign-in\?next=%2Finvite%2F/);
  await expect(stranger.page.getByLabel('Work email')).toBeVisible();
  await stranger.context.close();

  // Revoke: the link stops working.
  await owner.page
    .getByTestId('invite-row')
    .filter({ visible: true })
    .getByRole('button', { name: 'Revoke' })
    .click();
  await expect(owner.page.getByTestId('invite-row').filter({ visible: true })).toHaveCount(0);
  await expect(owner.page.getByText(/ revoked$/)).toBeVisible();
  await other.reload();
  await expect(other.getByRole('heading', { name: 'This invitation was revoked' })).toBeVisible();
  await other.close();

  // The only owner can't leave from Settings.
  await owner.page.goto('/settings/workspace');
  await expect(owner.page.getByRole('button', { name: 'Leave workspace' })).toBeDisabled();

  // Delete (type the name to confirm): gone from the switcher, back in the workspace made at sign-up.
  await owner.page.getByRole('button', { name: 'Delete workspace' }).click();
  const del = owner.page.getByTestId('delete-workspace-dialog');
  const confirm = del.getByRole('button', { name: 'Delete workspace' });
  await expect(confirm).toBeDisabled();
  await del.getByLabel(/to confirm/).fill(teamName);
  await shot(owner.page, 'delete-workspace-dialog');
  await confirm.click();
  await owner.page.waitForURL(/\/home$/, { waitUntil: 'load' });
  await expect(owner.page.getByTestId('workspace-switcher')).toContainText('My workspace');
  await expect(owner.page.getByTestId('workspace-switcher')).toHaveAttribute(
    'data-switchable',
    'false',
  );
  await owner.page.getByTestId('workspace-switcher').click();
  await expect(owner.page.getByRole('menu')).toBeVisible();
  await expect(owner.page.getByTestId('workspace-option')).toHaveCount(1);
  // The last workspace can't be left, so the menu doesn't offer it.
  await expect(owner.page.getByRole('menuitem', { name: /^Leave / })).toHaveCount(0);
  await owner.page.keyboard.press('Escape');

  // D-36: that workspace is an ordinary one — it has the same settings as any other (rename, members,
  // invitations) — but as the owner's last workspace it can't be left or deleted, and the page says why.
  await owner.page.goto('/settings/workspace');
  await expect(owner.page.getByRole('heading', { level: 1, name: 'General' })).toBeVisible();
  const danger = owner.page.getByTestId('danger-zone').filter({ visible: true });
  await expect(danger.getByRole('button', { name: 'Leave workspace' })).toBeDisabled();
  await expect(danger.getByTestId('delete-workspace')).toBeDisabled();
  await expect(
    danger.getByText('This is your only workspace. Create or join another one first.'),
  ).toHaveCount(2);
  await shot(owner.page, 'settings-last-workspace');

  const renamed = `Solo ${Math.random().toString(36).slice(2, 6)}`;
  await owner.page.getByLabel('Name', { exact: true }).fill(renamed);
  await owner.page.getByRole('button', { name: 'Save changes' }).click();
  await expect(owner.page.getByText('Workspace saved')).toBeVisible();
  await expect(owner.page.getByTestId('workspace-switcher')).toContainText(renamed);

  await owner.page.getByRole('link', { name: 'Members' }).click();
  await expect(owner.page).toHaveURL(/\/settings\/workspace\/members$/);
  await expect(memberRow(owner.page, owner.email)).toContainText('You');
  await owner.page.getByRole('button', { name: 'Invite people' }).click();
  const guest = uniqueAddress('guest');
  await owner.page.getByTestId('invite-dialog').getByLabel('Email').fill(guest);
  await owner.page
    .getByTestId('invite-dialog')
    .getByRole('button', { name: 'Send invite' })
    .click();
  await expect(owner.page.getByTestId('invite-row').filter({ visible: true })).toContainText(guest);
  expect((await mailTo(guest, /invited you to/)).Subject).toContain(renamed);

  // D-36: an invited newcomer who signs up on their own (not through the link) gets no workspace yet —
  // opening Oat takes them to the join screen, which shows the invitation. Declining it leaves them with
  // nothing to choose from, so they get a workspace of their own.
  const guestContext = await browser.newContext({ storageState: SIGNED_OUT });
  const guestPage = hydrationAware(await guestContext.newPage());
  await guestPage.goto('/sign-in');
  await signIn(guestPage, guest);
  await guestPage.waitForURL(/\/join$/);
  await expect(
    guestPage.getByRole('heading', { level: 1, name: 'Join a workspace' }),
  ).toBeVisible();
  await expect(guestPage.getByTestId('join-choice')).toContainText(renamed);
  await guestPage.goto('/home');
  await guestPage.waitForURL(/\/join$/);
  await guestPage.getByRole('button', { name: `Decline the invitation to ${renamed}` }).click();
  await guestPage.waitForURL(/\/home$/);
  await expect(guestPage.getByTestId('workspace-switcher')).toContainText('My workspace');
  await expect(guestPage.getByTestId('workspace-switcher')).toHaveAttribute(
    'data-switchable',
    'false',
  );
  await guestPage.getByTestId('workspace-switcher').click();
  await expect(guestPage.getByRole('menu')).toBeVisible();
  await expect(guestPage.getByTestId('workspace-option')).toHaveCount(1);
  await guestContext.close();

  await owner.context.close();
});

test('switching workspaces from an open note flushes edits and routes Home', async ({
  browser,
}) => {
  const { context, page } = await newUser(browser, 'switch-note');
  try {
    const secondName = `Second ${Math.random().toString(36).slice(2, 6)}`;
    await createTeam(page, secondName);

    const switcher = page.getByTestId('workspace-switcher');
    await switcher.click();
    await page.getByTestId('workspace-option').filter({ hasText: 'My workspace' }).click();
    await expect(switcher).toContainText('My workspace');
    await expect(switcher).not.toHaveAttribute('aria-busy');

    await page.getByRole('button', { name: 'Add to Private' }).click();
    await page.getByRole('menuitem', { name: 'New page' }).click();
    await page.waitForURL(/\/d\//);
    const title = page.getByTestId('document-title');
    await expect(title).toBeFocused();
    await page.keyboard.type('Draft before switch');

    // Switch immediately before the autosave debounce fires: draft protection flushes, then routes Home.
    await switcher.click();
    await page.getByTestId('workspace-option').filter({ hasText: secondName }).click();
    await expect(page).toHaveURL(/\/home$/);
    await expect(switcher).toContainText(secondName);
    await expect(switcher).not.toHaveAttribute('aria-busy');
    await expect(page.getByTestId('document-title')).toHaveCount(0);

    // Switch back to verify the pending title edit was saved before leaving.
    await switcher.click();
    await page.getByTestId('workspace-option').filter({ hasText: 'My workspace' }).click();
    await expect(switcher).toContainText('My workspace');
    await expect(switcher).not.toHaveAttribute('aria-busy');
    await expect(
      page.getByTestId('page-tree').getByRole('link', { name: 'Draft before switch' }),
    ).toBeVisible();
  } finally {
    await context.close();
  }
});

test('filters many workspaces without burying menu actions', async ({ browser }) => {
  const { context, email, page } = await newUser(browser, 'switcher-scale');
  try {
    const port = new URL(page.url()).port;
    const db = createDb(readFileSync(databaseUrlFile(port), 'utf8').trim(), { max: 1 });
    try {
      const [account] = await db.select({ id: user.id }).from(user).where(eq(user.email, email));
      expect(account).toBeDefined();
      const teams = Array.from({ length: 60 }, (_, index) => {
        const id = newId();
        return {
          id,
          name: index === 59 ? 'Workspace Platform' : `Product Team ${index + 1}`,
          slug: `team-${id}`,
          createdBy: account!.id,
        };
      });
      await db.transaction(async (tx) => {
        await tx.insert(workspace).values(teams);
        await tx
          .insert(membership)
          .values(teams.map(({ id }) => ({ workspaceId: id, userId: account!.id })));
      });
    } finally {
      await db.$client.end();
    }

    await page.reload();
    const trigger = page.getByTestId('workspace-switcher');
    await trigger.press('Enter');
    const filter = page.getByRole('searchbox', { name: 'Filter workspaces' });
    const list = page.getByTestId('workspace-list');
    const create = page.getByRole('menuitem', { name: 'Create workspace' });
    await expect(filter).toBeFocused();
    await expect(list.getByTestId('workspace-option')).toHaveCount(61);
    await expect(create).toBeInViewport({ ratio: 1 });
    const target = list.getByRole('menuitem', { name: 'Workspace Platform' });
    await expect(target).not.toBeInViewport();
    await list.evaluate((element) => {
      element.scrollTop = element.scrollHeight;
    });
    await expect(target).toBeInViewport({ ratio: 1 });
    await expect(create).toBeInViewport({ ratio: 1 });

    await filter.pressSequentially('no such workspace');
    await expect(list.getByText('No matching workspaces')).toBeVisible();
    await expect(filter).not.toHaveAttribute('aria-activedescendant');
    await filter.press('Enter');
    await expect(filter).toBeFocused();
    await expect(filter).not.toHaveAttribute('aria-activedescendant');
    await expect(page.getByTestId('create-workspace-dialog')).toBeHidden();
    await expect(page.getByRole('menuitem', { name: 'Sign out' })).toBeVisible();
    await filter.press('Escape');
    await expect(filter).toBeHidden();
    await expect(trigger).toBeFocused();

    await trigger.press('Enter');
    await expect(filter).toHaveValue('');
    await filter.press('Tab');
    await expect(filter).toBeHidden();
    await trigger.press('Enter');
    await filter.press('Shift+Tab');
    await expect(filter).toBeHidden();
    await expect(trigger).toBeFocused();

    await trigger.press('Enter');
    await filter.pressSequentially('PlatFORM');
    await expect(list.getByTestId('workspace-option')).toHaveCount(1);
    await filter.press('ArrowDown');
    await expect(target).toHaveAttribute('data-highlighted', '');
    await filter.press('Enter');
    await expect(trigger).toContainText('Workspace Platform');
    await expect(trigger).not.toHaveAttribute('aria-busy');
    await expect(page).toHaveURL(/\/home$/);

    await trigger.press('Enter');
    await expect(filter).toBeFocused();
    await filter.pressSequentially('no such workspace');
    await expect(list.getByText('No matching workspaces')).toBeVisible();
    await filter.press('ArrowDown');
    await expect(create).toHaveAttribute('data-highlighted', '');
    await filter.press('Enter');
    await expect(page.getByTestId('create-workspace-dialog')).toBeVisible();
  } finally {
    await context.close();
  }
});

test('reopening an accepted invite offers Open workspace only to the signed-in member', async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const suffix = Math.random().toString(36).slice(2, 6);
  const teamName = `Gamma ${suffix}`;
  const otherTeam = `Delta ${suffix}`;
  const owner = await newUser(browser, 'owner-reopen');
  const inviteeContext = await browser.newContext({ storageState: SIGNED_OUT });
  const signedOutContext = await browser.newContext({ storageState: SIGNED_OUT });
  try {
    await createTeam(owner.page, teamName);

    const inviteeEmail = uniqueAddress('invitee-reopen');
    await owner.page.goto('/settings/workspace/members');
    await owner.page.getByRole('button', { name: 'Invite people' }).click();
    const dialog = owner.page.getByTestId('invite-dialog');
    await dialog.getByLabel('Email').fill(inviteeEmail);
    await dialog.getByRole('button', { name: 'Send invite' }).click();
    await expect(dialog).toBeHidden();

    const inviteLink = extractFirstLink(await mailTo(inviteeEmail, /invited you to .* on Oat$/))!;

    const invitee = hydrationAware(await inviteeContext.newPage());
    await invitee.goto(inviteLink);
    await invitee.getByRole('link', { name: 'Sign in to accept' }).click();
    await signIn(invitee, inviteeEmail);
    await invitee.getByRole('button', { name: 'Accept invitation' }).click();
    await invitee.waitForURL(/\/home$/, { waitUntil: 'load' });
    await expect(invitee.getByTestId('workspace-switcher')).toContainText(teamName);

    // Switch the invitee into another workspace so Open workspace proves active-workspace switching.
    await createTeam(invitee, otherTeam);
    await expect(invitee.getByTestId('workspace-switcher')).toContainText(otherTeam);

    // Signed-in matching member sees already-joined notice and Open workspace.
    await invitee.goto(inviteLink);
    await expect(
      invitee.getByRole('heading', { level: 1, name: `You’re already in ${teamName}` }),
    ).toBeVisible();
    await expect(invitee.getByTestId('invite-notice')).toContainText(
      `This invitation was already accepted. You’re signed in as ${inviteeEmail}.`,
    );
    await expect(invitee.getByRole('button', { name: 'Go to Oat' })).toHaveCount(0);
    await invitee.getByRole('button', { name: 'Open workspace' }).click();
    await invitee.waitForURL(/\/home$/, { waitUntil: 'load' });
    await expect(invitee.getByTestId('workspace-switcher')).toContainText(teamName);

    // Regression: signed-out viewer still gets the used-invite notice without Open workspace.
    const signedOut = await signedOutContext.newPage();
    await signedOut.goto(inviteLink);
    await expect(
      signedOut.getByRole('heading', { level: 1, name: 'This invitation was already used' }),
    ).toBeVisible();
    await expect(signedOut.getByTestId('invite-notice')).toContainText(
      `Sign in as ${inviteeEmail} to open ${teamName}.`,
    );
    await expect(signedOut.getByRole('link', { name: 'Go to Oat' })).toBeVisible();
    await expect(signedOut.getByRole('button', { name: 'Open workspace' })).toHaveCount(0);

    // Regression: another signed-in account still gets the used-invite notice without Open workspace.
    await owner.page.goto(inviteLink);
    await expect(
      owner.page.getByRole('heading', { level: 1, name: 'This invitation was already used' }),
    ).toBeVisible();
    await expect(owner.page.getByTestId('invite-notice')).toContainText(
      `Sign in as ${inviteeEmail} to open ${teamName}.`,
    );
    await expect(owner.page.getByRole('button', { name: 'Go to Oat' })).toBeVisible();
    await expect(owner.page.getByRole('button', { name: 'Open workspace' })).toHaveCount(0);
  } finally {
    await signedOutContext.close();
    await inviteeContext.close();
    await owner.context.close();
  }
});

test('General Settings skips pending invites and Members paginates and searches them', async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const teamName = `Paged ${Math.random().toString(36).slice(2, 6)}`;
  const owner = await newUser(browser, 'paged-owner');
  try {
    await createTeam(owner.page, teamName);
    const listRes = await owner.page.request.get('/api/workspaces');
    const listBody = (await listRes.json()) as { activeWorkspaceId: string };
    const workspaceId = listBody.activeWorkspaceId;

    const db = createDb(
      readFileSync(databaseUrlFile(new URL(owner.page.url()).port), 'utf8').trim(),
      {
        max: 1,
      },
    );
    try {
      const [ownerRow] = await db
        .select({ id: user.id })
        .from(user)
        .where(eq(user.email, owner.email));
      const base = Date.now() - 60_000;
      const expiresAt = new Date(Date.now() + 7 * 86_400_000);
      await db.insert(invite).values(
        Array.from({ length: 30 }, (_, i) => ({
          id: newId(),
          workspaceId,
          email: `paged-invite-${String(i + 1).padStart(3, '0')}@example.test`,
          role: 'member' as const,
          status: 'pending' as const,
          token: `tok-e2e-${workspaceId.slice(0, 6)}-${i}-${Math.random().toString(36).slice(2, 8)}`,
          inviterId: ownerRow!.id,
          expiresAt,
          createdAt: new Date(base + i * 1_000),
        })),
      );
    } finally {
      await db.$client.end();
    }

    const inviteRequests: string[] = [];
    let workspacePayloadHasInvites = false;
    owner.page.on('response', async (response) => {
      const pathname = new URL(response.url()).pathname;
      if (pathname === `/api/workspaces/${workspaceId}/invites`) {
        inviteRequests.push(response.url());
      }
      if (pathname === `/api/workspaces/${workspaceId}` && response.request().method() === 'GET') {
        try {
          const json = (await response.json()) as Record<string, unknown>;
          if ('invites' in json) workspacePayloadHasInvites = true;
        } catch {
          // ignore
        }
      }
    });

    // General Settings loads workspace settings without downloading pending invites.
    await owner.page.goto('/settings/workspace');
    await expect(owner.page.getByLabel('Name')).toHaveValue(teamName);
    expect(inviteRequests).toHaveLength(0);
    expect(workspacePayloadHasInvites).toBe(false);

    // Members loads only the first bounded page (25 of 30) and supports Load more.
    await owner.page.goto('/settings/workspace/members');
    await expect(owner.page.getByTestId('invite-row').filter({ visible: true })).toHaveCount(25);
    await expect(owner.page.getByTestId('invite-count')).toHaveText('Showing 25 of 30');
    await owner.page.getByTestId('invite-load-more').click();
    await expect(owner.page.getByTestId('invite-row').filter({ visible: true })).toHaveCount(30);
    await expect(owner.page.getByTestId('invite-load-more')).toHaveCount(0);

    // Searching narrows the list server-side, and revoking removes the matched invite.
    const search = owner.page.getByTestId('invite-search');
    await search.fill('paged-invite-003');
    await expect(owner.page.getByTestId('invite-row').filter({ visible: true })).toHaveCount(1);
    await expect(owner.page.getByTestId('invite-row').first()).toContainText(
      'paged-invite-003@example.test',
    );
    await owner.page
      .getByTestId('invite-row')
      .first()
      .getByRole('button', { name: 'Revoke' })
      .click();
    await expect(owner.page.getByText(/No pending invites match/)).toBeVisible();
  } finally {
    await owner.context.close();
  }
});
