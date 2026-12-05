import type { Metadata } from 'next';
import { Suspense } from 'react';

import { UpcomingMeetings } from '@/components/calendar/upcoming-meetings';
import { HomeNotes } from '@/components/document/home-notes';
import { HomeLayout } from '@/components/page';
import { getGoogleCalendarConnection } from '@/server/calendar';
import { getShellData } from '@/server/shell';

export const metadata: Metadata = { title: 'Home' };

export default async function HomePage() {
  const { user, documents } = await getShellData();
  const notes = documents.filter((doc) => doc.kind !== 'folder');
  // Only a first-run Home (no notes yet) offers to connect a calendar.
  const offerCalendar = notes.length === 0 && !(await getGoogleCalendarConnection(user.id));
  return (
    <HomeLayout>
      <Suspense fallback={null}>
        <UpcomingMeetings />
      </Suspense>
      <HomeNotes documents={notes} offerCalendar={offerCalendar} />
    </HomeLayout>
  );
}
