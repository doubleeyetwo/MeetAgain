import { deleteDoc, doc, getDoc, getDocFromServer, serverTimestamp, setDoc, Timestamp, writeBatch } from 'firebase/firestore';
import { db } from '@/config/firebase';
import { collections } from '@/data/firestorePaths';
import { CalendarPrivacy, parseCalendarPrivacy } from '@/features/calendar/calendarPrivacy';
import {
  buildImportChunks,
  buildImportRange,
  BusyInterval,
  CalendarEventDetail,
  MAX_EVENT_DETAILS,
  parseBusyIntervals,
  parseCalendarEvents,
  parseGoogleAllDayEvent,
  parseGoogleEvents,
  parseGoogleTimedEvent,
  parseStoredEventDetails,
} from '@/features/calendar/googleCalendarHelpers';
import { clearGoogleCalendarToken } from '@/features/calendar/googleCalendarTokenCache';

export { buildImportChunks, buildImportRange, parseBusyIntervals } from '@/features/calendar/googleCalendarHelpers';
export type { BusyInterval, CalendarEventDetail } from '@/features/calendar/googleCalendarHelpers';

export type CalendarSnapshot = {
  rangeStart: Date;
  rangeEnd: Date;
  busy: BusyInterval[];
  lastUpdated: Date | null;
};

export type CalendarDetailsSnapshot = {
  rangeStart: Date;
  rangeEnd: Date;
  events: CalendarEventDetail[];
};

const FREEBUSY_URL = 'https://www.googleapis.com/calendar/v3/freeBusy';
const EVENTS_URL = 'https://www.googleapis.com/calendar/v3/calendars/primary/events';
// id is needed for your own month calendar; the rest also feeds the details friends may see.
const EVENT_FIELDS = 'nextPageToken,items(id,status,transparency,summary,location,start,end,attendees(self,resource,displayName,email,responseStatus))';

async function throwGoogleError(uid: string, response: Response): Promise<never> {
  if (response.status === 401 || response.status === 403) {
    clearGoogleCalendarToken(uid);
    throw new Error('Google access expired or was denied. Import again and grant calendar access.');
  }
  let detail = '';
  try {
    const error = await response.json() as { error?: { message?: unknown } };
    if (typeof error.error?.message === 'string') detail = ` ${error.error.message}`;
  } catch { /* Keep the HTTP status when Google returns no JSON body. */ }
  throw new Error(`Google Calendar could not be imported (HTTP ${response.status}).${detail}`);
}

