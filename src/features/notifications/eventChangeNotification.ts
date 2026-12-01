export type NotificationBackendMode = 'backend' | 'direct' | 'missing_config';

type TimestampLike = { toMillis: () => number };

function isTimestampLike(value: unknown): value is TimestampLike {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as TimestampLike).toMillis === 'function'
  );
}

/**
 * Returns true when an event edit touches date, time, or location.
 */
export function hasScheduleOrLocationChange(changes: Record<string, unknown>): boolean {
  return (
    changes.location !== undefined ||
    changes.startAt !== undefined ||
    changes.endAt !== undefined
  );
}

/**
 * Chooses whether to route an event update through the notification backend,
 * save directly to Firestore in local dev, or fail loudly in misconfigured release builds.
 */
export function resolveNotificationBackendMode(options: {
  hasScheduleChange: boolean;
  apiUrl?: string;
  isDev: boolean;
  platformOS: string;
}): NotificationBackendMode {
  if (!options.hasScheduleChange) {
    return 'direct';
  }
  if (typeof options.apiUrl === 'string' && options.apiUrl.trim().length > 0) {
    return 'backend';
  }
  if (!options.isDev && options.platformOS !== 'web') {
    return 'missing_config';
  }
  return 'direct';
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

function serializeChangesForBackend(changes: Record<string, unknown>): Record<string, unknown> {
  const payload: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(changes)) {
    if (value === undefined) continue;
    if ((key === 'startAt' || key === 'endAt') && isTimestampLike(value)) {
      payload[`${key}Ms`] = value.toMillis();
    } else {
      payload[key] = value;
    }
  }
  return payload;
}

/**
 * Saves event details through the Vercel endpoint so the edit and in-app notification
 * records commit in one Firestore transaction before Expo pushes are sent.
 */
export async function saveEventDetailsViaBackend(params: {
  apiUrl: string;
  eventId: string;
  editId?: string;
  idToken: string;
  changes: Record<string, unknown>;
  fetchImpl?: typeof fetch;
}): Promise<{ ok: boolean; pushWarning?: string }> {
  const baseUrl = params.apiUrl.trim().replace(/\/+$/, '');
  const fetchFn = params.fetchImpl ?? fetch;
  const editId = params.editId ?? generateEditId();

  const response = await fetchFn(`${baseUrl}/api/events/update`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${params.idToken}`,
    },
    body: JSON.stringify({
      eventId: params.eventId,
      editId,
      changes: serializeChangesForBackend(params.changes),
    }),
  });

  const body = (await response.json().catch(() => null)) as
    | { ok?: boolean; error?: string; pushWarning?: string }
    | null;

  if (!response.ok) {
    throw new Error(body?.error || `Could not save event update (HTTP ${response.status}).`);
  }

  return {
    ok: body?.ok !== false,
    ...(body?.pushWarning ? { pushWarning: body.pushWarning } : {}),
  };
}
