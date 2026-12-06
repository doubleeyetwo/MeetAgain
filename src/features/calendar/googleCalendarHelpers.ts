export type BusyInterval = { start: string; end: string };

const MAX_BUSY_INTERVALS = 1000;
const MAX_IMPORT_CHUNK_MS = 60 * 24 * 60 * 60 * 1000;

export function buildImportRange(now = new Date()) {
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  const end = new Date(start.getTime() + 120 * 24 * 60 * 60 * 1000);
  return { start, end };
}

export function buildImportChunks(start: Date, end: Date): Array<{ start: Date; end: Date }> {
  if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime()) || end <= start) {
    throw new Error('Invalid calendar import range.');
  }
  const chunks: Array<{ start: Date; end: Date }> = [];
  let cursor = new Date(start);
  while (cursor < end) {
    const chunkEnd = new Date(Math.min(cursor.getTime() + MAX_IMPORT_CHUNK_MS, end.getTime()));
    chunks.push({ start: cursor, end: chunkEnd });
    cursor = chunkEnd;
  }
  return chunks;
}

export function parseBusyIntervals(value: unknown): BusyInterval[] {
  if (!Array.isArray(value)) throw new Error('Google returned an invalid calendar response.');
  const busy = value.map((interval) => {
    if (!interval || typeof interval !== 'object') throw new Error('Google returned an invalid busy interval.');
    const { start, end } = interval as Record<string, unknown>;
    if (typeof start !== 'string' || typeof end !== 'string'
      || !Number.isFinite(Date.parse(start)) || !Number.isFinite(Date.parse(end))
      || Date.parse(end) <= Date.parse(start)) {
      throw new Error('Google returned an invalid busy interval.');
    }
    return { start, end };
  });
  if (busy.length > MAX_BUSY_INTERVALS) throw new Error('This calendar has too many busy times to import at once.');
  return busy;
}

export const GOOGLE_FREEBUSY_SCOPE = 'https://www.googleapis.com/auth/calendar.freebusy';
// Lets the import show your own events on your month calendar. Friends see the details only if
// "Make Calendar Private" is off; that is enforced by what is shared, not by this scope.
export const GOOGLE_EVENTS_READONLY_SCOPE = 'https://www.googleapis.com/auth/calendar.events.readonly';

export const GOOGLE_CALENDAR_SCOPES = [GOOGLE_FREEBUSY_SCOPE, GOOGLE_EVENTS_READONLY_SCOPE];

// Google returns granted scopes as one space-separated string.
export function parseGrantedScopes(value: unknown): string[] | undefined {
  if (typeof value !== 'string' || !value.trim()) return undefined;
  return value.trim().split(/\s+/);
}

export type CalendarEventDetail = {
  start: string;
  end: string;
  title: string;
  location?: string;
  attendees?: string[];
};

// Keeps the largest allowed details document (1000 events) well under Firestore's 1 MiB limit.
export const MAX_EVENT_DETAILS = 1000;
const MAX_TITLE_LENGTH = 100;
const MAX_LOCATION_LENGTH = 100;
const MAX_ATTENDEES = 8;
const MAX_ATTENDEE_NAME_LENGTH = 60;
const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function clipText(value: string, maxLength: number) {
  const trimmed = value.trim();
  return trimmed.length > maxLength ? `${trimmed.slice(0, maxLength - 1)}…` : trimmed;
}

function googleEventTime(value: unknown): string | null {
  if (!isRecord(value)) return null;
  if (typeof value.dateTime === 'string' && Number.isFinite(Date.parse(value.dateTime))) {
    return new Date(value.dateTime).toISOString();
  }
  // All-day events carry a date only; place them at local midnight like the free/busy import.
  const match = typeof value.date === 'string' ? DATE_ONLY.exec(value.date) : null;
  if (!match) return null;
  const local = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return Number.isFinite(local.getTime()) ? local.toISOString() : null;
}

