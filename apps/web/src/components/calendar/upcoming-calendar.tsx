'use client';

import type { UpcomingMeetingsDto } from '@oat/services/dto/calendar';
import { Button } from '@oat/ui/components/button';
import { ComingUp, ComingUpNotice } from '@oat/workspace-ui/coming-up';
import { IconAlertCircle, IconCalendarOff } from '@tabler/icons-react';
import Link from 'next/link';
import { useState } from 'react';

import { request } from '@/lib/api-client';

import { type UpcomingCalendarData, toUpcomingCalendarData } from './calendar-display';
import { UpcomingMeetingDays, UpcomingToday } from './upcoming-meeting-row';

const settingsLink = (label: string) => (
  <Button
    variant="secondary"
    size="sm"
    role="link"
    nativeButton={false}
    render={<Link href="/settings/integrations" />}
  >
    {label}
  </Button>
);

export function UpcomingCalendar({ initial }: { initial: UpcomingCalendarData }) {
  const [retryResult, setRetryResult] = useState<{
    initial: UpcomingCalendarData;
    data: UpcomingCalendarData;
  }>();
  const [pending, setPending] = useState(false);
  const { connected, state, meetings } =
    retryResult?.initial === initial ? retryResult.data : initial;

  async function retry() {
    setPending(true);
    try {
      const result = await request<UpcomingMeetingsDto>('GET', '/api/calendar/upcoming');
      setRetryResult({ initial, data: toUpcomingCalendarData(result, Date.now()) });
    } catch {
      // A failed request leaves the existing error notice available for another attempt.
    } finally {
      setPending(false);
    }
  }

  if (!connected) return null;
  const emptyNotice = (
    <UpcomingToday>
      <ComingUpNotice
        icon={IconCalendarOff}
        title="Nothing coming up"
        description="No meetings on your calendar in the next two weeks."
        action={settingsLink('Calendar settings')}
        data-testid="upcoming-empty"
      />
    </UpcomingToday>
  );
  return (
    <ComingUp headingId="upcoming">
      {state === 'reconnect' ? (
        <UpcomingToday>
          <ComingUpNotice
            icon={IconAlertCircle}
            title="Google Calendar needs reconnecting"
            description="Oat can’t read your Google Calendar any more. Connect it again to see your meetings."
            action={settingsLink('Reconnect')}
            data-testid="upcoming-reconnect"
          />
        </UpcomingToday>
      ) : state === 'error' ? (
        <UpcomingToday>
          <ComingUpNotice
            icon={IconAlertCircle}
            title="Your calendar couldn’t be loaded"
            description="Try again to see your upcoming meetings."
            action={
              <Button variant="secondary" size="sm" disabled={pending} onClick={() => void retry()}>
                {pending ? 'Retrying…' : 'Retry'}
              </Button>
            }
            data-testid="upcoming-error"
          />
        </UpcomingToday>
      ) : meetings.length === 0 ? (
        emptyNotice
      ) : (
        <UpcomingMeetingDays meetings={meetings} empty={emptyNotice} />
      )}
    </ComingUp>
  );
}
