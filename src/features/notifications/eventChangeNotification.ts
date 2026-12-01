export type EventScheduleChangeField = 'date' | 'time' | 'location';

export type ExpoPushMessage = {
  to: string;
  sound: 'default';
  title: string;
  body: string;
  data: {
    type: 'event';
    eventId: string;
  };
};

const EXPO_PUSH_URL = 'https://exp.host/--/api/v2/push/send';

function isValidExpoPushToken(token: unknown): token is string {
  return (
    typeof token === 'string' &&
    token.length <= 255 &&
    /^ExponentPushToken\[[A-Za-z0-9_-]+\]$/.test(token)
  );
}

function shouldSendPush(settingsDoc: { enabled?: unknown } | null | undefined): boolean {
  if (typeof settingsDoc?.enabled === 'boolean') {
    return settingsDoc.enabled;
  }
  return true;
}

export function normalizeLocation(location: unknown): string | null {
  if (location == null) return null;
  if (typeof location === 'string') {
    const trimmed = location.trim();
    return trimmed ? trimmed : null;
  }
  if (typeof location === 'object') {
    const record = location as { name?: unknown; address?: unknown };
    const name = typeof record.name === 'string' ? record.name.trim() : '';
    const address = typeof record.address === 'string' ? record.address.trim() : '';
    if (!name && !address) return null;
    return JSON.stringify({ address, name });
  }
  return null;
}

function utcDateKey(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

function utcTimeKey(ms: number): string {
  return new Date(ms).toISOString().slice(11, 16);
}

/**
 * Compares before/after schedule & location values and returns changed categories
 * in deterministic display order: ['date', 'time', 'location'].
 */
export function detectChangedScheduleFields(
  before: { startAtMs: number; endAtMs: number; location?: unknown },
  after: { startAtMs: number; endAtMs: number; location?: unknown },
): EventScheduleChangeField[] {
  const changed: EventScheduleChangeField[] = [];

  const dateChanged =
    utcDateKey(before.startAtMs) !== utcDateKey(after.startAtMs) ||
    utcDateKey(before.endAtMs) !== utcDateKey(after.endAtMs);

  const timeChanged =
    utcTimeKey(before.startAtMs) !== utcTimeKey(after.startAtMs) ||
    utcTimeKey(before.endAtMs) !== utcTimeKey(after.endAtMs) ||
    (!dateChanged &&
      (before.startAtMs !== after.startAtMs || before.endAtMs !== after.endAtMs));

  const locationChanged =
    normalizeLocation(before.location) !== normalizeLocation(after.location);

  if (dateChanged) changed.push('date');
  if (timeChanged) changed.push('time');
  if (locationChanged) changed.push('location');

  return changed;
}

export function formatChangedFieldsList(fields: EventScheduleChangeField[]): string {
  if (fields.length === 0) return 'details';
  if (fields.length === 1) return fields[0];
  if (fields.length === 2) return `${fields[0]} and ${fields[1]}`;
  return `${fields.slice(0, -1).join(', ')}, and ${fields[fields.length - 1]}`;
}

export function formatEventChangeNotification(params: {
  eventTitle?: string;
  editorName?: string;
  changedFields: EventScheduleChangeField[];
}): { title: string; body: string } {
  const title =
    (typeof params.eventTitle === 'string' && params.eventTitle.trim()) || 'Event Updated';
  const actor =
    (typeof params.editorName === 'string' && params.editorName.trim()) || 'Someone';
  const summary = formatChangedFieldsList(params.changedFields);
  return {
    title,
    body: `${actor} updated the ${summary} for ${title}`,
  };
}

/**
 * Generates a URL-safe idempotency key for a single edit submission.
 */
export function generateEditId(): string {
  const timePart = Date.now().toString(36);
  const randA = Math.random().toString(36).slice(2, 10);
  const randB = Math.random().toString(36).slice(2, 10);
  return `${timePart}_${randA}${randB}`;
}

export function buildEventChangeNotificationId(
  eventId: string,
  editId: string,
  recipientId: string,
): string {
  return `eventChange_${eventId}_${editId}_${recipientId}`;
}

/**
 * Extracts a target event ID from an Expo notification data payload.
 */
export function extractEventIdFromNotificationData(data: unknown): string | null {
  if (typeof data !== 'object' || data === null) return null;
  const eventId = (data as { eventId?: unknown }).eventId;
  if (typeof eventId !== 'string') return null;
  const trimmed = eventId.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function buildExpoPushMessages(params: {
  recipients: string[];
  settingsByUid: Record<
    string,
    { enabled?: unknown; expoPushToken?: unknown } | null | undefined
  >;
  title: string;
  body: string;
  eventId: string;
}): {
  messages: ExpoPushMessage[];
  sentRecipientIds: string[];
  skippedRecipientIds: string[];
} {
  const messages: ExpoPushMessage[] = [];
  const sentRecipientIds: string[] = [];
  const skippedRecipientIds: string[] = [];

  for (const uid of params.recipients) {
    const settings = params.settingsByUid[uid];
    const token = settings?.expoPushToken;
    if (!shouldSendPush(settings) || !isValidExpoPushToken(token)) {
      skippedRecipientIds.push(uid);
      continue;
    }

    sentRecipientIds.push(uid);
    messages.push({
      to: token,
      sound: 'default',
      title: params.title,
      body: params.body,
      data: { type: 'event', eventId: params.eventId },
    });
  }

  return { messages, sentRecipientIds, skippedRecipientIds };
}

/**
 * Sends push messages directly via Expo's Push API.
 */
export async function sendExpoPushMessages(
  messages: ExpoPushMessage[],
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  if (messages.length === 0) return;

  const response = await fetchImpl(EXPO_PUSH_URL, {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Accept-encoding': 'gzip, deflate',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(messages),
  });

  if (!response.ok) {
    throw new Error(`Expo Push HTTP ${response.status}`);
  }
}