// Converts Google Calendar event items into the details friends may see.
// Skips the same events Google's free/busy query ignores: cancelled, "show as free", and declined.
export function parseCalendarEvents(value: unknown): CalendarEventDetail[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw new Error('Google returned an invalid calendar response.');
  const events: CalendarEventDetail[] = [];
  for (const item of value) {
    if (!isRecord(item) || item.status === 'cancelled' || item.transparency === 'transparent') continue;
    const attendees = Array.isArray(item.attendees) ? item.attendees.filter(isRecord) : [];
    if (attendees.some((attendee) => attendee.self === true && attendee.responseStatus === 'declined')) continue;
    const start = googleEventTime(item.start);
    const end = googleEventTime(item.end);
    if (!start || !end || Date.parse(end) <= Date.parse(start)) continue;
    const title = typeof item.summary === 'string' && item.summary.trim() ? item.summary : '(No title)';
    const event: CalendarEventDetail = { start, end, title: clipText(title, MAX_TITLE_LENGTH) };
    if (typeof item.location === 'string' && item.location.trim()) {
      event.location = clipText(item.location, MAX_LOCATION_LENGTH);
    }
    const names = attendees
      .filter((attendee) => attendee.self !== true && attendee.resource !== true)
      .map((attendee) => (typeof attendee.displayName === 'string' && attendee.displayName.trim()
        ? attendee.displayName
        : typeof attendee.email === 'string' ? attendee.email : ''))
      .filter((name) => name.trim())
      .slice(0, MAX_ATTENDEES)
      .map((name) => clipText(name, MAX_ATTENDEE_NAME_LENGTH));
    if (names.length) event.attendees = names;
    events.push(event);
  }
  return events;
}

// Validates a stored details list. Returns null for anything malformed so callers fall back to "Busy".
export function parseStoredEventDetails(value: unknown): CalendarEventDetail[] | null {
  if (!Array.isArray(value) || value.length > MAX_EVENT_DETAILS) return null;
  const events: CalendarEventDetail[] = [];
  for (const item of value) {
    if (!isRecord(item)) return null;
    const { start, end, title, location, attendees } = item;
    if (typeof start !== 'string' || typeof end !== 'string' || typeof title !== 'string'
      || !Number.isFinite(Date.parse(start)) || !Number.isFinite(Date.parse(end))
      || Date.parse(end) <= Date.parse(start)) return null;
    if (location !== undefined && typeof location !== 'string') return null;
    if (attendees !== undefined && (!Array.isArray(attendees) || attendees.some((name) => typeof name !== 'string'))) return null;
    const event: CalendarEventDetail = { start, end, title };
    if (typeof location === 'string' && location) event.location = location;
    if (Array.isArray(attendees) && attendees.length) event.attendees = attendees as string[];
    events.push(event);
  }
  return events;
}

function isCalendarDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }

  const date = new Date(`${value}T00:00:00Z`);
  // Reject dates JavaScript silently rolls into the next month.
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export function parseGoogleAllDayEvent(value: unknown) {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return null;
  }
  const { id, summary, start, end } = value as Record<string, unknown>;
  if (typeof id !== 'string' || id.trim() === '') {
    return null;
  }

  if (
    typeof start !== 'object' || start === null || Array.isArray(start) ||
    typeof end !== 'object' || end === null || Array.isArray(end)
  ) {
    return null;
  }

  const startDate = (start as Record<string, unknown>).date;
  const endDate = (end as Record<string, unknown>).date;

  if (!isCalendarDate(startDate) || !isCalendarDate(endDate) || endDate <= startDate) {
    return null;
  }

  const title = typeof summary === 'string' ? summary.trim() : '';

  return {
    id,
    title: title || 'Untitled event',
    startDate,
    endDateExclusive: endDate,
  };
}

export function parseGoogleTimedEvent(value: unknown) {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return null;
  }
  const { id, summary, start, end } = value as Record<string, unknown>;
  if (typeof id !== 'string' || id.trim() === '') {
    return null;
  }

  if (
    typeof start !== 'object' || start === null || Array.isArray(start) ||
    typeof end !== 'object' || end === null || Array.isArray(end)
  ) {
    return null;
  }

  const startDateTime = (start as Record<string, unknown>).dateTime;
  const endDateTime = (end as Record<string, unknown>).dateTime;

  if (typeof startDateTime !== 'string' || typeof endDateTime !== 'string') {
    return null;
  }

  const startMs = Date.parse(startDateTime);
  const endMs = Date.parse(endDateTime);

  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) {
    return null;
  }

  const title = typeof summary === 'string' ? summary.trim() : '';

  return {
    id,
    title: title || 'Untitled event',
    startDateTime,
    endDateTimeExclusive: endDateTime,
  };
}

export function parseGoogleEvents(items: unknown[]) {
  return items.flatMap((item) => {
    const event = parseGoogleAllDayEvent(item) ?? parseGoogleTimedEvent(item);

    return event === null ? [] : [event];
  });
}
