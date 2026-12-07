// Day View: the plans on one date for the people in the Calendar tab's filter.
import type { CalendarBlock } from './calendarPrivacy';

export type PlanPerson = { key: string; name: string; photoURI: string | null };

export type PlanSource = 'meetagain' | 'google' | 'friend';

// One copy of a plan as one calendar shows it. The same plan can be on several calendars.
export type CalendarPlan = {
  id: string;
  source: PlanSource;
  // Whose calendar this copy is on: the signed-in user's uid or a friend's uid.
  ownerId: string;
  // null for a busy-only block from a private calendar (Calendar Privacy #37): only the time shows.
  title: string | null;
  start: number;
  // Exclusive.
  end: number;
  // A date-only Google Calendar event.
  allDay?: boolean;
  location?: string;
  attendees?: PlanPerson[];
  // Attendees with no preview to show, counted in the "+N" bubble.
  hiddenAttendeeCount?: number;
  color: string;
  // MeetAgain events open Event Details when tapped.
  eventId?: string;
};

export type DayPlan = Omit<CalendarPlan, 'ownerId' | 'allDay'> & {
  // Every calendar in the filter this plan is on.
  ownerIds: string[];
  // The part of the plan inside the selected day.
  displayStart: number;
  displayEnd: number;
  // Shown in the all-day row instead of on the timeline.
  allDay: boolean;
};

export type DayBounds = { start: number; end: number };

const HOUR_MS = 60 * 60 * 1000;
const DATE_KEY = /^(\d{4})-(\d{2})-(\d{2})$/;
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export function formatDateKey(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

// The route param is a local calendar date, so a time zone change cannot move it to another day.
export function parseDateKey(value: unknown): Date | null {
  const match = typeof value === 'string' ? DATE_KEY.exec(value) : null;
  if (!match) return null;
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  // Reject dates JavaScript would roll into the next month, such as 2026-02-31.
  return formatDateKey(date) === value ? date : null;
}

// Local midnight to the next local midnight, so a daylight-saving day is 23 or 25 hours long.
export function getDayBounds(date: Date): DayBounds {
  return {
    start: new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime(),
    end: new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1).getTime(),
  };
}

function ordinal(day: number) {
  const lastTwo = day % 100;
  if (lastTwo >= 11 && lastTwo <= 13) return `${day}th`;
  return `${day}${['th', 'st', 'nd', 'rd'][day % 10] ?? 'th'}`;
}

// "April 10th, 2026"
export function formatDayTitle(date: Date): string {
  return `${MONTHS[date.getMonth()]} ${ordinal(date.getDate())}, ${date.getFullYear()}`;
}

export function formatWeekday(date: Date): string {
  return WEEKDAYS[date.getDay()];
}

function shortDate(date: Date) {
  return `${MONTHS[date.getMonth()].slice(0, 3)} ${date.getDate()}`;
}

// Built by hand: Intl output varies by platform (some insert a narrow no-break space before AM).
function clock(date: Date) {
  const hours = date.getHours();
  return {
    time: `${hours % 12 || 12}:${String(date.getMinutes()).padStart(2, '0')}`,
    meridiem: hours < 12 ? 'AM' : 'PM',
  };
}

export function formatHourLabel(date: Date): string {
  const hours = date.getHours();
  return `${hours % 12 || 12} ${hours < 12 ? 'AM' : 'PM'}`;
}

function isLocalMidnight(date: Date) {
  return date.getHours() === 0 && date.getMinutes() === 0 && date.getSeconds() === 0 && date.getMilliseconds() === 0;
}

