import { fileURLToPath } from 'node:url';
import { writeFile } from 'node:fs/promises';

import { SIGNED_OUT, signInWithMagicLink, uniqueAddress } from './auth-helpers';
import { apiCreateDocument, apiUpdateDocument } from './docs-helpers';
import { expect, hydrationAware, test } from './fixtures';

const audio = fileURLToPath(new URL('../../../fixtures/audio/standup-short.wav', import.meta.url));
test.use({
  storageState: SIGNED_OUT,
  viewport: { width: 1440, height: 1000 },
  permissions: ['microphone'],
  launchOptions: {
    args: [
      '--use-fake-ui-for-media-stream',
      '--use-fake-device-for-media-stream',
      `--use-file-for-fake-audio-capture=${audio}`,
    ],
  },
});

test('microphone denial and Retry stay visible while deep in a note', async ({ page, baseURL }) => {
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = async () => {
      const root = document.documentElement;
      root.dataset.micAttempts = String(Number(root.dataset.micAttempts ?? 0) + 1);
      throw new DOMException('Microphone access denied', 'NotAllowedError');
    };
  });
  await page.goto('/sign-in');
  await signInWithMagicLink(page, uniqueAddress('denied-mic'), baseURL!);
  const doc = await apiCreateDocument(page, { title: 'Long meeting', kind: 'meeting' });
  const saved = await apiUpdateDocument(page, doc.id, {
    baseVersion: doc.version,
    contentJson: {
      type: 'doc',
      content: Array.from({ length: 120 }, (_, i) => ({
        type: 'paragraph',
        content: [{ type: 'text', text: `Long note line ${i}` }],
      })),
    },
  });
  expect(saved.ok()).toBe(true);
  await page.goto(`/d/${doc.id}`);
  await page.getByText('Long note line 119', { exact: true }).scrollIntoViewIfNeeded();
  await expect(page.getByTestId('document-title')).not.toBeInViewport();
  await page.getByRole('button', { name: 'Record', exact: true }).click();
  await page.getByRole('button', { name: 'Mic only', exact: true }).click();
  const feedback = page.getByRole('alert').filter({ hasText: 'Recording needs attention' });
  await expect(feedback).toContainText('Microphone access is blocked.');
  await expect(feedback).toContainText(
    'Allow it for this site in your browser settings, and for your browser in your system settings, then retry.',
  );
  await expect(feedback).toBeInViewport();
  const retry = feedback.getByRole('button', { name: 'Retry', exact: true });
  await expect(retry).toBeInViewport();
  await retry.click();
  await expect(page.locator('html')).toHaveAttribute('data-mic-attempts', '2');
  await expect(retry).toBeInViewport();
  await expect(page.getByTestId('transcript-panel')).toHaveCount(0);
});

test('stopping after the microphone disconnects saves the captured recording', async ({
  page,
  baseURL,
}) => {
  await page.addInitScript(() => {
    const getUserMedia = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = async (constraints) => {
      const stream = await getUserMedia(constraints);
      window.addEventListener(
        'disconnect-microphone',
        () => {
          for (const track of stream.getAudioTracks()) {
            track.stop();
            track.dispatchEvent(new Event('ended'));
          }
        },
        { once: true },
      );
      return stream;
    };
  });
  await page.goto('/sign-in');
  await signInWithMagicLink(page, uniqueAddress('interrupted-mic'), baseURL!);
  const doc = await apiCreateDocument(page, { title: 'Browser standup', kind: 'meeting' });
  await page.goto(`/d/${doc.id}`);
  await page.getByRole('button', { name: 'Record', exact: true }).click();
  await page.getByRole('button', { name: 'Mic only', exact: true }).click();
  await page.getByTestId('transcript-toggle').click();
  await expect(page.getByTestId('transcript-segment').first()).toBeVisible({ timeout: 30000 });
  await page.evaluate(() => window.dispatchEvent(new Event('disconnect-microphone')));

  const feedback = page.getByRole('alert').filter({ hasText: 'Recording needs attention' });
  await expect(feedback).toContainText('The microphone stopped.');
  if (process.env.E2E_MIC_DISCONNECT_SCREENSHOT) {
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({
      path: process.env.E2E_MIC_DISCONNECT_SCREENSHOT,
      style: 'nextjs-portal { display: none !important; }',
    });
  }
  const stopAndSave = feedback.getByRole('button', { name: 'Stop and save', exact: true });
  await expect(stopAndSave).toBeVisible();
  await expect(feedback.getByRole('button', { name: 'Retry', exact: true })).toHaveCount(0);
  const footer = page.getByTestId('transcript-panel').locator('footer');
  await expect(footer.getByRole('button', { name: 'Stop recording', exact: true })).toBeVisible();
  await stopAndSave.click();

  await expect(feedback).toHaveCount(0);
  await expect(page.getByTestId('playback')).toBeVisible();
  const segments = page.getByTestId('transcript-segment');
  const savedText = await segments.allTextContents();
  expect(savedText.length).toBeGreaterThan(0);
  await page.reload();
  await expect(segments).toHaveText(savedText);
  await page.getByTestId('playback-toggle').click();
  await expect
    .poll(() =>
      page.getByTestId('playback-audio').evaluate((audio: HTMLAudioElement) => audio.currentTime),
    )
    .toBeGreaterThan(0.25);
});

