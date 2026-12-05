import { execFileSync } from 'node:child_process';
import { accessSync, constants, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { Arch, build, Platform } from 'electron-builder';

import desktop from '../../package.json' with { type: 'json' };
import { applyFuses } from './fuses.ts';

const projectDir = fileURLToPath(new URL('../../', import.meta.url));
const repoDir = join(projectDir, '../..');
const output = join(projectDir, 'out');
const linuxExecutable = 'oat';
const target = process.argv[2] ?? process.arch;
const linux = target === '--linux-dir' && process.platform === 'linux';
if (!linux && (process.platform !== 'darwin' || (target !== 'arm64' && target !== 'x64'))) {
  throw new Error('Use pnpm run package [arm64|x64] on macOS, or --linux-dir on Linux.');
}

let sidecar: string | undefined;
if (!linux) {
  const swift = [
    'build',
    '--package-path',
    join(repoDir, 'native/oat-audio'),
    '--configuration',
    'release',
    '--arch',
    target === 'arm64' ? 'arm64' : 'x86_64',
  ];
  execFileSync('swift', swift, { stdio: 'inherit' });
  const binDir = execFileSync('swift', [...swift, '--show-bin-path'], { encoding: 'utf8' }).trim();
  sidecar = join(binDir, 'oat-audio');
  accessSync(sidecar, constants.X_OK);
}

// electron-vite bundles the runtime dependencies, including the workspace packages.
writeFileSync(
  join(output, 'package.json'),
  JSON.stringify({
    name: desktop.name,
    productName: desktop.productName,
    version: desktop.version,
    description: desktop.description,
    type: desktop.type,
    main: 'main/index.js',
  }),
);

const canSign = !!(process.env.CSC_LINK && process.env.CSC_KEY_PASSWORD);
const canNotarize =
  canSign &&
  !!(process.env.APPLE_ID && process.env.APPLE_APP_SPECIFIC_PASSWORD && process.env.APPLE_TEAM_ID);

await build({
  projectDir,
  targets: linux
    ? Platform.LINUX.createTarget('dir', process.arch === 'arm64' ? Arch.arm64 : Arch.x64)
    : Platform.MAC.createTarget(['dmg', 'zip'], target === 'arm64' ? Arch.arm64 : Arch.x64),
  publish: 'never',
  config: {
    appId: 'com.oat.desktop',
    directories: { app: 'out', output: 'dist' },
    asar: true,
    beforeBuild: () => false,
    artifactName: '${productName}-${version}-${arch}.${ext}',
    protocols: [{ name: 'Oat', schemes: ['oat'] }],
    extraResources: [
      { from: join(repoDir, 'THIRD_PARTY_NOTICES.md'), to: 'THIRD_PARTY_NOTICES.md' },
    ],
    linux: { executableName: linuxExecutable },
    mac: {
      ...(sidecar
        ? {
            extraResources: [{ from: sidecar, to: 'oat-audio' }],
            binaries: ['Contents/Resources/oat-audio'],
          }
        : {}),
      minimumSystemVersion: '14.4',
      extendInfo: {
        NSMicrophoneUsageDescription: 'Oat records your microphone to transcribe meetings.',
        NSAudioCaptureUsageDescription:
          'Oat records system audio to transcribe other participants.',
        NSCalendarsFullAccessUsageDescription:
          'Oat reads your calendar to detect upcoming meetings.',
        NSCalendarsUsageDescription: 'Oat reads your calendar to detect upcoming meetings.',
      },
      hardenedRuntime: true,
      entitlements: 'src/build/entitlements.mac.plist',
      entitlementsInherit: 'src/build/entitlements.mac.plist',
      ...(canSign ? {} : { identity: null }),
      notarize: canNotarize,
    },
    forceCodeSigning: !linux && canSign,
    afterPack: async ({ appOutDir, electronPlatformName, packager }) => {
      const binary =
        electronPlatformName === 'darwin'
          ? `${packager.appInfo.productFilename}.app`
          : linuxExecutable;
      await applyFuses(join(appOutDir, binary));
    },
  },
});
