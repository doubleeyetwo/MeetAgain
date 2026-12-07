
import {
  doc,
  getDoc,
  runTransaction,
  serverTimestamp,
  Timestamp,
  writeBatch,
} from 'firebase/firestore';
import type { DocumentData, DocumentReference } from 'firebase/firestore';

import { db } from '@/config/firebase';
import { collections } from '@/data/firestorePaths';
import {
  buildEventChangeNotificationId,
  buildExpoPushMessages,
  detectChangedScheduleFields,
  type EventPushSchedule,
  type EventScheduleChangeField,
  formatEventChangeNotification,
  formatEventChangePushNotification,
  generateEditId,
  sendExpoPushMessages,
} from '@/features/notifications/eventChangeNotification';
import type { EventItem, EventTask } from '@/types/models';

type PlanningDraft = {
  items: EventItem[];
  tasks: EventTask[];
  originalItems: EventItem[];
  originalTasks: EventTask[];
};

type EditableEvent = {
  creatorId: string;
  participantIds: string[];
  groupId?: string | null;
  title: string;
  category?: string;
  description?: string;
  photoURL?: string | null;
  location?: string | { name: string; address?: string };
  startAt: Timestamp;
  endAt: Timestamp;
  reminderMinutesBefore?: number | null;
  items?: EventItem[];
  tasks?: EventTask[];
  updatedAt?: Timestamp;
};

// Use the source revision to give each recipient at most one record per edit.
// Rules derive the same revision from the event before the transaction commits.
function eventRevision(event: EditableEvent) {
  return event.updatedAt instanceof Timestamp ? String(Math.floor(event.updatedAt.toMillis())) : 'legacy';
}

export async function withOptionalEventHistory<T>(write: (includeHistory: boolean) => Promise<T>): Promise<{ result: T; historyIncluded: boolean }> {
  try {
    return { result: await write(true), historyIncluded: true };
  } catch (error) {
    // Retry only a definitive rejection. The original action still goes through
    // its own rules, and an ambiguous network error cannot duplicate the action.
    const code = (error as { code?: string })?.code;
    if (!['permission-denied', 'invalid-argument', 'failed-precondition', 'resource-exhausted'].includes(code ?? '')) throw error;
    return { result: await write(false), historyIncluded: false };
  }
}

export function writeEventAssignmentHistory(
  writer: { set(ref: DocumentReference, data: DocumentData): unknown },
  eventId: string,
  actorId: string,
  before: EditableEvent | null,
  items: EventItem[],
  tasks: EventTask[],
) {
  const notified = new Set<string>();
  const revision = before ? eventRevision(before) : 'new';
  for (const [list, entries] of [['items', items], ['tasks', tasks]] as const) {
    const previous = new Map((before?.[list] ?? []).map(entry => [entry.id, entry.assigneeId]));
    entries.forEach((entry, index) => {
      const recipientId = entry.assigneeId;
      if (!recipientId || recipientId === actorId || notified.has(recipientId) || previous.get(entry.id) === recipientId) return;
      notified.add(recipientId);
      writer.set(doc(db, collections.notifications, `eventAssignment_${eventId}_${revision}_${recipientId}`), {
        type: 'event_assignment', eventId, recipientId, list, index,
        title: 'Event assignment', body: `You were assigned “${entry.name}”.`, createdAt: serverTimestamp(),
      });
    });
  }
}

export async function deleteEventWithHistory(eventId: string, actorId: string) {
  const ref = doc(db, collections.events, eventId);
  await withOptionalEventHistory(includeHistory => runTransaction(db, async transaction => {
    const snapshot = await transaction.get(ref);
    if (!snapshot.exists()) return;
    const event = snapshot.data() as EditableEvent;
    transaction.delete(ref);
    if (!includeHistory) return;
    for (const recipientId of new Set(event.participantIds)) {
      if (!recipientId || recipientId === actorId) continue;
      transaction.set(doc(db, collections.notifications, `eventCancellation_${eventId}_${recipientId}`), {
        type: 'event_cancellation', eventId, recipientId,
        title: 'Event canceled', body: `“${event.title}” was canceled.`, createdAt: serverTimestamp(),
      });
    }
  }));
}

export type EventDetailsDraft = {
  title?: string;
  category?: string;
  description?: string;
  photoURL?: string | null;
  location?: string | { name: string; address?: string };
  startAt?: Timestamp;
  endAt?: Timestamp;
  reminderMinutesBefore?: number | null;
};

const canonical = (value: unknown): unknown => {
  if (Array.isArray(value)) {
    return value.map(canonical);
  }

  if (value !== null && typeof value === 'object') {
    if (value instanceof Timestamp) {
      return {
        seconds: value.seconds,
        nanoseconds: value.nanoseconds,
      };
    }

    const obj = value as Record<string, unknown>;

    return Object.fromEntries(
      Object.keys(obj)
        .sort()
        .filter((key) => obj[key] !== undefined)
        .map((key) => [key, canonical(obj[key])])
    );
  }

  return value;
};

