import { z } from 'zod';

export const noteExportResultSchema = z.object({
  count: z.number().int().nonnegative(),
  truncated: z.boolean(),
});

export type NoteExportResult = z.infer<typeof noteExportResultSchema>;

export function readNoteExportResult(headers: {
  get(name: string): string | null;
}): NoteExportResult {
  return {
    count: Number(headers.get('x-oat-export-count')),
    truncated: headers.get('x-oat-export-truncated') === '1',
  };
}
