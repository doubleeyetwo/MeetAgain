import { deleteDoc, doc, getDoc, getDocFromServer, serverTimestamp, setDoc, Timestamp, writeBatch } from 'firebase/firestore';
import { db } from '@/config/firebase';
import { buildImportChunks, buildImportRange, BusyInterval, parseBusyIntervals, parseGoogleAllDayEvent, parseGoogleEvents, parseGoogleTimedEvent } from '@/features/calendar/googleCalendarHelpers';
import { clearGoogleCalendarToken } from '@/features/calendar/googleCalendarTokenCache';

export { buildImportChunks, buildImportRange, parseBusyIntervals } from '@/features/calendar/googleCalendarHelpers';
export type { BusyInterval } from '@/features/calendar/googleCalendarHelpers';

export type CalendarSnapshot = {
  rangeStart: Date;
  rangeEnd: Date;
  busy: BusyInterval[];
  lastUpdated: Date | null;
};

const FREEBUSY_URL = 'https://www.googleapis.com/calendar/v3/freeBusy';

function buildGoogleEventsUrl(start: Date, end: Date, pageToken?: string): URL {
  const url = new URL(
    'https://www.googleapis.com/calendar/v3/calendars/primary/events',
  );

  url.searchParams.set('timeMin', start.toISOString());
  url.searchParams.set('timeMax', end.toISOString());
  url.searchParams.set('singleEvents', 'true');
  if (pageToken) {
    url.searchParams.set('pageToken', pageToken);
  }

  return url;
}

async function fetchGoogleEventsPage(
  accessToken: string,
  start: Date,
  end: Date,
  pageToken?: string,
): Promise<unknown> {
  const url = buildGoogleEventsUrl(start, end, pageToken);

  const response = await fetch(url.toString(), {
    headers: { Authorization: `Bearer ${accessToken}` },
  });

  if (!response.ok) {
    throw new Error(`Google Calendar events request failed (${response.status})`);
  }

  return response.json();
}

function parseGoogleEventsPage(value: unknown) {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error('Google Calendar returned an invalid events page.');
  }

  const { items, nextPageToken } = value as Record<string, unknown>;

  if (items !== undefined && !Array.isArray(items)) {
    throw new Error('Items are not an array.');
  }

  if (nextPageToken !== undefined && typeof nextPageToken !== 'string') {
    throw new Error('nextPageToken is not a string.');
  }

  return {
    items: items ?? [],
    nextPageToken,
  };
}

async function fetchAllGoogleEvents(
  accessToken: string,
  start: Date,
  end: Date,
): Promise<unknown[]> {
  const events: unknown[] = [];
  let pageToken: string | undefined;

  do {
    const body = await fetchGoogleEventsPage(accessToken, start, end, pageToken);
    const page = parseGoogleEventsPage(body);
    events.push(...page.items);
    pageToken = page.nextPageToken
  } while (pageToken);

  return events;
}

export async function importGoogleCalendar(uid: string, accessToken: string, now = new Date()): Promise<void> {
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
    if (!response.ok) {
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
    const result = await response.json() as { calendars?: { primary?: { busy?: unknown; errors?: unknown[] } } };
    if (result.calendars?.primary?.errors?.length) throw new Error('Google could not read your primary calendar. Check access and try again.');
    busy.push(...parseBusyIntervals(result.calendars?.primary?.busy));
    if (busy.length > 1000) throw new Error('This calendar has too many busy times to import at once.');
  }

  const rawEvents = await fetchAllGoogleEvents(accessToken, start, end);
  const events = parseGoogleEvents(rawEvents);


  const batch = writeBatch(db);

  const snapshotFields = {
    rangeStart: Timestamp.fromDate(start),
    rangeEnd: Timestamp.fromDate(end),
    lastUpdated: serverTimestamp(),
  };

  batch.set(doc(db, 'calendarImports', uid), {
    ...snapshotFields,
    busy,
  });

  batch.set(doc(db, 'calendarEventImports', uid), {
    ...snapshotFields,
    events,
  });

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
  batch.delete(doc(db, 'calendarSharing', uid));
  await batch.commit();
}