const same = (a: unknown, b: unknown): boolean =>
  JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));

function validParticipantEntryChange<
  T extends {
    id: number;
    completed: boolean;
    assigneeId: string | null;
    price?: number;
  }
>(
  before: T[],
  after: T[],
  uid: string,
  isItem: boolean,
): boolean {
  if (before.length > after.length) {
    return false;
  }

  const highestId = Math.max(-Infinity, ...before.map(entry => entry.id));
  const validAppends = after.slice(before.length).every((entry, index) => {
    const priorId = index === 0 ? highestId : after[before.length + index - 1].id;
    return Number.isSafeInteger(entry.id) && entry.id > priorId
      && (entry.assigneeId === null || entry.assigneeId === uid);
  });

  return validAppends && before.every((old, index) => {
    const next = after[index];

    if (!next || next.id !== old.id) {
      return false;
    }

    const unchangedFields = { ...next, assigneeId: old.assigneeId, completed: old.completed };
    if (isItem) unchangedFields.price = old.price;
    if (!same(old, unchangedFields)) {
      return false;
    }

    const validAssignment =
      old.assigneeId === next.assigneeId ||
      (old.assigneeId == null && next.assigneeId === uid) ||
      (old.assigneeId === uid && next.assigneeId == null);

    const validCompletion =
      typeof old.completed === 'boolean' &&
      typeof next.completed === 'boolean';

    return validAssignment && validCompletion;
  });
}

function validatePlanningEntries(
  items: EventItem[],
  tasks: EventTask[],
  participantIds: string[]
): void {
  if (items.length > 20 || tasks.length > 20) {
    throw new Error(
      'Events support up to 20 items and 20 tasks.'
    );
  }

  for (const entry of [...items, ...tasks]) {
    if (
      !Number.isInteger(entry.id) ||
      !entry.name?.trim() ||
      entry.name.length > 150 ||
      typeof entry.completed !== 'boolean' ||
      (entry.assigneeId != null &&
        !participantIds.includes(entry.assigneeId))
    ) {
      throw new Error('Invalid task or item.');
    }
  }

  for (const item of items) {
    if (
      !Number.isFinite(item.price) ||
      item.price < 0 ||
      item.price > 1000000
    ) {
      throw new Error('Invalid item price.');
    }
  }

  if (
    new Set(items.map((item) => item.id)).size !== items.length ||
    new Set(tasks.map((task) => task.id)).size !== tasks.length
  ) {
    throw new Error('Duplicate task or item ID.');
  }
}

function assertEditable(
  event: EditableEvent,
  actorId: string
): void {
  if (!event.participantIds.includes(actorId)) {
    throw new Error('You are not a participant.');
  }

  if (event.endAt.toDate().getTime() <= Date.now()) {
    throw new Error('Past events cannot be edited.');
  }
}

/**
 * Saves changes to the items and tasks of an existing event.
 *
 * Creator:
 * - Add, edit, or remove items and tasks.
 * - Assign items and tasks to any participant.
 * - Check or uncheck items and tasks.
 *
 * Participant:
 * - Add entries, update item prices, and assign or unassign themselves.
 * - Check or uncheck items and tasks.
 *
 * Existing conflict detection is preserved.
 */
export async function saveEventPlanningDraft(
  eventId: string,
  actorId: string,
  draft: PlanningDraft
): Promise<void> {
  if (!eventId || !actorId) {
    throw new Error('Missing event or account.');
  }

  const ref = doc(db, 'events', eventId);

  await withOptionalEventHistory(includeHistory => runTransaction(db, async (tx) => {
    const snap = await tx.get(ref);

    if (!snap.exists()) {
      throw new Error('This event no longer exists.');
    }

    const event = snap.data() as EditableEvent;

    assertEditable(event, actorId);

    const currentItems = event.items ?? [];
    const currentTasks = event.tasks ?? [];

    if (
      !same(currentItems, draft.originalItems) ||
      !same(currentTasks, draft.originalTasks)
    ) {
      throw new Error(
        'Someone else updated this event. Reopen it to see the latest changes.'
      );
    }

    const isCreator = event.creatorId === actorId;

    if (
      !isCreator &&
      (!validParticipantEntryChange(
        currentItems,
        draft.items,
        actorId, true,
      ) ||
        !validParticipantEntryChange(
          currentTasks,
          draft.tasks,
        actorId, false,
        ))
    ) {
      throw new Error(
        'Participants can add items and tasks, edit prices, manage their own assignments, and update completion.'
      );
    }

    validatePlanningEntries(
      draft.items,
      draft.tasks,
      event.participantIds
    );

    const update: Record<string, unknown> = {};

    if (!same(currentItems, draft.items)) {
      // Participant edits must preserve saved metadata on existing entries.
      update.items = !isCreator ? draft.items : draft.items.map(({ id, name, price, completed, assigneeId }) => ({
        id,
        name,
        price,
        completed,
        assigneeId,
      }));
    }

    if (!same(currentTasks, draft.tasks)) {
      update.tasks = !isCreator ? draft.tasks : draft.tasks.map(({ id, name, completed, assigneeId }) => ({
        id,
        name,
        completed,
        assigneeId,
      }));
    }

    if (Object.keys(update).length === 0) {
      return;
    }

    tx.update(ref, {
      ...update,
      updatedAt: serverTimestamp(),
    });
    if (includeHistory && isCreator) {
      writeEventAssignmentHistory(tx, eventId, actorId, event, draft.items, draft.tasks);
    }
  }));
}