test('a force-closed recording tab can be reopened, but a live device still blocks', async ({
  browser,
  page,
  baseURL,
}, testInfo) => {
  await page.goto('/sign-in');
  await signInWithMagicLink(page, uniqueAddress('lost-recording-tab'), baseURL!);
  const doc = await apiCreateDocument(page, {
    title: 'Browser tab closed while recording',
    kind: 'meeting',
  });
  const url = `/d/${doc.id}`;
  const meetingUrl = `/api/documents/${doc.id}/meeting`;
  const startMic = async (target: typeof page) => {
    await target.getByRole('button', { name: 'Record', exact: true }).click();
    await target.getByRole('button', { name: 'Mic only', exact: true }).click();
  };
  const recordingStatus = (target: typeof page) => target.getByTestId('web-recording');
  const screenshot = async (target: typeof page, name: string) => {
    await target.evaluate(() => document.fonts.ready);
    const path = testInfo.outputPath(`${name}.png`);
    await target.screenshot({ path, style: 'nextjs-portal { display: none !important; }' });
    await testInfo.attach(name, { path, contentType: 'image/png' });
  };
  await page.goto(url);
  await startMic(page);
  await expect(recordingStatus(page)).toHaveAttribute('data-status', 'recording');
  await expect
    .poll(async () => (await (await page.request.get(meetingUrl)).json()).startedAt)
    .toEqual(expect.any(String));
  const first = await (await page.request.get(meetingUrl)).json();
  expect(first.endedAt).toBeNull();

  const sameBrowser = page.context();
  const secondDevice = await browser.newContext({
    baseURL,
    permissions: ['microphone'],
    storageState: { cookies: await sameBrowser.cookies(), origins: [] },
  });
  try {
    const remote = await secondDevice.newPage();
    await remote.goto(url);
    await expect(remote.getByText('Live', { exact: true })).toBeVisible();
    await startMic(remote);
    await expect(
      remote.getByRole('alert').filter({ hasText: 'Recording needs attention' }),
    ).toContainText('This note is being recorded on another device');
    await screenshot(remote, 'healthy-second-device-blocked');
  } finally {
    await secondDevice.close();
  }

  await page.close({ runBeforeUnload: false });
  const reopened = await sameBrowser.newPage();
  await reopened.goto(url);
  expect(await (await reopened.request.get(meetingUrl)).json()).toMatchObject({
    startedAt: first.startedAt,
    endedAt: null,
  });
  expect(
    await reopened.evaluate(
      async (id) =>
        (await navigator.locks.query()).held?.some((lock) => lock.name === `oat-recording:${id}`),
      first.meetingId,
    ),
  ).toBe(false);
  await expect.soft(reopened.getByText('Live', { exact: true })).toBeHidden({ timeout: 5000 });
  await screenshot(reopened, 'reopened-before-retry');

  await reopened.route('**/api/sync/push', (route) => route.fulfill({ status: 503 }));
  const failedPush = reopened.waitForResponse(
    (response) => response.url().endsWith('/api/sync/push') && response.status() === 503,
  );
  await startMic(reopened);
  await expect(recordingStatus(reopened)).toHaveAttribute('data-status', 'recording');
  await failedPush;
  await reopened.close({ runBeforeUnload: false });

  const retried = await sameBrowser.newPage();
  await retried.goto(url);
  expect(await (await retried.request.get(meetingUrl)).json()).toMatchObject({
    startedAt: first.startedAt,
    endedAt: null,
  });
  await expect.soft(retried.getByText('Live', { exact: true })).toBeHidden({ timeout: 5000 });
  await startMic(retried);
  try {
    await expect(recordingStatus(retried)).toHaveAttribute('data-status', 'recording', {
      timeout: 5000,
    });
  } finally {
    await screenshot(retried, 'reopened-after-retry');
  }
  await expect
    .poll(async () => (await (await retried.request.get(meetingUrl)).json()).startedAt)
    .not.toBe(first.startedAt);
  await retried.getByRole('button', { name: 'Stop recording', exact: true }).click();
  await expect
    .poll(async () => await (await retried.request.get(meetingUrl)).json())
    .toMatchObject({ meetingId: first.meetingId, endedAt: expect.any(String) });
});

