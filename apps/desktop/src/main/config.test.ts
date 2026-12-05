import { describe, expect, it } from 'vitest';

import {
  DEFAULT_WEB_URL,
  buildWebOrigin,
  desktopConfigFromEnv,
  parseAudioSource,
  parseWebUrl,
} from './config.ts';

describe('buildWebOrigin', () => {
  it('defaults to localhost for an absent or empty build setting', () => {
    expect(buildWebOrigin(undefined)).toBe(DEFAULT_WEB_URL);
    expect(buildWebOrigin(' ')).toBe(DEFAULT_WEB_URL);
  });

  it('bakes only the normalized origin', () => {
    expect(buildWebOrigin(' https://Oat.Example:443/path?q=1#hash ')).toBe('https://oat.example');
  });

  it.each(['not a URL', 'http://oat.example', 'https://user:pass@oat.example'])(
    'rejects an invalid build setting: %s',
    (raw) => expect(() => buildWebOrigin(raw)).toThrow(/OAT_SERVER_URL/),
  );
});

describe('desktopConfigFromEnv', () => {
  it('dev: OAT_WEB_URL, else BETTER_AUTH_URL, else the default', () => {
    const dev = { isPackaged: false };
    expect(desktopConfigFromEnv({}, dev).webUrl).toBe(DEFAULT_WEB_URL);
    expect(desktopConfigFromEnv({ BETTER_AUTH_URL: 'http://localhost:3001' }, dev).webUrl).toBe(
      'http://localhost:3001',
    );
    expect(
      desktopConfigFromEnv(
        { OAT_WEB_URL: 'http://127.0.0.1:4000/x', BETTER_AUTH_URL: 'http://localhost:3001' },
        dev,
      ).webUrl,
    ).toBe('http://127.0.0.1:4000');
  });

  it('dev: e2e mode never registers the protocol', () => {
    const c = desktopConfigFromEnv(
      { OAT_E2E: '1', OAT_USER_DATA_DIR: '/tmp/x', ELECTRON_RENDERER_URL: 'http://localhost:5173' },
      { isPackaged: false },
    );
    expect(c).toMatchObject({
      e2e: true,
      registerProtocol: false,
      userDataDir: '/tmp/x',
      rendererDevUrl: 'http://localhost:5173',
    });
    expect(desktopConfigFromEnv({}, { isPackaged: false }).registerProtocol).toBe(true);
    expect(
      desktopConfigFromEnv({ OAT_REGISTER_PROTOCOL: '0' }, { isPackaged: false }).registerProtocol,
    ).toBe(false);
  });

  it('packaged: the environment cannot redirect the app', () => {
    const c = desktopConfigFromEnv(
      {
        OAT_WEB_URL: 'https://evil.example',
        OAT_SERVER_URL: 'https://runtime.example',
        OAT_USER_DATA_DIR: '/tmp/x',
        OAT_E2E: '1',
        OAT_DEVTOOLS: '1',
        ELECTRON_RENDERER_URL: 'http://localhost:5173',
        OAT_CALENDAR: 'fixture:/tmp/events.json',
        OAT_DETECTION: 'fixture:/tmp/timeline.json',
        OAT_AUTO_STOP: '{"floorMs":0}',
        OAT_END_GRACE_MS: '0',
        OAT_ONBOARDING: 'off',
        OAT_PERMISSIONS: 'fixture:/tmp/permissions.json',
        OAT_TEST_RECORDING_MS: '1000',
      },
      { isPackaged: true, bakedWebUrl: buildWebOrigin('https://oat.example/') },
    );
    expect(c).toEqual({
      webUrl: 'https://oat.example',
      userDataDir: undefined,
      e2e: false,
      registerProtocol: true,
      rendererDevUrl: undefined,
      devTools: false,
      allowDevHandoff: false,
      audio: { input: 'sidecar', fixture: null, synthetic: false, allowFixtures: false },
      sttUrl: undefined,
      syncUrl: undefined,
      calendar: { kind: 'eventkit' },
      detection: { kind: 'sidecar' },
      autoStop: {},
      endGraceMs: undefined,
      onboarding: 'auto',
      permissions: { kind: 'sidecar' },
      testRecordingMs: undefined,
    });
  });

  it('onboarding (9.2): auto by default, off under e2e unless asked; permissions from a fixture', () => {
    const dev = { isPackaged: false };
    expect(desktopConfigFromEnv({}, dev)).toMatchObject({
      onboarding: 'auto',
      permissions: { kind: 'sidecar' },
      testRecordingMs: undefined,
    });
    expect(desktopConfigFromEnv({ OAT_E2E: '1' }, dev).onboarding).toBe('off');
    expect(desktopConfigFromEnv({ OAT_E2E: '1', OAT_ONBOARDING: 'auto' }, dev).onboarding).toBe(
      'auto',
    );
    expect(
      desktopConfigFromEnv(
        { OAT_PERMISSIONS: 'fixture:/tmp/p.json', OAT_TEST_RECORDING_MS: '3000' },
        dev,
      ),
    ).toMatchObject({
      permissions: { kind: 'fixture', file: '/tmp/p.json' },
      testRecordingMs: 3000,
    });
    expect(() => desktopConfigFromEnv({ OAT_ONBOARDING: 'maybe' }, dev)).toThrow(/OAT_ONBOARDING/);
    expect(() => desktopConfigFromEnv({ OAT_PERMISSIONS: 'granted' }, dev)).toThrow(
      /OAT_PERMISSIONS/,
    );
  });

  it('OAT_AUTO_STOP / OAT_END_GRACE_MS (7.5): dev-only timing overrides, validated', () => {
    const dev = { isPackaged: false };
    expect(desktopConfigFromEnv({}, dev)).toMatchObject({ autoStop: {}, endGraceMs: undefined });
    expect(
      desktopConfigFromEnv(
        { OAT_AUTO_STOP: '{"floorMs":2000,"undoMs":5000,"silenceDb":-40}', OAT_END_GRACE_MS: '0' },
        dev,
      ),
    ).toMatchObject({ autoStop: { floorMs: 2000, undoMs: 5000, silenceDb: -40 }, endGraceMs: 0 });
    expect(() => desktopConfigFromEnv({ OAT_AUTO_STOP: '[1]' }, dev)).toThrow(/OAT_AUTO_STOP/);
    expect(() => desktopConfigFromEnv({ OAT_AUTO_STOP: '{"floorMs":-1}' }, dev)).toThrow(/floorMs/);
    expect(() => desktopConfigFromEnv({ OAT_AUTO_STOP: '{"nope":1}' }, dev)).toThrow(/nope/);
    expect(() => desktopConfigFromEnv({ OAT_END_GRACE_MS: '1.5' }, dev)).toThrow(
      /OAT_END_GRACE_MS/,
    );
  });

  it('OAT_CALENDAR / OAT_DETECTION: off by default in dev, fixtures or the sidecar on request', () => {
    const dev = { isPackaged: false };
    expect(desktopConfigFromEnv({}, dev).calendar).toEqual({ kind: 'off' });
    expect(desktopConfigFromEnv({}, dev).detection).toEqual({ kind: 'off' });
    expect(desktopConfigFromEnv({ OAT_CALENDAR: 'eventkit' }, dev).calendar).toEqual({
      kind: 'eventkit',
    });
    expect(desktopConfigFromEnv({ OAT_CALENDAR: 'fixture:/tmp/e.json' }, dev).calendar).toEqual({
      kind: 'fixture',
      file: '/tmp/e.json',
    });
    expect(desktopConfigFromEnv({ OAT_DETECTION: 'sidecar' }, dev).detection).toEqual({
      kind: 'sidecar',
    });
    expect(desktopConfigFromEnv({ OAT_DETECTION: 'fixture:/tmp/t.json' }, dev).detection).toEqual({
      kind: 'fixture',
      file: '/tmp/t.json',
    });
    expect(desktopConfigFromEnv({ OAT_DETECTION: 'file:/tmp/apps.json' }, dev).detection).toEqual({
      kind: 'file',
      file: '/tmp/apps.json',
    });
    expect(() => desktopConfigFromEnv({ OAT_CALENDAR: 'google' }, dev)).toThrow(/OAT_CALENDAR/);
    expect(() => desktopConfigFromEnv({ OAT_DETECTION: 'fixture:' }, dev)).toThrow(/OAT_DETECTION/);
  });

  it('OAT_SYNC_URL: dev only, same rules as OAT_WEB_URL', () => {
    expect(desktopConfigFromEnv({}, { isPackaged: false }).syncUrl).toBeUndefined();
    expect(
      desktopConfigFromEnv({ OAT_SYNC_URL: 'http://127.0.0.1:9/x' }, { isPackaged: false }).syncUrl,
    ).toBe('http://127.0.0.1:9');
    expect(() =>
      desktopConfigFromEnv({ OAT_SYNC_URL: 'http://evil.example' }, { isPackaged: false }),
    ).toThrow(/OAT_SYNC_URL/);
    expect(
      desktopConfigFromEnv({ OAT_SYNC_URL: 'https://evil.example' }, { isPackaged: true }).syncUrl,
    ).toBeUndefined();
  });

  it('packaged: OAT_AUDIO_SOURCE / OAT_STT_URL are ignored (live capture, API-chosen STT)', () => {
    const c = desktopConfigFromEnv(
      { OAT_AUDIO_SOURCE: 'file:standup-short', OAT_STT_URL: 'ws://localhost:1/x' },
      { isPackaged: true },
    );
    expect(c.audio).toEqual({
      input: 'sidecar',
      fixture: null,
      synthetic: false,
      allowFixtures: false,
    });
    expect(c.sttUrl).toBeUndefined();
  });

  it('dev: OAT_AUDIO_SOURCE picks the default input; OAT_STT_URL overrides the STT socket', () => {
    const dev = { isPackaged: false };
    expect(desktopConfigFromEnv({}, dev).audio).toMatchObject({
      input: 'sidecar',
      synthetic: false,
    });
    expect(
      desktopConfigFromEnv({ OAT_AUDIO_SOURCE: 'file:standup-short', OAT_STT_URL: 'ws://x' }, dev),
    ).toMatchObject({
      audio: { input: 'file', fixture: 'standup-short', allowFixtures: true },
      sttUrl: 'ws://x',
    });
  });
});

