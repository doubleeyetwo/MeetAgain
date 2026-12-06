import type { BusyInterval, CalendarEventDetail } from './googleCalendarHelpers';

// Stored on users/{uid}.calendarPrivacy.
// 'busy-only': others see unlabeled "Busy" blocks (the "Make Calendar Private" switch is on).
// 'details': accepted friends also see event titles, locations, and attendees.
export type CalendarPrivacy = 'busy-only' | 'details';

// A missing or unknown value means private, so accounts created before this setting stay private.
export const DEFAULT_CALENDAR_PRIVACY: CalendarPrivacy = 'busy-only';

export function parseCalendarPrivacy(value: unknown): CalendarPrivacy {
  return value === 'details' ? 'details' : DEFAULT_CALENDAR_PRIVACY;
}

export type TimeBlock = { start: number; end: number };

// Clips busy intervals to [rangeStart, rangeEnd) and merges overlapping or touching ones.
export function mergeBusyIntervals(busy: readonly BusyInterval[], rangeStart: number, rangeEnd: number): TimeBlock[] {
  const clipped = busy.map((interval) => ({
    start: Math.max(rangeStart, Date.parse(interval.start)),
    end: Math.min(rangeEnd, Date.parse(interval.end)),
  })).filter((block) => block.start < block.end).sort((a, b) => a.start - b.start);
  const merged: TimeBlock[] = [];
  for (const block of clipped) {
    const last = merged[merged.length - 1];
    if (last && block.start <= last.end) last.end = Math.max(last.end, block.end);
    else merged.push({ ...block });
  }
  return merged;
}

export type VisibleEvent = {
  title: string;
  start: number;
  end: number;
  location?: string;
  attendees?: string[];
};

// An empty events list renders as a plain "Busy" block.
export type MemberBusyBlock = TimeBlock & { events: VisibleEvent[] };

// Builds the blocks shown for another member's calendar. Event details are attached only when
// `details` is non-null, which happens only when that member turned "Make Calendar Private" off.
// Otherwise every block carries no title, location, or attendees.
export function buildMemberBusyBlocks(
  busy: readonly BusyInterval[],
  details: readonly CalendarEventDetail[] | null,
  rangeStart: number,
  rangeEnd: number,
): MemberBusyBlock[] {
  const blocks = mergeBusyIntervals(busy, rangeStart, rangeEnd);
  if (!details) return blocks.map((block) => ({ ...block, events: [] }));
  const events = details
    .map((event) => ({ ...event, startMs: Date.parse(event.start), endMs: Date.parse(event.end) }))
    .sort((a, b) => a.startMs - b.startMs);
  return blocks.map((block) => ({
    ...block,
    events: events
      .filter((event) => event.startMs < block.end && event.endMs > block.start)
      .map(({ title, startMs, endMs, location, attendees }) => {
        const visible: VisibleEvent = { title, start: startMs, end: endMs };
        if (location) visible.location = location;
        if (attendees?.length) visible.attendees = [...attendees];
        return visible;
      }),
  }));
}
