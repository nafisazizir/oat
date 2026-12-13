'use client';

import { Button } from '@oat/ui/components/button';
import { useEffect, useRef, useState } from 'react';

import { SectionHeading } from '@/components/page';
import type { SharedTranscriptPage } from '@/server/sharing';

function offset(ms: number): string {
  const total = Math.floor(ms / 1000);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = String(total % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
}

export function SharedTranscript({
  token,
  initial,
}: {
  token: string;
  initial: SharedTranscriptPage;
}) {
  const [{ lines, nextCursor }, setPage] = useState(initial);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const list = useRef<HTMLOListElement>(null);
  const nextFocus = useRef<number | null>(null);

  useEffect(() => {
    if (nextFocus.current === null) return;
    (list.current?.children.item(nextFocus.current) as HTMLElement | null)?.focus();
    nextFocus.current = null;
  }, [lines.length]);

  async function loadMore() {
    if (nextCursor === null || loading) return;
    setLoading(true);
    setError(null);
    try {
      const query = new URLSearchParams({ cursor: nextCursor });
      const response = await fetch(`/share/${encodeURIComponent(token)}/transcript?${query}`);
      if (response.status === 404) {
        setPage((current) => ({ ...current, nextCursor: null }));
        setError('This transcript is no longer available.');
        return;
      }
      if (!response.ok) throw new Error('Transcript request failed.');
      const next = (await response.json()) as SharedTranscriptPage;
      if (next.lines.length) nextFocus.current = lines.length;
      setPage({ lines: [...lines, ...next.lines], nextCursor: next.nextCursor });
    } catch {
      setError('Couldn’t load more transcript. Please try again.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <section
      aria-labelledby="transcript-heading"
      className="flex flex-col gap-4 border-t border-gray-alpha-400 pt-8"
      data-testid="shared-transcript"
    >
      <SectionHeading>
        <span id="transcript-heading">Transcript</span>
      </SectionHeading>
      {lines.length === 0 ? (
        <p className="text-copy-14 text-gray-900">No transcript was recorded.</p>
      ) : (
        <ol ref={list} className="flex flex-col gap-3">
          {lines.map((line, index) => (
            <li key={index} tabIndex={-1} className="grid grid-cols-[3.5rem_minmax(0,1fr)] gap-x-3">
              <span className="pt-px text-copy-13-mono text-gray-900 tabular-nums">
                {offset(line.startMs)}
              </span>
              <div className="flex flex-col gap-0.5">
                <span
                  className={
                    line.source === 'mic'
                      ? 'text-label-12 text-gray-1000'
                      : 'text-label-12 text-gray-900'
                  }
                >
                  {line.speaker}
                </span>
                <p className="text-copy-14 wrap-break-word text-gray-1000">{line.text}</p>
              </div>
            </li>
          ))}
        </ol>
      )}
      {error && (
        <p role="alert" className="text-copy-14 text-gray-900">
          {error}
        </p>
      )}
      {nextCursor !== null && (
        <Button variant="secondary" className="self-start" onClick={loadMore} disabled={loading}>
          {loading ? 'Loading transcript…' : 'Load more transcript'}
        </Button>
      )}
    </section>
  );
}