// Built by hand because React Native's URLSearchParams is incomplete on some platforms.
function queryString(params: Record<string, string>) {
  return Object.entries(params).map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(value)}`).join('&');
}

// Downloads the raw Google event items once per import. Both the owner's month calendar and the
// details shared with friends are parsed from this one list.
async function fetchGoogleEvents(uid: string, accessToken: string, start: Date, end: Date): Promise<unknown[]> {
  const items: unknown[] = [];
  let pageToken: string | undefined;
  do {
    const params: Record<string, string> = {
      timeMin: start.toISOString(),
      timeMax: end.toISOString(),
      singleEvents: 'true',
      orderBy: 'startTime',
      maxResults: '250',
      fields: EVENT_FIELDS,
    };
    if (pageToken) params.pageToken = pageToken;
    const response = await fetch(`${EVENTS_URL}?${queryString(params)}`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!response.ok) await throwGoogleError(uid, response);
    const result = await response.json() as { items?: unknown; nextPageToken?: unknown };
    const pageItems = result.items ?? [];
    if (!Array.isArray(pageItems)) throw new Error('Google returned an invalid calendar response.');
    items.push(...pageItems);
    if (items.length > MAX_EVENT_DETAILS) throw new Error('This calendar has too many events to import at once.');
    pageToken = typeof result.nextPageToken === 'string' && result.nextPageToken ? result.nextPageToken : undefined;
  } while (pageToken);
  return items;
}

// includeEvents: Google granted read-only event access, so your events are saved for your own
// month calendar (owner-only). shareDetails: "Make Calendar Private" is off, so the same events are
// also saved where accepted friends may read them. Whatever is not saved this time is deleted in
// the same write, so no stale copy outlives an import.
export async function importGoogleCalendar(
  uid: string,
  accessToken: string,
  now = new Date(),
  { includeEvents = false, shareDetails = false }: { includeEvents?: boolean; shareDetails?: boolean } = {},
): Promise<void> {
  if (!uid || !accessToken) throw new Error('Sign in to Google Calendar and try again.');
  const { start, end } = buildImportRange(now);
  const busy: BusyInterval[] = [];
  for (const chunk of buildImportChunks(start, end)) {
    const response = await fetch(FREEBUSY_URL, {
      method: 'POST',
      headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        timeMin: chunk.start.toISOString(),
        timeMax: chunk.end.toISOString(),
        timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
        items: [{ id: 'primary' }],
      }),
    });
    if (!response.ok) await throwGoogleError(uid, response);
    const result = await response.json() as { calendars?: { primary?: { busy?: unknown; errors?: unknown[] } } };
    if (result.calendars?.primary?.errors?.length) throw new Error('Google could not read your primary calendar. Check access and try again.');
    busy.push(...parseBusyIntervals(result.calendars?.primary?.busy));
    if (busy.length > 1000) throw new Error('This calendar has too many busy times to import at once.');
  }
  const rawEvents = includeEvents ? await fetchGoogleEvents(uid, accessToken, start, end) : null;

  const snapshotFields = {
    rangeStart: Timestamp.fromDate(start),
    rangeEnd: Timestamp.fromDate(end),
    lastUpdated: serverTimestamp(),
  };
  const batch = writeBatch(db);
  batch.set(doc(db, 'calendarImports', uid), { ...snapshotFields, busy });

  const ownEventsRef = doc(db, 'calendarEventImports', uid);
  if (rawEvents) batch.set(ownEventsRef, { ...snapshotFields, events: parseGoogleEvents(rawEvents) });
  else batch.delete(ownEventsRef);

  const detailsRef = doc(db, 'calendarDetails', uid);
  if (rawEvents && shareDetails) batch.set(detailsRef, { ...snapshotFields, events: parseCalendarEvents(rawEvents) });
  else batch.delete(detailsRef);

  await batch.commit();
}

export async function getGoogleCalendarSnapshot(uid: string, source: 'default' | 'server' = 'default'): Promise<CalendarSnapshot | null> {
  const ref = doc(db, 'calendarImports', uid);
  const snapshot = await (source === 'server' ? getDocFromServer(ref) : getDoc(ref));
  if (!snapshot.exists()) return null;
  const data = snapshot.data();
  if (!(data.rangeStart instanceof Timestamp) || !(data.rangeEnd instanceof Timestamp)) return null;
  let busy: BusyInterval[];
  try {
    busy = parseBusyIntervals(data.busy);
  } catch {
    return null;
  }
  return {
    rangeStart: data.rangeStart.toDate(),
    rangeEnd: data.rangeEnd.toDate(),
    busy,
    lastUpdated: data.lastUpdated instanceof Timestamp ? data.lastUpdated.toDate() : null,
  };
}

// The signed-in user's own imported events, for their month calendar. Owner-only in the rules.
export async function getImportedGoogleEvents(uid: string) {
  const snapshot = await getDoc(doc(db, 'calendarEventImports', uid));
  if (!snapshot.exists()) return [];

  const { events } = snapshot.data();
  if (!Array.isArray(events)) throw new Error('The saved Google Calendar events are invalid. Refresh the import in Settings.');

  return events.flatMap((value: unknown) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return [];

    const { id, title, startDate, endDateExclusive, startDateTime, endDateTimeExclusive } = value as Record<string, unknown>;
    // Reuse the import validators for the normalized fields stored in Firestore.
    const event = parseGoogleAllDayEvent({ id, summary: title, start: { date: startDate }, end: { date: endDateExclusive } })
      ?? parseGoogleTimedEvent({ id, summary: title, start: { dateTime: startDateTime }, end: { dateTime: endDateTimeExclusive } });
    return event ? [event] : [];
  });
}

// Event details another member may see. Always read from the server: the Firestore rules deny the
// read while the owner's calendar is private, and a cached copy must not outlive that change.
// Returns null when the details are hidden, missing, or unreadable, so callers show plain "Busy" blocks.
export async function getSharedCalendarDetails(uid: string): Promise<CalendarDetailsSnapshot | null> {
  let snapshot;
  try {
    snapshot = await getDocFromServer(doc(db, 'calendarDetails', uid));
  } catch {
    return null;
  }
  if (!snapshot.exists()) return null;
  const data = snapshot.data();
  if (!(data.rangeStart instanceof Timestamp) || !(data.rangeEnd instanceof Timestamp)) return null;
  const events = parseStoredEventDetails(data.events);
  if (!events) return null;
  return { rangeStart: data.rangeStart.toDate(), rangeEnd: data.rangeEnd.toDate(), events };
}

export async function getCalendarPrivacy(uid: string): Promise<CalendarPrivacy> {
  const snapshot = await getDocFromServer(doc(db, collections.users, uid));
  return parseCalendarPrivacy(snapshot.exists() ? snapshot.data().calendarPrivacy : undefined);
}

// Making the calendar private also deletes saved event details in the same write,
// so nothing beyond busy/free times stays stored for friends to read.
export async function setCalendarPrivacy(uid: string, privacy: CalendarPrivacy): Promise<void> {
  const batch = writeBatch(db);
  batch.update(doc(db, collections.users, uid), { calendarPrivacy: privacy });
  if (privacy === 'busy-only') batch.delete(doc(db, 'calendarDetails', uid));
  await batch.commit();
}

export async function getCalendarSharing(uid: string): Promise<boolean> {
  return (await getDoc(doc(db, 'calendarSharing', uid))).exists();
}

export async function setCalendarSharing(uid: string, enabled: boolean): Promise<void> {
  const preference = doc(db, 'calendarSharing', uid);
  if (enabled) {
    await setDoc(preference, { enabled: true });
  } else {
    await deleteDoc(preference);
  }
}

export async function disconnectGoogleCalendar(uid: string): Promise<void> {
  clearGoogleCalendarToken(uid);
  const batch = writeBatch(db);
  batch.delete(doc(db, 'calendarImports', uid));
  batch.delete(doc(db, 'calendarEventImports', uid));
  batch.delete(doc(db, 'calendarDetails', uid));
  batch.delete(doc(db, 'calendarSharing', uid));
  await batch.commit();
}
