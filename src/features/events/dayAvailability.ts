import type { CalendarSnapshot } from '@/features/calendar/googleCalendar';

export const availabilityWindows = [
  { label: 'Morning', startHour: 7, endHour: 12 },
  { label: 'Afternoon', startHour: 12, endHour: 17 },
  { label: 'Evening', startHour: 17, endHour: 24 },
] as const;

type AvailabilityWindow = typeof availabilityWindows[number]['label'];
const HIGH_AVAILABILITY_PERCENT = 85;
const MIN_ICON_AVAILABILITY_PERCENT = 20;
const MIN_ICON_GAP = 60 * 60_000;
const ALWAYS_SHOW_GAP = 3 * MIN_ICON_GAP;

export function getDayAvailability(date: Date, calendars: readonly (CalendarSnapshot | null)[]) {
  // Use local time. The exclusive midnight endpoint includes the full 11:59 p.m. minute.
  const atHour = (hour: number) => new Date(date.getFullYear(), date.getMonth(), date.getDate(), hour).getTime();
  const start = atHour(availabilityWindows[0].startHour);
  const end = atHour(availabilityWindows[2].endHour);
  const iconWindows: AvailabilityWindow[] = [];
  let unknown = 0;
  const busyIntervals: { start: number; end: number }[] = [];

  for (const calendar of calendars) {
    // A calendar must cover the entire planning window to count toward availability.
    if (!calendar || calendar.rangeStart.getTime() > start || calendar.rangeEnd.getTime() < end) {
      unknown++;
      continue;
    }

    for (const block of calendar.busy) {
      // Clip the busy block to this day and skip empty intersections.
      const clippedStart = Math.max(start, Date.parse(block.start));
      const clippedEnd = Math.min(end, Date.parse(block.end));
      if (clippedStart < clippedEnd) {
        busyIntervals.push({ start: clippedStart, end: clippedEnd });
      }
    }
  }

  if (unknown === calendars.length) {
    return { freePercentage: null, unknown, shade: null, iconWindows } as const;
  }

  busyIntervals.sort((a, b) => a.start - b.start);
  let busyDuration = 0;
  let coveredUntil = start;
  let longestFreeGap = 0;
  const freeGaps: { start: number; end: number }[] = [];
  for (const interval of busyIntervals) {
    // A gap before the next busy interval is uninterrupted shared free time.
    longestFreeGap = Math.max(longestFreeGap, interval.start - coveredUntil);
    if (interval.start > coveredUntil) freeGaps.push({ start: coveredUntil, end: interval.start });
    // Earlier intervals already account for time up to coveredUntil wherever they overlap.
    const newBusyStart = Math.max(interval.start, coveredUntil);
    busyDuration += Math.max(0, interval.end - newBusyStart);
    coveredUntil = Math.max(coveredUntil, interval.end);
  }
  longestFreeGap = Math.max(longestFreeGap, end - coveredUntil);
  if (end > coveredUntil) freeGaps.push({ start: coveredUntil, end });

  const windowDuration = end - start;
  const freePercentage = (windowDuration - busyDuration) / windowDuration * 100;
  const shade = longestFreeGap < 30 * 60_000 ? null
    : freePercentage >= HIGH_AVAILABILITY_PERCENT ? 'high'
    : freePercentage >= 60 ? 'medium'
    : freePercentage > 0 ? 'low'
    : null;
  if (freePercentage >= MIN_ICON_AVAILABILITY_PERCENT) {
    const scores = availabilityWindows.map(({ label, startHour, endHour }) => {
      const windowStart = atHour(startHour);
      const windowEnd = atHour(endHour);
      let freeDuration = 0;
      let longestGap = 0;
      for (const gap of freeGaps) {
        const overlap = Math.max(0, Math.min(gap.end, windowEnd) - Math.max(gap.start, windowStart));
        freeDuration += overlap;
        longestGap = Math.max(longestGap, overlap);
      }
      return { label, longestGap, fractionFree: freeDuration / (windowEnd - windowStart) };
    }).filter(({ longestGap }) => longestGap >= MIN_ICON_GAP);

    const bestScore = Math.max(...scores.map(({ fractionFree }) => fractionFree));
    for (const { label, longestGap, fractionFree } of scores) {
      if (fractionFree === bestScore || longestGap >= ALWAYS_SHOW_GAP) iconWindows.push(label);
    }
  }

  return { freePercentage, unknown, shade, iconWindows } as const;
}