test('a rejected Pause still shows recording and allows Stop to save it', async ({
  page,
  baseURL,
}) => {
  await page.addInitScript(() => {
    const suspend = AudioContext.prototype.suspend;
    AudioContext.prototype.suspend = async function (this: AudioContext) {
      const probe = document.documentElement.dataset;
      if (!probe.pauseContext) {
        probe.pauseContext = this.state;
        throw new DOMException('Injected Pause failure', 'InvalidStateError');
      }
      return suspend.call(this);
    };
    const close = AudioContext.prototype.close;
    AudioContext.prototype.close = async function (this: AudioContext) {
      await close.call(this);
      document.documentElement.dataset.pauseContext = this.state;
    };
    window.AudioWorkletNode = class extends AudioWorkletNode {
      constructor(...args: ConstructorParameters<typeof AudioWorkletNode>) {
        super(...args);
        this.port.addEventListener('message', () => {
          const probe = document.documentElement.dataset;
          probe.pcmFrames = String(Number(probe.pcmFrames ?? 0) + 1);
        });
      }
    };
    const write = FileSystemWritableFileStream.prototype.write;
    FileSystemWritableFileStream.prototype.write = async function (
      this: FileSystemWritableFileStream,
      data,
    ) {
      await write.call(this, data);
      if (data instanceof Blob) {
        const probe = document.documentElement.dataset;
        probe.archivedBytes = String(Number(probe.archivedBytes ?? 0) + data.size);
      }
    };
    const send = WebSocket.prototype.send;
    WebSocket.prototype.send = function (this: WebSocket, data) {
      send.call(this, data);
      if (data instanceof Uint8Array) {
        const probe = document.documentElement.dataset;
        probe.sentFrames = String(Number(probe.sentFrames ?? 0) + 1);
      }
    };
  });
  const probe = () =>
    page.evaluate(() => {
      const { pcmFrames, archivedBytes, sentFrames } = document.documentElement.dataset;
      return {
        pcmFrames: Number(pcmFrames ?? 0),
        archivedBytes: Number(archivedBytes ?? 0),
        sentFrames: Number(sentFrames ?? 0),
      };
    });
  await page.goto('/sign-in');
  await signInWithMagicLink(page, uniqueAddress('rejected-pause'), baseURL!);
  const doc = await apiCreateDocument(page, { title: 'Browser standup', kind: 'meeting' });
  await page.goto(`/d/${doc.id}`);
  await page.getByRole('button', { name: 'Record', exact: true }).click();
  await page.getByRole('button', { name: 'Mic only', exact: true }).click();
  const controls = page.getByTestId('web-recording');
  await expect.poll(async () => (await probe()).sentFrames).toBeGreaterThan(0);
  await controls.getByRole('button', { name: 'Pause', exact: true }).click();
  const feedback = page.getByRole('alert').filter({ hasText: 'Recording needs attention' });
  await expect(feedback).toContainText(
    'Could not pause recording. Audio capture may still be active.',
  );
  await expect(page.locator('html')).toHaveAttribute('data-pause-context', 'running');
  const before = await probe();
  await expect
    .poll(async () => (await probe()).archivedBytes)
    .toBeGreaterThan(before.archivedBytes);
  const after = await probe();
  expect(after.pcmFrames - before.pcmFrames, 'PCM frames after rejected Pause').toBeGreaterThan(0);
  expect
    .soft(after.sentFrames - before.sentFrames, 'STT frames after rejected Pause')
    .toBeGreaterThan(0);
  expect.soft(await controls.getAttribute('data-status')).toBe('recording');
  expect.soft(await controls.getByRole('button', { name: 'Pause', exact: true }).count()).toBe(1);
  await feedback.getByRole('button', { name: 'Stop and save', exact: true }).click();
  await expect(page.locator('html')).toHaveAttribute('data-pause-context', 'closed');
  await expect(controls).toHaveCount(0);
  await expect(feedback).toHaveCount(0);
  await page.getByTestId('transcript-toggle').click();
  await expect(page.getByTestId('playback')).toBeVisible();
  await page.getByTestId('playback-toggle').click();
  await expect
    .poll(() =>
      page.getByTestId('playback-audio').evaluate((audio: HTMLAudioElement) => audio.currentTime),
    )
    .toBeGreaterThan(0.25);
});