describe('parseAudioSource', () => {
  it('accepts sidecar, synthetic and file:<fixture>', () => {
    expect(parseAudioSource(undefined)).toMatchObject({ input: 'sidecar', synthetic: false });
    expect(parseAudioSource(' sidecar ')).toMatchObject({ input: 'sidecar', synthetic: false });
    expect(parseAudioSource('synthetic')).toMatchObject({ input: 'sidecar', synthetic: true });
    expect(parseAudioSource('file:one-on-one')).toMatchObject({
      input: 'file',
      fixture: 'one-on-one',
    });
  });

  it('refuses anything else (no paths, no traversal)', () => {
    for (const bad of ['mic', 'file:', 'file:../etc/passwd', 'file:/tmp/a.wav', 'file:A B']) {
      expect(() => parseAudioSource(bad), bad).toThrow(/OAT_AUDIO_SOURCE/);
    }
  });

  it('DevTools: dev server or OAT_DEVTOOLS=1 when unpackaged, never when packaged', () => {
    const dev = { isPackaged: false };
    expect(desktopConfigFromEnv({}, dev).devTools).toBe(false);
    expect(desktopConfigFromEnv({ OAT_DEVTOOLS: '1' }, dev).devTools).toBe(true);
    expect(
      desktopConfigFromEnv({ ELECTRON_RENDERER_URL: 'http://localhost:5173' }, dev).devTools,
    ).toBe(true);
    expect(desktopConfigFromEnv({ OAT_DEVTOOLS: '1' }, { isPackaged: true }).devTools).toBe(false);
  });
});

describe('parseWebUrl', () => {
  it('needs https except on loopback, and no credentials', () => {
    expect(parseWebUrl('https://oat.example/path')).toBe('https://oat.example');
    expect(parseWebUrl('http://[::1]:3000')).toBe('http://[::1]:3000');
    expect(() => parseWebUrl('http://oat.example')).toThrow(/https/);
    expect(() => parseWebUrl('ftp://localhost')).toThrow(/https/);
    expect(() => parseWebUrl('https://u:p@oat.example')).toThrow(/credentials/);
    expect(() => parseWebUrl('nope')).toThrow(/not a URL/);
  });
});
