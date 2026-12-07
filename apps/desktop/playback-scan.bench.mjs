import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { ARCHIVE_BITRATE, audioArchivePath } from '@oat/audio/node';
import { AudioIndex } from '@oat/local-store';

const durationSeconds = 3600;
const rate = 16_000;
const warmups = 3;
const runs = 21;
const log = { info() {}, warn: (m) => console.warn(m), error: (m) => console.error(m) };
const dir = await fs.mkdtemp(join(tmpdir(), 'oat-playback-bench-'));
const store = new AudioIndex({ path: join(dir, 'audio-index.sqlite') });

const emptyCounts = () => ({ scans: 0, rows: 0, readdir: 0, lstat: 0, realpath: 0, fstat: 0 });
let counts = emptyCounts();
for (const op of ['readdir', 'lstat', 'realpath']) {
  const original = fs[op];
  fs[op] = (...args) => {
    counts[op]++;
    return original(...args);
  };
}
syncBuiltinESMExports();
const indexFile = await fs.open(join(dir, 'audio-index.sqlite'));
const fileHandle = Object.getPrototypeOf(indexFile);
await indexFile.close();
const fileStat = fileHandle.stat;
fileHandle.stat = function (...args) {
  counts.fstat++;
  return fileStat.apply(this, args);
};

const { AudioStorage } = await import('./src/main/audio-storage.ts');
const { AudioPlayback, WAV_HEADER_BYTES } = await import('./src/main/audio-playback.ts');
const list = store.list.bind(store);
store.list = async (filter) => {
  assert.deepEqual(filter, { meetingId: activeFixture });
  const rows = await list(filter);
  counts.scans++;
  counts.rows += rows.length;
  return rows;
};

let activeFixture;
const storage = new AudioStorage({
  baseDir: dir,
  store,
  settingsFile: join(dir, 'retention.json'),
  currentUser: () => 'benchmark-user',
  meetingInfo: () => ({ title: 'Benchmark', recorded: true, owned: true }),
  activeMeeting: () => null,
  reveal() {},
  log,
});

async function makeMeeting(meetingId, parts) {
  const secondsPerPart = durationSeconds / parts;
  await fs.mkdir(join(dir, 'audio', meetingId), { recursive: true });
  const template = join(dir, 'template.opus');
  execFileSync('ffmpeg', [
    '-v',
    'error',
    '-y',
    '-f',
    'lavfi',
    '-i',
    'anoisesrc=color=pink:seed=42:sample_rate=16000',
    '-t',
    String(secondsPerPart),
    '-c:a',
    'libopus',
    '-b:a',
    String(ARCHIVE_BITRATE),
    '-vbr',
    'off',
    template,
  ]);
  const { size } = await fs.stat(template);
  for (let part = 1; part <= parts; part++) {
    const offsetMs = (part - 1) * secondsPerPart * 1000;
    for (const source of ['mic', 'system']) {
      const path = audioArchivePath(dir, meetingId, source, part);
      await fs.copyFile(template, path);
      await store.insert({
        id: `${meetingId}-${part}-${source}`,
        meetingId,
        source,
        part,
        offsetMs,
        path,
        codec: 'opus',
        sampleRate: rate,
        startedAt: offsetMs,
        durationMs: secondsPerPart * 1000,
        bytes: size,
        status: 'complete',
        userId: 'benchmark-user',
      });
    }
  }
  return size * parts * 2;
}

async function range(playback, url, from, to) {
  const response = await playback.handle(
    new Request(`${url}mix.wav`, { headers: { range: `bytes=${from}-${to}` } }),
  );
  assert.equal(response.status, 206);
  const bytes = Buffer.from(await response.arrayBuffer());
  assert.equal(bytes.length, to - from + 1);
  return bytes;
}

async function measure(playback, meetingId, parts, countsByStep) {
  counts = emptyCounts();
  const start = performance.now();
  const info = await playback.open(meetingId);
  countsByStep.open = counts;
  assert.equal(info.status, 'available');
  assert.equal(info.parts.length, parts);
  assert.equal(info.durationMs, durationSeconds * 1000);
  counts = emptyCounts();
  const first = await range(playback, info.url, 0, WAV_HEADER_BYTES + 4096 - 1);
  const playableMs = performance.now() - start;
  countsByStep.first = counts;
  assert.equal(first.toString('ascii', 0, 4), 'RIFF');

  counts = emptyCounts();
  const seekAt = WAV_HEADER_BYTES + (durationSeconds * 2 * rate * 2) / 3;
  const seekStart = performance.now();
  await range(playback, info.url, seekAt, seekAt + 4096 - 1);
  const seekMs = performance.now() - seekStart;
  countsByStep.seek = counts;
  return { playableMs, seekMs };
}

function median(samples, key) {
  const sorted = samples.map((sample) => sample[key]).sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)].toFixed(2);
}

try {
  const timings = [];
  const operations = [];
  for (const parts of [1, 16, 64]) {
    activeFixture = `meeting-${parts}`;
    const bytes = await makeMeeting(activeFixture, parts);
    const fresh = [];
    const cached = [];
    const steps = {};
    for (let i = 0; i < warmups + runs; i++) {
      const playback = new AudioPlayback({
        playable: (id) => storage.playable(id),
        currentUser: () => 'benchmark-user',
        log,
      });
      const a = await measure(playback, activeFixture, parts, steps);
      const b = await measure(playback, activeFixture, parts, steps);
      if (i >= warmups) {
        fresh.push(a);
        cached.push(b);
      }
    }
    timings.push({
      parts,
      bytes,
      'first open → PCM (ms)': median(fresh, 'playableMs'),
      'reopen → PCM (ms)': median(cached, 'playableMs'),
      'seek → PCM (ms)': median(fresh, 'seekMs'),
    });
    for (const [step, sample] of Object.entries(steps)) operations.push({ parts, step, ...sample });
  }
  console.table(timings);
  console.table(operations);
} finally {
  store.close();
  await fs.rm(dir, { recursive: true, force: true });
}
