const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);

export class SttConfigError extends Error {
  override name = 'SttConfigError';
}

/** `wss:` anywhere, `ws:` only on loopback (the dev mock). Returns the normalised URL. */
export function checkListenUrl(raw: string): string {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new SttConfigError('transcription URL is not a URL');
  }
  const ok = url.protocol === 'wss:' || (url.protocol === 'ws:' && LOOPBACK.has(url.hostname));
  if (!ok) throw new SttConfigError('transcription URL must be wss:// (ws:// only for localhost)');
  if (url.username || url.password)
    throw new SttConfigError('transcription URL must not carry credentials');
  return url.toString();
}
