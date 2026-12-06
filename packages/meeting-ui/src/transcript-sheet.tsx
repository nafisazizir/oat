'use client';

import { Button } from '@oat/ui/components/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@oat/ui/components/tooltip';
import { IconCheck, IconCopy, IconMinus } from '@tabler/icons-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { toast } from 'sonner';

import { formatClock, speakerOf, type TranscriptItem } from './format';

const COPY_ERROR_TOAST_ID = 'transcript-copy-error';

function transcriptText(items: readonly TranscriptItem[]): string {
  return items
    .map((item) => `${formatClock(item.startMs)} · ${speakerOf(item)}: ${item.text}`)
    .join('\n');
}

export function TranscriptSheet({
  items,
  loadCopyItems,
  onClose,
  footer,
  children,
}: {
  items: readonly TranscriptItem[];
  loadCopyItems?: () => Promise<readonly TranscriptItem[]>;
  onClose: () => void;
  footer?: ReactNode;
  children: ReactNode;
}) {
  const [copied, setCopied] = useState(false);
  const [copying, setCopying] = useState(false);
  const copyTimer = useRef<number>(undefined);
  useEffect(() => () => window.clearTimeout(copyTimer.current), []);

  const copy = async () => {
    window.clearTimeout(copyTimer.current);
    setCopied(false);
    setCopying(true);
    try {
      if (loadCopyItems && typeof ClipboardItem === 'function' && navigator.clipboard.write) {
        // Start the write during the click, before the fetch can consume transient activation.
        const data = loadCopyItems().then(
          (full) => new Blob([transcriptText(full)], { type: 'text/plain' }),
        );
        await Promise.all([
          data,
          navigator.clipboard.write([new ClipboardItem({ 'text/plain': data })]),
        ]);
      } else {
        const full = loadCopyItems ? await loadCopyItems() : items;
        await navigator.clipboard.writeText(transcriptText(full));
      }
    } catch {
      toast.error('Couldn’t copy transcript', { id: COPY_ERROR_TOAST_ID });
      return;
    } finally {
      setCopying(false);
    }

    toast.dismiss(COPY_ERROR_TOAST_ID);
    setCopied(true);
    copyTimer.current = window.setTimeout(() => setCopied(false), 1500);
  };
  return (
    <section
      id="transcript-panel"
      aria-label="Transcript"
      data-testid="transcript-panel"
      data-note-dock-panel="transcript"
      className="flex h-[min(25rem,55dvh)] min-h-0 flex-col overflow-hidden rounded-3xl border border-gray-alpha-400 bg-background-100 shadow-lg"
    >
      <header className="flex shrink-0 items-center justify-end gap-1 border-b border-gray-alpha-400 p-2">
        <p role="status" className="me-1 text-label-12 text-gray-900">
          {copying ? 'Copying transcript…' : copied ? 'Transcript copied' : ''}
        </p>
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label="Copy transcript"
                disabled={!items.length || copying}
                onClick={() => void copy()}
              />
            }
          >
            {copied ? <IconCheck /> : <IconCopy />}
          </TooltipTrigger>
          <TooltipContent>Copy transcript</TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label="Hide transcript"
                data-testid="panel-close"
                onClick={onClose}
              />
            }
          >
            <IconMinus />
          </TooltipTrigger>
          <TooltipContent>Hide transcript</TooltipContent>
        </Tooltip>
      </header>
      {children}
      {footer && (
        <footer className="flex shrink-0 items-end justify-between gap-2 border-t border-gray-alpha-400 p-2 text-label-12 text-gray-900">
          {footer}
        </footer>
      )}
    </section>
  );
}
