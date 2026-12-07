import { readFileSync } from 'node:fs';

import { createDb, document as documentTable, newId } from '@oat/db';
import type { Page } from '@playwright/test';
import { eq } from 'drizzle-orm';

import { apiCreateDocument } from './docs-helpers';
import { databaseUrlFile } from './paths';

/** Inserts `count` notes titled `Same needle <n>` whose body matches `word`, in one statement. */
export async function seedMatchingNotes(page: Page, word: string, count: number) {
  const first = await apiCreateDocument(page, { title: `Same needle 0` });
  const port = new URL(page.url()).port || '80';
  const db = createDb(readFileSync(databaseUrlFile(port), 'utf8').trim(), { max: 1 });
  try {
    const [row] = await db.select().from(documentTable).where(eq(documentTable.id, first.id));
    await db.insert(documentTable).values(
      Array.from({ length: count }, (_, i) => ({
        id: newId(),
        workspaceId: row!.workspaceId,
        ownerId: row!.ownerId,
        kind: 'page' as const,
        title: `Same needle ${i + 1}`,
        contentMd: `Notes about the ${word} common phrase, with a second sentence for the snippet.`,
        visibility: 'private' as const,
      })),
    );
  } finally {
    await db.$client.end();
  }
}