function sameDate(a: Date, b: Date) {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

// "9:00 – 10:30 AM". A plan that crosses midnight names the other day, so its real times stay visible
// even though the timeline shows only the part inside the selected day.
export function formatPlanTime(plan: { start: number; end: number }, day: DayBounds): string {
  const start = new Date(plan.start);
  const end = new Date(plan.end);
  if (isLocalMidnight(start) && isLocalMidnight(end)) {
    const lastDay = new Date(end.getFullYear(), end.getMonth(), end.getDate() - 1);
    return sameDate(start, lastDay) ? 'All day' : `${shortDate(start)} – ${shortDate(lastDay)}`;
  }
  const from = clock(start);
  const to = clock(end);
  const startsToday = plan.start >= day.start;
  const endsToday = plan.end <= day.end;
  if (startsToday && endsToday) {
    return from.meridiem === to.meridiem
      ? `${from.time} – ${to.time} ${to.meridiem}`
      : `${from.time} ${from.meridiem} – ${to.time} ${to.meridiem}`;
  }
  const fromText = `${startsToday ? '' : `${shortDate(start)}, `}${from.time} ${from.meridiem}`;
  const toText = `${endsToday ? '' : `${shortDate(end)}, `}${to.time} ${to.meridiem}`;
  return `${fromText} – ${toText}`;
}

// Who the timeline covers, under the date: "Your calendar", "You and Ryan", "You, Ryan, and 2 others".
export function describeFilter(friendNames: readonly string[]): string {
  if (friendNames.length === 0) return 'Your calendar';
  if (friendNames.length === 1) return `You and ${friendNames[0]}`;
  if (friendNames.length === 2) return `You, ${friendNames[0]}, and ${friendNames[1]}`;
  return `You, ${friendNames[0]}, and ${friendNames.length - 1} others`;
}

type GoogleEventLike = { id: string; title: string } & (
  | { startDate: string; endDateExclusive: string }
  | { startDateTime: string; endDateTimeExclusive: string }
);

// One of the signed-in user's own imported Google Calendar events.
export function googleEventPlan(event: GoogleEventLike, ownerId: string, color: string): CalendarPlan {
  const base = { id: `google:${event.id}`, source: 'google' as const, ownerId, title: event.title, color };
  if ('startDate' in event) {
    // Date-only events cover whole local days, like on the month calendar.
    return {
      ...base,
      start: new Date(`${event.startDate}T00:00:00`).getTime(),
      end: new Date(`${event.endDateExclusive}T00:00:00`).getTime(),
      allDay: true,
    };
  }
  return { ...base, start: Date.parse(event.startDateTime), end: Date.parse(event.endDateTimeExclusive) };
}

export type MeetAgainEventLike = {
  id: string;
  title: string;
  start: Date;
  end: Date;
  locationName?: string;
  participantIds: readonly string[];
};

// A MeetAgain event the signed-in user is part of. Attendee previews leave out the viewer and show
// the people we have a profile for; the rest are counted in "+N".
export function meetAgainPlan(
  event: MeetAgainEventLike,
  viewerId: string,
  color: string,
  findPerson: (uid: string) => PlanPerson | null,
): CalendarPlan {
  const others = [...new Set(event.participantIds)].filter((uid) => uid !== viewerId);
  const attendees = others.flatMap((uid) => {
    const person = findPerson(uid);
    return person ? [person] : [];
  });
  const plan: CalendarPlan = {
    id: `meetagain:${event.id}`,
    source: 'meetagain',
    ownerId: viewerId,
    title: event.title.trim() || 'Untitled event',
    start: event.start.getTime(),
    end: event.end.getTime(),
    color,
    eventId: event.id,
  };
  if (event.locationName?.trim()) plan.location = event.locationName.trim();
  if (attendees.length) plan.attendees = attendees;
  if (others.length > attendees.length) plan.hiddenAttendeeCount = others.length - attendees.length;
  return plan;
}

// A friend's shared calendar. A block without a title is busy-only, so it never carries a location
// or attendees, even if a caller passed some.
export function friendCalendarPlans(ownerId: string, color: string, blocks: readonly CalendarBlock[]): CalendarPlan[] {
  return blocks.map((block, index) => {
    const plan: CalendarPlan = {
      id: `friend:${ownerId}:${index}`,
      source: 'friend',
      ownerId,
      title: block.title,
      start: block.start,
      end: block.end,
      color,
    };
    if (block.title === null) return plan;
    if (block.location) plan.location = block.location;
    if (block.attendees?.length) {
      plan.attendees = block.attendees.map((name, attendeeIndex) => ({ key: `${plan.id}:${attendeeIndex}`, name, photoURI: null }));
    }
    return plan;
  });
}

// When copies of one plan merge, the richest copy leads: MeetAgain events open Event Details and
// carry attendee photos, and your own Google events come before a friend's copy.
const SOURCE_ORDER: Record<PlanSource, number> = { meetagain: 0, google: 1, friend: 2 };

// Copies of one plan on different calendars share a start, an end, and a title. Busy-only blocks
// match only other busy-only blocks: pairing one with a titled plan would reveal what a private
// friend is doing.
function planKey(plan: CalendarPlan) {
  const label = plan.title === null ? 'busy' : `plan:${plan.title.trim().toLocaleLowerCase()}`;
  return `${plan.start}|${plan.end}|${label}`;
}

// The plans to show on one day for the calendars in the filter: each plan once, cut to the part
// inside the day, in start order.
export function collectDayPlans(
  plans: readonly CalendarPlan[],
  day: DayBounds,
  ownerIds: ReadonlySet<string>,
): DayPlan[] {
  const merged = new Map<string, DayPlan>();
  const visible = plans
    .filter((plan) => ownerIds.has(plan.ownerId) && plan.start < day.end && plan.end > day.start)
    .sort((a, b) => SOURCE_ORDER[a.source] - SOURCE_ORDER[b.source]);
  for (const plan of visible) {
    const key = planKey(plan);
    const existing = merged.get(key);
    if (existing) {
      if (!existing.ownerIds.includes(plan.ownerId)) existing.ownerIds.push(plan.ownerId);
      existing.location ??= plan.location;
      existing.eventId ??= plan.eventId;
      if (!existing.attendees?.length && plan.attendees?.length) {
        existing.attendees = plan.attendees;
        existing.hiddenAttendeeCount = plan.hiddenAttendeeCount;
      }
      continue;
    }
    const { ownerId, allDay, ...details } = plan;
    const displayStart = Math.max(plan.start, day.start);
    const displayEnd = Math.min(plan.end, day.end);
    merged.set(key, {
      ...details,
      ownerIds: [ownerId],
      displayStart,
      displayEnd,
      // A plan that fills the whole day reads better in the all-day row than as a 24-hour block.
      allDay: !!allDay || (displayStart === day.start && displayEnd === day.end),
    });
  }
  return [...merged.values()].sort((a, b) => (
    a.displayStart - b.displayStart
    || b.displayEnd - a.displayEnd
    || (a.title ?? '').localeCompare(b.title ?? '')
  ));
}

export type TimelineMetrics = {
  hourHeight: number;
  // Short plans are drawn at least this tall so their title fits.
  minHeight: number;
};

export type TimelineItem = {
  plan: DayPlan;
  top: number;
  height: number;
  // Plans that overlap split the width into columns, so each stays readable.
  column: number;
  // Columns this plan covers, widening into neighbors that are free for its whole height.
  columnSpan: number;
  columnCount: number;
};

type Placement = TimelineItem & { from: number; to: number };

function overlaps(a: Placement, b: Placement) {
  return a.from < b.to && b.from < a.to;
}

// Places the day's timed plans. Overlap is judged on the drawn height, so two short plans whose
// cards would touch are put side by side instead of on top of each other.
export function layoutDayTimeline(plans: readonly DayPlan[], day: DayBounds, { hourHeight, minHeight }: TimelineMetrics): TimelineItem[] {
  const minDuration = (minHeight / hourHeight) * HOUR_MS;
  const toPixels = (ms: number) => (ms / HOUR_MS) * hourHeight;
  const placements = plans
    .filter((plan) => !plan.allDay)
    .map((plan): Placement => {
      let from = plan.displayStart;
      let to = Math.max(plan.displayEnd, from + minDuration);
      // A short plan right before midnight grows upward so it stays inside the day.
      if (to > day.end) {
        from = Math.max(day.start, from - (to - day.end));
        to = day.end;
      }
      return { plan, from, to, top: toPixels(from - day.start), height: toPixels(to - from), column: 0, columnSpan: 1, columnCount: 1 };
    })
    .sort((a, b) => a.from - b.from || b.to - a.to);

  const items: TimelineItem[] = [];
  let group: Placement[] = [];
  let columnEnds: number[] = [];
  let groupEnd = -Infinity;
  const finishGroup = () => {
    for (const item of group) {
      item.columnCount = columnEnds.length;
      while (
        item.column + item.columnSpan < columnEnds.length
        && !group.some((other) => other.column === item.column + item.columnSpan && overlaps(other, item))
      ) {
        item.columnSpan += 1;
      }
      const { from: _from, to: _to, ...placed } = item;
      items.push(placed);
    }
    group = [];
    columnEnds = [];
    groupEnd = -Infinity;
  };
  for (const item of placements) {
    // Plans join a group while they overlap any plan already in it.
    if (item.from >= groupEnd) finishGroup();
    const freeColumn = columnEnds.findIndex((end) => end <= item.from);
    item.column = freeColumn === -1 ? columnEnds.length : freeColumn;
    columnEnds[item.column] = item.to;
    groupEnd = Math.max(groupEnd, item.to);
    group.push(item);
  }
  finishGroup();
  return items;
}

// One label per hour from local midnight. A daylight-saving day repeats or skips an hour here.
export function getHourMarks(day: DayBounds): Array<{ time: number; label: string }> {
  const marks: Array<{ time: number; label: string }> = [];
  for (let time = day.start; time < day.end; time += HOUR_MS) {
    marks.push({ time, label: formatHourLabel(new Date(time)) });
  }
  return marks;
}

// Where the timeline opens: just above the first timed plan, else the current hour today, else 8 AM.
export function getInitialScrollTime(plans: readonly DayPlan[], day: DayBounds, now: number): number {
  const firstTimed = plans.find((plan) => !plan.allDay);
  if (firstTimed) return Math.max(day.start, firstTimed.displayStart - HOUR_MS / 2);
  if (now >= day.start && now < day.end) return Math.max(day.start, now - HOUR_MS);
  const eightAm = new Date(day.start);
  eightAm.setHours(8);
  return eightAm.getTime();
}
