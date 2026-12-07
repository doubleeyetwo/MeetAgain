export type EventScheduleChangeField = 'date' | 'time' | 'location';

export type NotificationRoute =
  | { kind: 'event'; eventId: string }
  | { kind: 'friend_request'; accepted?: true }
  | {
      kind: 'direct_message';
      directConversationId: string;
      title: string;
      memberIds: string[];
    }
  | {
      kind: 'group_message';
      groupId: string;
      title: string;
      memberIds: string[];
    };

export type ExpoPushMessage = {
  to: string;
  sound: 'default';
  title: string;
  body: string;
  data: Record<string, unknown>;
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

function localDateKey(ms: number): string {
  const date = new Date(ms);
  return `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
}

function localTimeKey(ms: number): number {
  const date = new Date(ms);
  return date.getHours() * 60 + date.getMinutes();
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

  // Match the local calendar and clock used by the push preview.
  const dateChanged =
    localDateKey(before.startAtMs) !== localDateKey(after.startAtMs) ||
    localDateKey(before.endAtMs) !== localDateKey(after.endAtMs);

  const timeChanged =
    localTimeKey(before.startAtMs) !== localTimeKey(after.startAtMs) ||
    localTimeKey(before.endAtMs) !== localTimeKey(after.endAtMs) ||
    (!dateChanged &&
      (before.startAtMs !== after.startAtMs || before.endAtMs !== after.endAtMs));

  const locationChanged =
    normalizeLocation(before.location) !== normalizeLocation(after.location);

  if (dateChanged) changed.push('date');
  if (timeChanged) changed.push('time');
  if (locationChanged) changed.push('location');

  return changed;
}

export function formatChangedFieldsList(fields: readonly string[]): string {
  if (fields.length === 0) return 'details';
  if (fields.length === 1) return fields[0];
  if (fields.length === 2) return `${fields[0]} and ${fields[1]}`;
  return `${fields.slice(0, -1).join(', ')}, and ${fields[fields.length - 1]}`;
}

export function formatEventChangeNotification(params: {
  eventTitle?: string;
  previousTitle?: string;
  editorName?: string;
  changedFields: EventScheduleChangeField[];
}, values?: Partial<Record<EventScheduleChangeField, string>>): { title: string; body: string } {
  const title =
    (typeof params.eventTitle === 'string' && params.eventTitle.trim()) || 'Event Updated';
  const actor = typeof params.editorName === 'string' ? params.editorName.trim() : '';
  const summary = formatChangedFieldsList(params.changedFields);
  const renamed = params.previousTitle !== undefined && params.previousTitle !== params.eventTitle;
  // A combined edit stays in one notification. Include the event name once in its schedule sentence.
  const clauses = params.changedFields.map((field, index) => {
    const value = values?.[field];
    return `${field}${index === 0 ? ` for ${title}` : ''}${actor ? '' : ' changed'}${value ? ` to ${value}` : ''}`;
  });
  const hasValues = params.changedFields.some(field => values?.[field]);
  const change = hasValues ? formatChangedFieldsList(clauses.map((clause, index) => index === 0 ? clause : `the ${clause}`)) : `${summary} for ${title}`;
  const schedule = actor ? `changed the ${change}.` : `The ${change}${hasValues ? '' : ' changed'}.`;
  if (renamed) {
    const rename = actor
      ? `${actor} renamed “${params.previousTitle}” to “${title}”.`
      : `“${params.previousTitle}” was renamed to “${title}”.`;
    const afterRename = hasValues
      ? (actor ? `They also ${schedule}` : schedule)
      : (actor ? `They also changed the ${summary}.` : `The ${summary} also changed.`);
    return {
      title,
      body: params.changedFields.length > 0 ? `${rename} ${afterRename}` : rename,
    };
  }
  return {
    title,
    body: actor ? `${actor} ${schedule}` : schedule,
  };
}

export type EventPushSchedule = {
  startAtMs: number;
  endAtMs: number;
  location?: unknown;
};

export function formatEventChangePushNotification(
  params: Parameters<typeof formatEventChangeNotification>[0],
  schedule: EventPushSchedule,
): { title: string; body: string } {
  const start = new Date(schedule.startAtMs);
  const end = new Date(schedule.endAtMs);
  const values: Partial<Record<EventScheduleChangeField, string>> = {};

  // Use the same local day the editor sees and include a zone with clock times.
  if (params.changedFields.includes('date')) {
    const date = new Intl.DateTimeFormat(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
    const startDate = date.format(start);
    const endDate = date.format(end);
    values.date = startDate === endDate ? startDate : `${startDate} – ${endDate}`;
  }
  if (params.changedFields.includes('time')) {
    const time = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit', timeZoneName: 'short' });
    values.time = `${time.format(start)} – ${time.format(end)}`;
  }
  if (params.changedFields.includes('location')) {
    // A plain string may be a street address. Only use a separate venue name in push previews.
    const location = schedule.location;
    if (location && typeof location === 'object' && 'name' in location && typeof location.name === 'string') {
      const venue = truncatePreview(location.name, 80);
      if (venue) values.location = venue;
    }
  }

  return formatEventChangeNotification(params, values);
}

export function formatFriendRequestBody(requesterName?: string): string {
  const name = requesterName?.trim();
  return name ? `You received a friend request from ${name}.` : 'You received a friend request.';
}

function truncatePreview(text: string, maxLength = 140): string {
  const trimmed = text.trim();
  if (trimmed.length <= maxLength) return trimmed;
  return `${trimmed.slice(0, maxLength - 1)}…`;
}

export function formatDirectMessageNotification(params: {
  senderName?: string;
  text?: string;
  hasImage?: boolean;
}): { title: string; body: string } {
  const title =
    (typeof params.senderName === 'string' && params.senderName.trim()) || 'New Message';
  const preview = truncatePreview(typeof params.text === 'string' ? params.text : '');
  const body = preview || (params.hasImage ? 'Sent a photo' : 'Sent a message');
  return { title, body };
}

export function formatGroupMessageNotification(params: {
  groupName?: string;
  senderName?: string;
  text?: string;
  hasImage?: boolean;
}): { title: string; body: string } {
  const title =
    (typeof params.groupName === 'string' && params.groupName.trim()) || 'Group Message';
  const actor =
    (typeof params.senderName === 'string' && params.senderName.trim()) || 'Someone';
  const preview = truncatePreview(typeof params.text === 'string' ? params.text : '');
  const body = preview
    ? `${actor}: ${preview}`
    : `${actor} ${params.hasImage ? 'sent a photo' : 'sent a message'}`;
  return { title, body };
}

export function formatNewEventNotification(params: {
  eventTitle?: string;
  creatorName?: string;
}): { title: string; body: string } {
  const title =
    (typeof params.eventTitle === 'string' && params.eventTitle.trim()) || 'New Event';
  const actor =
    (typeof params.creatorName === 'string' && params.creatorName.trim()) || 'Someone';
  return {
    title,
    body: `${actor} invited you to ${title}`,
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

/**
 * Extracts the target navigation route from a notification tap payload.
 */
export function extractNotificationRoute(data: unknown): NotificationRoute | null {
  if (typeof data !== 'object' || data === null) return null;
  const record = data as Record<string, unknown>;

  if (record.type === 'friend_request') return { kind: 'friend_request' };

  if (record.type === 'direct_message') {
    const directConversationId =
      typeof record.directConversationId === 'string' ? record.directConversationId.trim() : '';
    const memberIds = Array.isArray(record.memberIds)
      ? record.memberIds.filter((id): id is string => typeof id === 'string' && id.length > 0)
      : [];
    if (!directConversationId || memberIds.length === 0) return null;
    const title =
      typeof record.title === 'string' && record.title.trim() ? record.title.trim() : 'Chat';
    return { kind: 'direct_message', directConversationId, title, memberIds };
  }

  if (record.type === 'group_message') {
    const groupId = typeof record.groupId === 'string' ? record.groupId.trim() : '';
    const memberIds = Array.isArray(record.memberIds)
      ? record.memberIds.filter((id): id is string => typeof id === 'string' && id.length > 0)
      : [];
    if (!groupId || memberIds.length === 0) return null;
    const title =
      typeof record.title === 'string' && record.title.trim() ? record.title.trim() : 'Group';
    return { kind: 'group_message', groupId, title, memberIds };
  }

  const eventId = extractEventIdFromNotificationData(data);
  if (eventId) {
    return { kind: 'event', eventId };
  }
  return null;
}

export function shouldSuppressForegroundNotification(
  notificationData: unknown,
  currentRoute?: { name?: string; params?: unknown } | null,
): boolean {
  if (!currentRoute || currentRoute.name !== 'Conversation') {
    return false;
  }
  const route = extractNotificationRoute(notificationData);
  if (!route) {
    return false;
  }
  const params = currentRoute.params as
    | { kind?: unknown; directConversationId?: unknown; groupId?: unknown }
    | undefined;
  if (route.kind === 'direct_message') {
    return (
      params?.kind === 'friend' &&
      params.directConversationId === route.directConversationId
    );
  }
  if (route.kind === 'group_message') {
    return params?.kind === 'group' && params.groupId === route.groupId;
  }
  return false;
}

export function buildExpoPushMessages(params: {
  recipients: string[];
  settingsByUid: Record<
    string,
    { enabled?: unknown; expoPushToken?: unknown } | null | undefined
  >;
  title: string;
  body: string;
  eventId?: string;
  data?: Record<string, unknown>;
}): {
  messages: ExpoPushMessage[];
  sentRecipientIds: string[];
  skippedRecipientIds: string[];
} {
  const messages: ExpoPushMessage[] = [];
  const sentRecipientIds: string[] = [];
  const skippedRecipientIds: string[] = [];
  const payloadData = params.data ?? { type: 'event', eventId: params.eventId ?? '' };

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
      data: payloadData,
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