test('browser mic recording streams to mock STT and persists through cookie-authenticated sync', async ({
  browser,
  page,
  baseURL,
}) => {
  let syncConnections = 0;
  page.on('request', (request) => {
    if (new URL(request.url()).pathname === '/api/sync/events') syncConnections++;
  });
  const providerResults: { start: number; duration: number; is_final: boolean; text: string }[] =
    [];
  page.on('websocket', (socket) =>
    socket.on('framereceived', (event) => {
      try {
        const message = JSON.parse(String(event.payload));
        if (message.type === 'transcript-partial') {
          providerResults.push({
            start: message.startSecond ?? 0,
            duration: message.durationInSeconds ?? 0,
            is_final: false,
            text: message.text,
          });
        } else if (
          message.type === 'raw' &&
          message.rawValue?.message_type === 'committed_transcript_with_timestamps'
        ) {
          const { text, words } = message.rawValue;
          const start = words[0]?.start ?? 0;
          providerResults.push({
            start,
            duration: (words.at(-1)?.end ?? start) - start,
            is_final: true,
            text,
          });
        }
      } catch {
        /* Binary PCM is not a provider result. */
      }
    }),
  );
  await page.goto('/sign-in');
  await signInWithMagicLink(page, uniqueAddress('web-recording'), baseURL!);
  const doc = await apiCreateDocument(page, { title: 'Browser standup', kind: 'meeting' });
  await page.goto(`/d/${doc.id}`);
  await expect(page.locator('html')).toHaveAttribute('data-sync-live', '');
  const connectionsBeforeStart = syncConnections;
  const group = page.getByRole('group', { name: 'Transcript and recording controls' });
  await expect(group.getByTestId('transcript-toggle')).toHaveCSS('border-end-end-radius', '0px');
  const record = group.getByRole('button', { name: 'Record', exact: true });
  await expect(record).toHaveCSS('border-inline-start-width', '0px');
  expect(
    await group
      .getByTestId('transcript-toggle')
      .evaluate((node) => parseFloat(getComputedStyle(node).borderStartStartRadius)),
  ).toBeGreaterThanOrEqual(20);
  expect(
    await record.evaluate((node) => parseFloat(getComputedStyle(node).borderStartEndRadius)),
  ).toBeGreaterThanOrEqual(20);
  await page.getByRole('button', { name: 'Record', exact: true }).click();
  const pushed = page.waitForResponse(
    (response) => response.url().endsWith('/api/sync/push') && response.ok(),
  );
  await page.getByRole('button', { name: 'Mic only', exact: true }).click();
  await expect(page.getByTestId('web-recording')).toHaveAttribute('data-status', 'recording');
  await expect(page.getByTestId('note-bottom-bar').getByTestId('web-recording')).toBeVisible();
  await expect(group.getByLabel('Recorded time')).toHaveCount(0);
  await expect(group.getByRole('button')).toHaveCount(3);
  await expect(group.getByRole('button', { name: 'Stop recording', exact: true })).toBeVisible();
  await expect(group.getByRole('button', { name: 'Pause', exact: true })).toHaveCSS(
    'border-inline-start-width',
    '0px',
  );
  const waveformBar = group.getByTestId('transcript-toggle').locator('svg path').first();
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await expect(waveformBar).toHaveCSS('animation-name', 'transcript-waveform');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(waveformBar).toHaveCSS('animation-name', 'none');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  const response = await pushed;
  const headers = await response.request().allHeaders();
  expect(headers['origin']).toBe(baseURL);
  expect(Boolean(headers['cookie'])).toBe(true);
  expect(headers['authorization']).toBeUndefined();
  const heldBefore = await page.evaluate(async () =>
    (await navigator.locks.query()).held?.map((lock) => lock.name),
  );
  expect(heldBefore?.filter((name) => name?.startsWith('oat-recording:'))).toHaveLength(2);
  expect(syncConnections).toBe(connectionsBeforeStart);
  const otherTab = await page.context().newPage();
  await otherTab.goto(`/d/${doc.id}`);
  await otherTab.getByRole('button', { name: 'Record', exact: true }).click();
  await otherTab.getByRole('button', { name: 'Mic only', exact: true }).click();
  await expect(
    otherTab.getByRole('alert').filter({ hasText: 'Recording needs attention' }),
  ).toContainText('This note is already being recorded in another tab');
  await otherTab.close();
  await page.bringToFront();
  await expect(page.locator('html')).toHaveAttribute('data-sync-live', '');
  const connectionsAfterTabSwitch = syncConnections;
  await expect(page.getByTestId('web-recording')).toHaveAttribute('data-status', 'recording');
  await expect(page.getByTestId('transcript-panel')).toHaveCount(0);
  const collapsed = (await group.boundingBox())!;
  await page.getByTestId('transcript-toggle').click();
  await expect(page.getByTestId('note-dock-row')).toBeHidden();
  await expect
    .poll(async () => {
      const { x, y, height } = (await group.boundingBox())!;
      return { x, y, height };
    })
    .toEqual({ x: collapsed.x, y: collapsed.y, height: collapsed.height });
  await expect(group.getByRole('button', { name: 'Stop recording', exact: true })).toHaveCount(0);
  const transcriptPanel = page.getByTestId('transcript-panel');
  const footer = transcriptPanel.locator('footer');
  await expect(footer.getByRole('button', { name: 'Pause', exact: true })).toBeVisible();
  await expect(footer.getByRole('button')).toHaveCount(3);
  await expect(footer).not.toContainText(/Browser microphone|Live|Paused/);
  await expect(transcriptPanel.getByTestId('transcript-empty')).toHaveCount(0);
  await expect(page.getByTestId('transcript-segment').first()).toBeVisible({ timeout: 30000 });
  await expect(page.getByTestId('recording-sync')).toHaveCount(0);
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  await expect(page.getByTestId('web-recording')).toHaveAttribute('data-status', 'paused');
  await expect(group.getByRole('button')).toHaveCount(2);
  await expect(waveformBar).toHaveCSS('animation-name', 'none');
  await page.getByRole('button', { name: 'Resume', exact: true }).click();
  await expect(page.getByTestId('web-recording')).toHaveAttribute('data-status', 'recording');
  if (process.env.E2E_RECORDING_SCREENSHOT) {
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({
      path: process.env.E2E_RECORDING_SCREENSHOT,
      style: 'nextjs-portal { display: none !important; }',
    });
  }
  await page.getByRole('link', { name: 'Oat', exact: true }).click();
  await expect(page.getByRole('link', { name: 'Open recording note' })).toBeVisible();
  await expect(page.getByTestId('web-recording')).toHaveAttribute('data-status', 'recording');
  await expect
    .poll(async () => {
      const clock = (await page.getByTestId('web-recording').innerText()).match(/(\d+):(\d{2})/);
      return clock ? Number(clock[1]) * 60 + Number(clock[2]) : 0;
    })
    .toBeGreaterThanOrEqual(4);
  await page.getByRole('link', { name: 'Open recording note' }).click();
  await expect(page).toHaveURL(new RegExp(`/d/${doc.id}$`));
  await page
    .getByTestId('transcript-panel')
    .locator('footer')
    .getByRole('button', { name: 'Stop recording', exact: true })
    .click();
  await expect(page.getByTestId('web-recording')).toHaveCount(0, { timeout: 30000 });
  await expect(page.getByTestId('playback')).toBeVisible();
  const persisted = await page.getByTestId('transcript-segment').count();
  const words = await page.getByTestId('transcript-segment').allTextContents();
  expect(persisted).toBeGreaterThan(0);
  expect(syncConnections).toBe(connectionsAfterTabSwitch);
  await page.reload();
  await expect(page.getByTestId('transcript-segment')).toHaveCount(persisted);
  await expect(page.getByTestId('transcript-segment')).toHaveText(words);
  await expect(page.getByRole('button', { name: 'Record', exact: true })).toHaveCount(0);
  await expect(page.getByTestId('playback')).toHaveAttribute('data-state', 'paused');
  await test.step('the same transcript explains missing audio in a fresh browser', async () => {
    const otherBrowser = await browser.newContext({
      baseURL,
      viewport: page.viewportSize(),
      storageState: { cookies: await page.context().cookies(), origins: [] },
    });
    try {
      const otherPage = hydrationAware(await otherBrowser.newPage());
      await otherPage.goto(`/d/${doc.id}`);
      await otherPage.getByTestId('transcript-toggle').click();
      const panel = otherPage.getByTestId('transcript-panel');
      const playback = panel.getByRole('region', { name: 'Audio playback' });
      const missingAudio = 'Audio isn’t available in this browser';
      await expect(panel.getByTestId('transcript-segment')).toHaveText(words);
      await expect(playback.getByText(missingAudio, { exact: true })).toBeVisible();
      await expect(playback).toContainText('Audio stays on the device that recorded it.');
      await expect(panel.getByTestId('playback-toggle')).toHaveCount(0);
      const screenshots = process.env.E2E_LOCAL_AUDIO_SCREENSHOTS;
      if (screenshots) {
        for (const theme of ['light', 'dark'] as const) {
          await otherPage.emulateMedia({ colorScheme: theme });
          const html = otherPage.locator('html');
          if (theme === 'dark') await expect(html).toHaveClass(/\bdark\b/);
          else await expect(html).not.toHaveClass(/\bdark\b/);
          await otherPage.mouse.move(0, 0);
          await panel.screenshot({
            path: `${screenshots}-${theme}.png`,
            animations: 'disabled',
            style:
              'nextjs-portal { display: none !important; } *, *::before, *::after { transition: none !important; }',
          });
        }
      }

      await otherPage.addInitScript(() => {
        const storage = navigator.storage;
        const getDirectory = storage.getDirectory.bind(storage);
        const read = new Promise<FileSystemDirectoryHandle>((_, reject) => {
          window.addEventListener(
            'fail-local-audio-read',
            () => {
              storage.getDirectory = getDirectory;
              reject(new Error('Read failed'));
            },
            { once: true },
          );
        });
        storage.getDirectory = () => read;
      });
      await otherPage.reload();
      await expect(playback.getByText('Loading audio…')).toBeVisible();
      await otherPage.evaluate(() => window.dispatchEvent(new Event('fail-local-audio-read')));
      await expect(playback.getByText('Couldn’t load the audio')).toBeVisible();
      await playback.getByRole('button', { name: 'Retry', exact: true }).click();
      await expect(playback.getByText(missingAudio, { exact: true })).toBeVisible();

      const unrecorded = await apiCreateDocument(otherPage, {
        title: 'Unrecorded note',
        kind: 'meeting',
      });
      const participant = await otherPage.request.post(
        `/api/documents/${unrecorded.id}/participants`,
        {
          headers: { origin: new URL(otherPage.url()).origin },
          data: { name: 'Taylor', email: null },
        },
      );
      expect(participant.status()).toBe(201);
      await otherPage.goto(`/d/${unrecorded.id}`);
      await expect(panel.getByTestId('transcript-empty')).toBeVisible();
      await expect(playback).toHaveCount(0);
    } finally {
      await otherBrowser.close();
    }
  });
  await page.getByTestId('playback-toggle').click();
  await expect
    .poll(() =>
      page.getByTestId('playback-audio').evaluate((audio: HTMLAudioElement) => audio.currentTime),
    )
    .toBeGreaterThan(0.25);
  for (const close of ['escape', 'pill', 'button']) {
    if (close === 'escape') await page.keyboard.press('Escape');
    else if (close === 'pill') await page.getByTestId('transcript-toggle').click();
    else await page.getByTestId('panel-close').click();
    await expect(page.getByTestId('transcript-panel')).toHaveCount(0);
    await expect
      .poll(() =>
        page.getByTestId('playback-audio').evaluate((audio: HTMLAudioElement) => audio.paused),
      )
      .toBe(true);
    await page.getByTestId('transcript-toggle').click();
    await expect(page.getByTestId('playback')).toHaveAttribute('data-state', 'paused');
    if (close !== 'button') {
      await page.getByTestId('playback-toggle').click();
      await expect(page.getByTestId('playback')).toHaveAttribute('data-state', 'playing');
    }
  }
  await page.getByTestId('playback-scrubber').press('Home');
  await page.getByTestId('panel-close').click();
  const toggleTranscript = page.getByTestId('transcript-toggle');
  const playbackAudio = page.getByTestId('playback-audio');
  await toggleTranscript.press('Enter');
  await expect(
    page.getByTestId('transcript-panel').locator('footer').getByTestId('transcript-toggle'),
  ).toBeFocused();
  await page.keyboard.press('ArrowRight');
  const playbackTime = () => playbackAudio.evaluate((audio: HTMLAudioElement) => audio.currentTime);
  await expect.poll(playbackTime, { timeout: 2_000 }).toBeGreaterThan(0);
  await page.getByRole('button', { name: 'Copy transcript' }).press('ArrowLeft');
  await expect.poll(playbackTime, { timeout: 2_000 }).toBe(0);
  await page.getByTestId('panel-close').click();
  await page.getByTestId('assistant-toggle').click();
  await page.getByTestId('assistant-panel').evaluate((panel) => {
    const link = document.createElement('a');
    link.href = '#';
    link.textContent = 'Answer link';
    panel.append(link);
    window.addEventListener('keydown', (event) => {
      if (event.key === ' ' && event.target === link) {
        link.dataset.spacePrevented = String(event.defaultPrevented);
      }
    });
  });
  const answerLink = page.getByRole('link', { name: 'Answer link' });
  await answerLink.press('Space');
  await expect(answerLink).toHaveAttribute('data-space-prevented', 'false', { timeout: 2_000 });
  await expect(page.getByTestId('playback-audio')).toHaveJSProperty('paused', true);
  await page.getByRole('button', { name: 'Close assistant' }).click();
  await page.getByTestId('transcript-toggle').click();
  const meeting = await (
    await page.request.get(`/api/documents/${doc.id}/meeting?transcript=1`)
  ).json();
  const target = meeting.transcript.at(-1);
  await page.locator(`[data-segment-id="${target.id}"]`).getByRole('button').click();
  await expect
    .poll(async () =>
      Math.abs(
        Number(
          await page
            .getByTestId('playback')
            .locator('[data-current-ms]')
            .getAttribute('data-current-ms'),
        ) - target.startMs,
      ),
    )
    .toBeLessThan(150);
  const userId = (await (await page.request.get('/api/auth/get-session')).json()).user.id as string;
  const metadata = await page.evaluate(
    async ({ id, userId }) => {
      const root = await navigator.storage.getDirectory();
      const account = await (await root.getDirectoryHandle('oat-audio')).getDirectoryHandle(userId);
      const dir = await account.getDirectoryHandle(id);
      return JSON.parse(await (await (await dir.getFileHandle('metadata.json')).getFile()).text());
    },
    { id: meeting.meetingId, userId },
  );
  expect(metadata.finalized).toBe(true);
  expect(metadata.parts).toHaveLength(2);
  await expect(page.getByRole('radiogroup', { name: 'Listen to' })).toHaveCount(0);
  await page.getByTestId('playback-toggle').click();
  await expect(page.getByTestId('playback')).toHaveAttribute('data-state', 'playing');
  await expect
    .poll(
      async () => ({
        ended: await page
          .getByTestId('playback-audio')
          .evaluate((audio: HTMLAudioElement) => audio.ended),
        ms: Number(
          await page
            .getByTestId('playback')
            .locator('[data-current-ms]')
            .getAttribute('data-current-ms'),
        ),
      }),
      { timeout: 10000 },
    )
    .toEqual({ ended: true, ms: Math.round(metadata.parts.at(-1).endMs / 100) * 100 });
  await expect(page.getByTestId('playback')).toHaveAttribute('data-state', 'paused', {
    timeout: 10000,
  });
  await page.getByTestId('playback-toggle').click();
  await expect(page.getByTestId('playback')).toHaveAttribute('data-state', 'playing');
  await expect
    .poll(async () =>
      Number(
        await page
          .getByTestId('playback')
          .locator('[data-current-ms]')
          .getAttribute('data-current-ms'),
      ),
    )
    .toBeLessThan(2000);
  await page.getByTestId('playback-toggle').click();
  if (process.env.E2E_PLAYBACK_SCREENSHOTS) {
    await expect(page.getByTestId('pipeline-status')).toHaveCount(0);
    await page.reload();
    await expect(page.getByTestId('playback')).toHaveAttribute('data-state', 'paused');
    if (!(await page.getByTestId('enhance-button').textContent())?.includes('Enhanced')) {
      await page.getByTestId('enhance-button').click();
      await expect(page.getByText('Notes enhanced', { exact: true })).toBeVisible();
    }
    await expect(page.getByTestId('enhance-button')).toContainText('Enhanced');
    await expect(page.getByTestId('meeting-header').getByTestId('enhance-button')).toBeVisible();
    await page.getByTestId('document-more').click();
    await expect(page.getByTestId('history-button')).toBeVisible();
    await expect(page.getByTestId('notion-send')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('history-button')).not.toBeVisible();
    const actions = page.getByTestId('document-actions');
    const boxes = await Promise.all([
      actions.getByRole('button', { name: 'Share', exact: true }).boundingBox(),
      actions.getByTestId('document-more').boundingBox(),
    ]);
    expect(boxes.every((box) => box && Math.abs(box.y - boxes[0]!.y) < 3)).toBe(true);
    await page.screenshot({
      path: `${process.env.E2E_PLAYBACK_SCREENSHOTS}/web-play-light.png`,
      animations: 'disabled',
      style: 'nextjs-portal { display: none !important; }',
    });
    await page.evaluate(() => {
      localStorage.setItem('oat-theme', 'dark');
    });
    await page.reload();
    await expect(page.locator('html')).toHaveClass(/dark/);
    await expect(page.getByTestId('playback')).toHaveAttribute('data-state', 'paused');
    await page.screenshot({
      path: `${process.env.E2E_PLAYBACK_SCREENSHOTS}/web-play-dark.png`,
      style:
        'nextjs-portal { display: none !important; } *, *::before, *::after { transition: none !important; }',
    });
  }
  await page.getByRole('button', { name: 'More actions', exact: true }).click();
  await page.getByRole('button', { name: 'Delete audio from this browser', exact: true }).click();
  await page
    .getByRole('alertdialog')
    .getByRole('button', { name: 'Delete audio', exact: true })
    .click();
  await expect(page.getByTestId('playback-toggle')).toHaveCount(0);
  await expect(page.getByTestId('transcript-panel')).toContainText(
    'Audio isn’t available in this browser',
  );
  await page.reload();
  await expect(page.getByTestId('playback-toggle')).toHaveCount(0);
  await expect(page.getByTestId('transcript-panel')).toContainText(
    'Audio isn’t available in this browser',
  );
  await expect(page.getByTestId('transcript-segment')).toHaveCount(persisted);
  if (process.env.E2E_STT_RESULTS)
    await writeFile(process.env.E2E_STT_RESULTS, JSON.stringify(providerResults, null, 2));
});
