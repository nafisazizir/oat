import type { Metadata } from 'next';
import { Suspense } from 'react';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { Button } from '@oat/ui/components/button';

import { UpcomingMeetings } from '@/components/calendar/upcoming-meetings';
import { HomeNotes } from '@/components/document/home-notes';
import { HomeLayout } from '@/components/page';
import { getGoogleCalendarConnection } from '@/server/calendar';
import { requireSession } from '@/server/session';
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
  if (page > 1 && documents.length === 0) redirect('/home');
  // Only a first-run Home (no notes yet) offers to connect a calendar.
  const offerCalendar =
    page === 1 &&
    documents.length === 0 &&
    !(await getGoogleCalendarConnection((await requireSession()).user.id));
  return (
    <HomeLayout>
      <Suspense fallback={null}>
        <UpcomingMeetings />
      </Suspense>
      <HomeNotes documents={documents} offerCalendar={offerCalendar} />
      {(page > 1 || hasMore) && (
        <nav aria-label="Notes pages" className="flex gap-2">
          {page > 1 && (
            <Button
              variant="outline"
              nativeButton={false}
              role="link"
              render={<Link href={page === 2 ? '/home' : `/home?page=${page - 1}`} />}
            >
              Newer notes
            </Button>
          )}
          {hasMore && (
            <Button
              variant="outline"
              nativeButton={false}
              role="link"
              render={<Link href={`/home?page=${page + 1}`} />}
            >
              Load more
            </Button>
          )}
        </nav>
      )}
    </HomeLayout>
  );
}
