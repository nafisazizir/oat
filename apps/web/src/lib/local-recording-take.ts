export const recordingLockName = (meetingId: string) => `oat-recording:${meetingId}`;

const takeKey = (userId: string, meetingId: string) =>
  `oat-recording-take:${encodeURIComponent(userId)}:${meetingId}`;
const readTakes = (key: string) => window.localStorage.getItem(key)?.split('\n') ?? [];

// Match the exact take, not just the meeting: a later take could have been started on another device.
export function isLocalRecordingTake(userId: string, meetingId: string, startedAt: string) {
  try {
    return readTakes(takeKey(userId, meetingId)).includes(startedAt);
  } catch {
    return false;
  }
}

export function markLocalRecordingTake(userId: string, meetingId: string, startedAt: string) {
  try {
    // Until this start syncs, the server may still return an earlier local take.
    const key = takeKey(userId, meetingId);
    window.localStorage.setItem(key, [...new Set([...readTakes(key), startedAt])].join('\n'));
  } catch {
    // Storage may be disabled; recordings still work without same-browser recovery.
  }
}

export function clearLocalRecordingTake(userId: string, meetingId: string, startedAt: string) {
  try {
    if (isLocalRecordingTake(userId, meetingId, startedAt))
      window.localStorage.removeItem(takeKey(userId, meetingId));
  } catch {
    // A saved end prevents recovery even if the marker cannot be removed.
  }
}
