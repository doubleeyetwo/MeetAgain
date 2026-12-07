/**
 * Reminders are local notifications, not pushes: a device schedules its own
 * and iOS fires it even when the app is closed. The payload reuses the
 * `{ type: 'event', eventId }` shape the push notifications already send, so
 * tapping a reminder deep-links through the same handler in App.tsx.
 */
export const REMINDER_IDENTIFIER_PREFIX = 'eventReminder_';

export type ReminderRsvpStatus = 'yes' | 'no' | 'pending';

export type ReminderEventInput = {
  eventId: string;
  title?: unknown;
  startAtMs: number;
  location?: unknown;
  reminderMinutesBefore?: unknown;
  rsvpStatus?: unknown;
};

export type PlannedReminder = {
  identifier: string;
  eventId: string;
  title: string;
  body: string;
  triggerAtMs: number;
};

export type ScheduledReminderSummary = {
  identifier: string;
  triggerAtMs: number | null;
};

export function buildReminderIdentifier(eventId: string): string {
  return `${REMINDER_IDENTIFIER_PREFIX}${eventId}`;
}

export function isReminderIdentifier(identifier: unknown): identifier is string {
  return (
    typeof identifier === 'string' && identifier.startsWith(REMINDER_IDENTIFIER_PREFIX)
  );
}

/**
 * Accepts only a positive, finite offset. A null/absent value means the event
 * was created with "no reminder" and must never schedule one.
 */
export function resolveReminderOffsetMinutes(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    return null;
  }
  return Math.floor(value);
}

/**
 * Only an explicit 'yes' counts as attending. An absent RSVP and 'pending' both
 * mean the user has not accepted, so neither gets a reminder: 'pending' is what
 * the details screen writes when someone un-RSVPs by pressing their own answer
 * again. This is deliberately stricter than Home's visibility filter, which only
 * hides events you declined.
 */
export function isAttendingEvent(rsvpStatus: unknown): boolean {
  return rsvpStatus === 'yes';
}

export function computeReminderTriggerMs(
  startAtMs: number,
  offsetMinutes: number,
): number {
  return startAtMs - offsetMinutes * 60_000;
}

/**
 * Turns a location that may be a plain string or a `{ name, address }` record
 * into one display line, or null when there is nothing worth showing.
 */
export function formatLocationLabel(location: unknown): string | null {
  if (typeof location === 'string') {
    const trimmed = location.trim();
    return trimmed ? trimmed : null;
  }
  if (typeof location === 'object' && location !== null) {
    const record = location as { name?: unknown; address?: unknown };
    const name = typeof record.name === 'string' ? record.name.trim() : '';
    const address = typeof record.address === 'string' ? record.address.trim() : '';
    return name || address || null;
  }
  return null;
}

/**
 * Renders the offset the event was created with, matching the wording of the
 * reminder dropdown on the review screen.
 */
export function humanizeReminderOffset(offsetMinutes: number): string {
  if (offsetMinutes % 1440 === 0) {
    const days = offsetMinutes / 1440;
    return days === 1 ? '1 day' : `${days} days`;
  }
  if (offsetMinutes % 60 === 0) {
    const hours = offsetMinutes / 60;
    return hours === 1 ? '1 hour' : `${hours} hours`;
  }
  return offsetMinutes === 1 ? '1 minute' : `${offsetMinutes} minutes`;
}

export function formatEventReminderNotification(params: {
  eventTitle?: unknown;
  offsetMinutes: number;
  location?: unknown;
}): { title: string; body: string } {
  const title =
    (typeof params.eventTitle === 'string' && params.eventTitle.trim()) || 'Upcoming Event';
  const when = humanizeReminderOffset(params.offsetMinutes);
  const where = formatLocationLabel(params.location);
  return {
    title,
    body: where ? `Starts in ${when} at ${where}` : `Starts in ${when}`,
  };
}

/**
 * Works out every reminder that should currently be scheduled on this device.
 * Skips events the user declined, events with no reminder offset, and trigger
 * times that have already passed.
 */
export function planEventReminders(params: {
  events: ReminderEventInput[];
  remindersEnabled: boolean;
  nowMs: number;
}): PlannedReminder[] {
  if (!params.remindersEnabled) {
    return [];
  }

  const planned: PlannedReminder[] = [];

  for (const event of params.events) {
    if (!event.eventId) continue;
    if (!isAttendingEvent(event.rsvpStatus)) continue;

    const offsetMinutes = resolveReminderOffsetMinutes(event.reminderMinutesBefore);
    if (offsetMinutes === null) continue;

    if (!Number.isFinite(event.startAtMs)) continue;
    const triggerAtMs = computeReminderTriggerMs(event.startAtMs, offsetMinutes);
    if (triggerAtMs <= params.nowMs) continue;

    const { title, body } = formatEventReminderNotification({
      eventTitle: event.title,
      offsetMinutes,
      location: event.location,
    });

    planned.push({
      identifier: buildReminderIdentifier(event.eventId),
      eventId: event.eventId,
      title,
      body,
      triggerAtMs,
    });
  }

  return planned;
}

/**
 * Compares the plan against what the device already has scheduled. A reminder
 * whose trigger moved is cancelled and scheduled again, which is how an event
 * date/time change reschedules it.
 */
export function diffReminders(
  planned: PlannedReminder[],
  existing: ScheduledReminderSummary[],
): { toSchedule: PlannedReminder[]; toCancel: string[] } {
  const existingByIdentifier = new Map<string, number | null>();
  for (const entry of existing) {
    existingByIdentifier.set(entry.identifier, entry.triggerAtMs);
  }

  const plannedByIdentifier = new Map<string, PlannedReminder>();
  for (const entry of planned) {
    plannedByIdentifier.set(entry.identifier, entry);
  }

  const toSchedule: PlannedReminder[] = [];
  const toCancel: string[] = [];

  for (const entry of planned) {
    const existingTrigger = existingByIdentifier.get(entry.identifier);
    if (existingTrigger === undefined) {
      toSchedule.push(entry);
      continue;
    }
    if (existingTrigger !== entry.triggerAtMs) {
      toCancel.push(entry.identifier);
      toSchedule.push(entry);
    }
  }

  for (const [identifier] of existingByIdentifier) {
    if (!plannedByIdentifier.has(identifier)) {
      toCancel.push(identifier);
    }
  }

  return { toSchedule, toCancel };
}
