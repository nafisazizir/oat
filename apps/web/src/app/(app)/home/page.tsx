import type { Metadata } from 'next';
import { Suspense } from 'react';
import Link from 'next/link';
import { buttonVariants } from '@oat/ui/components/button';

import { UpcomingMeetings } from '@/components/calendar/upcoming-meetings';
import { HomeNotes } from '@/components/document/home-notes';
import { HomeLayout } from '@/components/page';
import { loadHomeNotes } from '@/server/shell';

export const metadata: Metadata = { title: 'Home' };

export default async function HomePage({
  searchParams,
}: {
  searchParams: Promise<{ page?: string | string[] }>;
}) {
  const value = (await searchParams).page;
  const page =
    typeof value === 'string' && /^\d{1,7}$/.test(value) ? Math.max(1, Number(value)) : 1;
  const { documents, hasMore } = await loadHomeNotes(page);
  return (
    <HomeLayout>
      <Suspense fallback={null}>
        <UpcomingMeetings />
      </Suspense>
      <HomeNotes documents={documents} />
      {(page > 1 || hasMore) && (
        <nav aria-label="Notes pages" className="flex gap-2">
          {page > 1 && (
            <Link
              className={buttonVariants({ variant: 'outline' })}
              href={page === 2 ? '/home' : `/home?page=${page - 1}`}
            >
              Newer notes
            </Link>
          )}
          {hasMore && (
            <Link
              className={buttonVariants({ variant: 'outline' })}
              href={`/home?page=${page + 1}`}
            >
              Older notes
            </Link>
          )}
        </nav>
      )}
    </HomeLayout>
  );
}
