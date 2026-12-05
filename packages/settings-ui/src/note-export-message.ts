import type { NoteExportResult } from '@oat/core/note-export';

export function noteExportMessage(
  { count, truncated }: NoteExportResult,
  location: 'downloads' | 'file' = 'file',
): string {
  if (truncated)
    return `Export incomplete. The ZIP contains the first ${count.toLocaleString('en-US')} notes. Newer notes weren’t included.`;
  if (count === 0) return 'You have no notes of your own here, so the file is empty.';
  return `Saved ${count === 1 ? '1 note' : `${count} notes`} to ${location === 'downloads' ? 'your downloads' : 'a ZIP file'}.`;
}
