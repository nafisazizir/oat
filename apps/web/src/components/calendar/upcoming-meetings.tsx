import { listUpcomingMeetings } from '@/server/calendar';
import { requireSession } from '@/server/session';

import { toUpcomingCalendarData } from './calendar-display';
import { UpcomingCalendar } from './upcoming-calendar';

/** Home → "Upcoming": the next few meetings from the user's connected calendars. */
export async function UpcomingMeetings() {
  const session = await requireSession();
  const now = new Date();
  const result = await listUpcomingMeetings(session.user.id, { now });
  if (!result.connected) return null;
  return <UpcomingCalendar initial={toUpcomingCalendarData(result, now.getTime())} />;
}

export function UpcomingMeetingsSkeleton() {
  return null;
}