async function dispatchEventChangeNotifications(
  eventId: string,
  actorId: string,
  eventTitle: string,
  participantIds: string[],
  changedFields: EventScheduleChangeField[],
  previousTitle: string | undefined,
  schedule: EventPushSchedule,
  writeLegacyHistory: boolean,
): Promise<void> {
  const recipients = participantIds.filter((uid) => uid && uid !== actorId);
  if (recipients.length === 0) return;

  const [editorResult, ...settingsResults] = await Promise.allSettled([
    getDoc(doc(db, collections.publicProfiles, actorId)),
    ...recipients.map((uid) => getDoc(doc(db, collections.notificationSettings, uid))),
  ]);

  let editorName: string | undefined;
  if (editorResult.status === 'fulfilled' && editorResult.value.exists()) {
    const profile = editorResult.value.data() as { displayName?: unknown; username?: unknown };
    if (typeof profile.displayName === 'string' && profile.displayName.trim()) {
      editorName = profile.displayName.trim();
    } else if (typeof profile.username === 'string' && profile.username.trim()) {
      editorName = profile.username.trim();
    }
  }

  const change = {
    eventTitle,
    editorName,
    changedFields,
    previousTitle,
  };
  const push = formatEventChangePushNotification(change, schedule);

  if (writeLegacyHistory && changedFields.length > 0) {
    // Preserve the existing schedule history path with the older ruleset.
    const notification = formatEventChangeNotification(change);
    const editId = generateEditId();
    try {
      const batch = writeBatch(db);
      for (const recipientId of recipients) {
        const notifRef = doc(
          db,
          collections.notifications,
          buildEventChangeNotificationId(eventId, editId, recipientId),
        );
        batch.set(notifRef, {
          recipientId,
          eventId,
          type: 'event',
          title: notification.title,
          body: notification.body,
          createdAt: serverTimestamp(),
        });
      }
      await batch.commit();
    } catch {
      // Still attempt push delivery even if in-app notification persistence fails.
    }
  }

  const settingsByUid: Record<string, { enabled?: unknown; expoPushToken?: unknown } | null> = {};
  recipients.forEach((uid, index) => {
    const result = settingsResults[index];
    settingsByUid[uid] =
      result?.status === 'fulfilled' && result.value.exists()
        ? (result.value.data() as { enabled?: unknown; expoPushToken?: unknown })
        : null;
  });

  const { messages } = buildExpoPushMessages({
    recipients,
    settingsByUid,
    title: push.title,
    body: push.body,
    eventId,
  });

  await sendExpoPushMessages(messages);
}

/**
 * Saves event details.
 *
 * All participants can edit:
 * - Title
 * - Category
 * - Description
 * - Photo
 *
 * Only the creator can edit:
 * - Location
 * - Start time
 * - End time
 * - Reminder
 *
 * This does not modify invitations, RSVP responses,
 * items, tasks, or event ownership.
 */
