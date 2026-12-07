import type { CalendarEvent, ConferenceProvider } from '@oat/core';
import type {
  CalendarEventDto,
  CalendarSourceState,
  UpcomingMeetings,
  UpcomingMeetingsDto,
} from '@oat/services/dto/calendar';

export const CONFERENCE_LABELS: Record<ConferenceProvider, string> = {
  google_meet: 'Google Meet',
  zoom: 'Zoom',
  teams: 'Microsoft Teams',
};

export interface UpcomingMeetingView {
  id: string;
  title: string;
  start: string;
  end: string;
  calendarTitle: string;
  calendarColor: string | null;
  people: number;
  conferenceUrl: string | null;
  conferenceLabel: string | null;
  /** Already started when the list was loaded. */
  inProgress: boolean;
}

export interface UpcomingCalendarData {
  connected: boolean;
  state: CalendarSourceState | undefined;
  meetings: UpcomingMeetingView[];
}

function toMeetingView(event: CalendarEvent | CalendarEventDto, now: number): UpcomingMeetingView {
  const start = new Date(event.start);
  const end = new Date(event.end);
  return {
    id: event.id,
    title: event.title,
    start: start.toISOString(),
    end: end.toISOString(),
    calendarTitle: event.calendar.title,
    calendarColor: event.calendar.color,
    people: event.attendees.length,
    conferenceUrl: event.conferenceUrl,
    conferenceLabel: event.conferenceProvider ? CONFERENCE_LABELS[event.conferenceProvider] : null,
    inProgress: start.getTime() <= now && now < end.getTime(),
  };
}

export function toUpcomingCalendarData(
  { connected, sources, events }: UpcomingMeetings | UpcomingMeetingsDto,
  now: number,
): UpcomingCalendarData {
  return {
    connected,
    state: sources[0]?.state,
    meetings: events.map((e) => toMeetingView(e, now)),
  };
}
