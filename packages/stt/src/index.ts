/** Speech-to-text provider contracts and shared stream utilities. */
export * from './types.ts';
export { BaseSttStream } from './stream-base.ts';
export { uuidv7 } from './ids.ts';
export {
  FakeSttProvider,
  parseGroundTruth,
  wordsOf,
  type FakeSttOptions,
  type GroundTruthSegment,
} from './fake.ts';
export { ReplayBuffer, SocketTimeline } from './replay.ts';
export { backoffDelay, DEFAULT_BACKOFF, type BackoffOptions } from './backoff.ts';