export async function saveEventDetails(
  eventId: string,
  actorId: string,
  changes: EventDetailsDraft
): Promise<void> {
  if (!eventId || !actorId) {
    throw new Error('Missing event or account.');
  }

  const allowedKeys = [
    'title',
    'category',
    'description',
    'photoURL',
    'location',
    'startAt',
    'endAt',
    'reminderMinutesBefore',
  ];

  const requestedKeys = Object.keys(changes);

  if (
    requestedKeys.some(
      (key) => !allowedKeys.includes(key)
    )
  ) {
    throw new Error('Unsupported event detail change.');
  }

  if (requestedKeys.length === 0) {
    return;
  }

  const ref = doc(db, 'events', eventId);

  const save = (includeHistory: boolean, includeSender: boolean) => runTransaction(db, async (tx) => {
    const snap = await tx.get(ref);

    if (!snap.exists()) {
      throw new Error('This event no longer exists.');
    }

    const event = snap.data() as EditableEvent;

    assertEditable(event, actorId);

    const isCreator = event.creatorId === actorId;

    if (
      !isCreator &&
      requestedKeys.some((key) =>
        ['location', 'startAt', 'endAt', 'reminderMinutesBefore'].includes(key)
      )
    ) {
      throw new Error(
        'Only the event creator can edit the date, time, location, or reminder.'
      );
    }

    const update: Record<string, unknown> = {};

    for (const key of requestedKeys) {
      const value =
        changes[key as keyof EventDetailsDraft];

      if (value === undefined) {
        continue;
      }

      if (
        !same(
          event[key as keyof EditableEvent],
          value
        )
      ) {
        update[key] = value;
      }
    }

    if (Object.keys(update).length === 0) {
      return null;
    }

    if (update.title !== undefined) {
      if (
        typeof update.title !== 'string' ||
        !update.title.trim() ||
        update.title.length > 150
      ) {
        throw new Error('Invalid event title.');
      }
    }

    if (update.category !== undefined) {
      if (
        typeof update.category !== 'string' ||
        update.category.length > 80
      ) {
        throw new Error('Invalid event category.');
      }
    }

    if (update.description !== undefined) {
      if (
        typeof update.description !== 'string' ||
        update.description.length > 2000
      ) {
        throw new Error('Invalid event description.');
      }
    }

    if (update.photoURL !== undefined) {
      if (
        update.photoURL !== null &&
        (typeof update.photoURL !== 'string' ||
          update.photoURL.length > 200023)
      ) {
        throw new Error('Invalid event photo.');
      }
    }

    if (update.location !== undefined) {
      const location = update.location;

      if (
        typeof location !== 'string' &&
        (typeof location !== 'object' ||
          location === null ||
          typeof (
            location as { name?: unknown }
          ).name !== 'string')
      ) {
        throw new Error('Invalid event location.');
      }
    }

    if (update.reminderMinutesBefore !== undefined) {
      const validReminders = [10, 30, 60, 120, 1440];
      if (
        update.reminderMinutesBefore !== null &&
        (typeof update.reminderMinutesBefore !== 'number' ||
          !validReminders.includes(update.reminderMinutesBefore))
      ) {
        throw new Error('Invalid event reminder.');
      }
    }

    const nextStart = changes.startAt ?? event.startAt;
    const nextEnd = changes.endAt ?? event.endAt;

    if (
      !(nextStart instanceof Timestamp) ||
      !(nextEnd instanceof Timestamp) ||
      nextEnd.toMillis() <= nextStart.toMillis()
    ) {
      throw new Error(
        'The event end time must be after its start time.'
      );
    }

    tx.update(ref, {
      ...update,
      updatedAt: serverTimestamp(),
    });

    // Keep the post-edit values from this transaction, since the event can be edited again before push is sent.
    const schedule = {
      startAtMs: nextStart.toMillis(),
      endAtMs: nextEnd.toMillis(),
      location: update.location !== undefined ? update.location : event.location,
    };
    const changedFields = detectChangedScheduleFields(
      {
        startAtMs: event.startAt.toMillis(),
        endAtMs: event.endAt.toMillis(),
        location: event.location,
      },
      schedule,
    );

    const eventTitle = typeof update.title === 'string' ? update.title : event.title;
    const previousTitle = eventTitle !== event.title ? event.title : undefined;
    if (includeHistory && (previousTitle !== undefined || changedFields.length > 0)) {
      const revision = eventRevision(event);
      for (const recipientId of new Set(event.participantIds)) {
        if (!recipientId || recipientId === actorId) continue;
        tx.set(doc(db, collections.notifications, `eventUpdate_${eventId}_${revision}_${recipientId}`), {
          type: 'event_update', eventId, recipientId, oldTitle: event.title, newTitle: eventTitle, changedFields,
          ...(includeSender ? { senderId: actorId } : {}),
          title: 'Event updated', body: 'An event you were invited to was updated.', createdAt: serverTimestamp(),
        });
      }
    }
    return {
      eventTitle,
      previousTitle,
      participantIds: event.participantIds,
      changedFields,
      schedule,
    };
  });

  // Older production rules accept structured history without a sender ID.
  // Try that shape before falling back to an event-only transaction.
  const { result: { result: committed, historyIncluded } } = await withOptionalEventHistory(async includeSender =>
    includeSender
      ? { result: await save(true, true), historyIncluded: true }
      : withOptionalEventHistory(includeHistory => save(includeHistory, false)),
  );

  if (committed && (committed.previousTitle !== undefined || committed.changedFields.length > 0)) {
    void dispatchEventChangeNotifications(
      eventId,
      actorId,
      committed.eventTitle,
      committed.participantIds,
      committed.changedFields,
      committed.previousTitle,
      committed.schedule,
      !historyIncluded,
    ).catch(() => {
      // Push and history writes are best-effort after the event edit commits.
    });
  }
}
