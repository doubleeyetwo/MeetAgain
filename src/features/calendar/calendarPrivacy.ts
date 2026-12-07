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

// One plan on a friend's calendar, for the month calendar and Day View. title is null when that
// friend's calendar is private: the block is shown as an unlabeled "Busy" block, and it never has
// a location or attendees.
export type CalendarBlock = TimeBlock & { title: string | null; location?: string; attendees?: string[] };

// Builds the blocks a friend's calendar shows within [rangeStart, rangeEnd). Event titles,
// locations, and attendees are used only when `details` is non-null, which happens only when that
// friend turned "Make Calendar Private" off. Otherwise each busy time becomes a block with no title,
// location, or attendees.
export function buildCalendarBlocks(
  busy: readonly BusyInterval[],
  details: readonly CalendarEventDetail[] | null,
  rangeStart: number,
  rangeEnd: number,
): CalendarBlock[] {
  if (!details) return mergeBusyIntervals(busy, rangeStart, rangeEnd).map((block) => ({ ...block, title: null }));
  return details
    .map((event) => {
      const block: CalendarBlock = {
        start: Math.max(rangeStart, Date.parse(event.start)),
        end: Math.min(rangeEnd, Date.parse(event.end)),
        title: event.title,
      };
      if (event.location) block.location = event.location;
      if (event.attendees?.length) block.attendees = [...event.attendees];
      return block;
    })
    .filter((block) => block.start < block.end)
    .sort((a, b) => a.start - b.start);
}
