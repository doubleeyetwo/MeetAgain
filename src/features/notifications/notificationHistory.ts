import { collection, deleteDoc, doc, onSnapshot, query, Timestamp, where } from 'firebase/firestore';
import type { Firestore } from 'firebase/firestore';
import { collections } from '@/data/firestorePaths';
import { formatEventChangeNotification } from './eventChangeNotification';
import type { EventScheduleChangeField } from './eventChangeNotification';

export type NotificationCategory = 'invitation' | 'scheduleChange' | 'event_cancellation' | 'event_assignment' | 'direct_message' | 'group_message' | 'group_poll' | 'group_poll_vote' | 'friend_request' | 'friend_accepted';
export type HistoryTarget =
  | { kind: 'event'; eventId: string }
  | { kind: 'direct_message' | 'group_message'; conversationId: string }
  | { kind: 'friend_request'; accepted?: true };

export type Notification = {
  id: string;
  category: NotificationCategory;
  description: string;
  timestamp: string;
  target?: HistoryTarget;
  senderId?: string;
  pollId?: string;
  assignmentType?: 'task' | 'item';
  eventChange?: { eventTitle: string; previousTitle: string; changedFields: EventScheduleChangeField[] };
};

export type NotificationHistoryRow = Notification & { records?: Notification[] };

// History is already sorted newest first. The first record of a conversation
// supplies its timestamp and position among all other notification types.
export function groupNotificationHistory(notifications: Notification[]): NotificationHistoryRow[] {
  const rows: NotificationHistoryRow[] = [];
  const grouped = new Map<string, Notification[]>();
  for (const notification of notifications) {
    const { category, target, pollId } = notification;
    const key = target?.kind === 'direct_message' && category === 'direct_message'
      ? `direct_message/${target.conversationId}`
      : target?.kind === 'group_message' && category === 'group_message'
        ? `group_message/${target.conversationId}`
        : target?.kind === 'group_message' && category === 'group_poll_vote' && pollId
          ? `group_poll_vote/${target.conversationId}/${pollId}` : undefined;
    if (!key) {
      rows.push(notification);
      continue;
    }
    const records = grouped.get(key);
    if (records) {
      records.push(notification);
    } else {
      const first = [notification];
      grouped.set(key, first);
      // Slashes keep presentation keys distinct from Firestore document IDs.
      rows.push({ ...notification, id: key, records: first });
    }
  }
  return rows;
}

export function describeGroupedNotification(
  { category, description, records }: NotificationHistoryRow,
  names: Readonly<Record<string, string>>,
  label?: string,
): string {
  if (!records) return description;
  const senderIds = new Set(records.flatMap(({ senderId }) => senderId ? [senderId] : []));
  const count = category === 'group_poll_vote' ? senderIds.size : records.length;
  const quantity = count > 10 ? '10+' : String(count);
  const firstSender = records.find(record => record.senderId)?.senderId;
  const sender = firstSender && Object.hasOwn(names, firstSender) ? names[firstSender] : undefined;
  if (category === 'group_poll_vote') {
    const voters = count === 1 ? sender || 'Someone' : `${quantity} people`;
    return `${voters} voted on your poll${label ? ` "${label}"` : ''}`;
  }
  if (category === 'direct_message') {
    if (count === 1) return sender ? `${sender} sent you a message.` : description;
    return `${quantity} new messages${sender ? ` from ${sender}` : ''}.`;
  }
  // A group stores its display name only. Group<number> is the creation default.
  const groupName = label && !/^Group[1-9]\d*$/.test(label) ? label : undefined;
  const firstNames = new Map<string, string>();
  if (!groupName) {
    for (const id of senderIds) {
      if (!Object.hasOwn(names, id)) continue;
      const firstName = names[id]?.trim().split(/\s+/)[0];
      if (firstName && !firstNames.has(firstName.toLowerCase())) firstNames.set(firstName.toLowerCase(), firstName);
    }
  }
  const senders = [...firstNames.values()];
  const summary = `${quantity} new ${count === 1 ? 'message' : 'messages'} from `;
  if (senders.length > 3) return `${summary}${senders.slice(0, 2).join(', ')}, ...`;
  return `${summary}${groupName || senders.join(', ') || 'your group'}.`;
}

function validId(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0 && !value.includes('/');
}

const timestampFormat = new Intl.DateTimeFormat(undefined, {
  dateStyle: 'medium',
  timeStyle: 'short',
});

export function subscribeToNotificationHistory(
  db: Firestore,
  uid: string,
  onHistory: (notifications: Notification[]) => void,
  onError: (error: Error) => void,
): () => void {
  // The recipient filter matches the read rule. Sort locally to avoid a composite index.
  const history = query(collection(db, collections.notifications), where('recipientId', '==', uid));
  let active = true;
  const unsubscribe = onSnapshot(history, snapshot => {
    if (!active) return;

    const entries = snapshot.docs.flatMap(document => {
      const data = document.data({ serverTimestamps: 'estimate' });
      if (data.recipientId !== uid || typeof data.body !== 'string') return [];

      // Both writers store type 'event'. Their document IDs distinguish the two producers.
      let category: NotificationCategory;
      let target: HistoryTarget | undefined;
      let eventChange: Notification['eventChange'];
      let assignmentType: Notification['assignmentType'];
      let description = data.body;
      let senderId = validId(data.senderId) ? data.senderId : undefined;
      let pollId: string | undefined;
      if (data.type === 'event') {
        category = document.id.startsWith('eventChange_') ? 'scheduleChange' : 'invitation';
        if (validId(data.eventId)) target = { kind: 'event', eventId: data.eventId };
      } else if (data.type === 'event_update') {
        category = 'scheduleChange';
        if (validId(data.eventId)) target = { kind: 'event', eventId: data.eventId };
        const changedFields = Array.isArray(data.changedFields)
          ? data.changedFields.filter((field): field is EventScheduleChangeField => field === 'date' || field === 'time' || field === 'location')
          : [];
        if (typeof data.newTitle === 'string' && typeof data.oldTitle === 'string') {
          eventChange = { eventTitle: data.newTitle, previousTitle: data.oldTitle, changedFields };
          // Older rows have the change details but no editor ID.
          description = formatEventChangeNotification(eventChange).body;
        }
      } else if (data.type === 'event_assignment') {
        category = data.type;
        if (validId(data.eventId)) target = { kind: 'event', eventId: data.eventId };
        if (data.list === 'tasks') assignmentType = 'task';
        if (data.list === 'items') assignmentType = 'item';
      } else if (data.type === 'event_cancellation') {
        category = data.type;
      } else if (data.type === 'group_poll_vote') {
        if (!senderId || !validId(data.conversationId) || !validId(data.pollId)) return [];
        category = data.type;
        pollId = data.pollId;
        target = { kind: 'group_message', conversationId: data.conversationId };
      } else if (data.type === 'direct_message' || data.type === 'group_message' || data.type === 'group_poll') {
        category = data.type;
        if (validId(data.conversationId)) {
          target = { kind: data.type === 'direct_message' ? 'direct_message' : 'group_message', conversationId: data.conversationId };
        }
      } else if (data.type === 'friend_request') {
        category = data.type;
        target = { kind: 'friend_request' };
        // The stored friendship ID identifies both accounts and is bound to the request by Firestore.
        const pair = typeof data.friendshipId === 'string' && /^([A-Za-z0-9]{1,128})_([A-Za-z0-9]{1,128})$/.exec(data.friendshipId);
        const members = pair ? pair.slice(1) : [];
        senderId = members.includes(uid) ? members.find(member => member !== uid) : undefined;
      } else if (data.type === 'friend_accepted') {
        category = data.type;
        target = { kind: 'friend_request', accepted: true };
      } else {
        return [];
      }
      const createdAt = data.createdAt instanceof Timestamp ? data.createdAt : null;
      return [{ id: document.id, category, target, senderId, pollId, description, eventChange, assignmentType, createdAt }];
    });

    entries.sort((left, right) =>
      (right.createdAt?.seconds ?? Number.MIN_SAFE_INTEGER)
      - (left.createdAt?.seconds ?? Number.MIN_SAFE_INTEGER)
      || (right.createdAt?.nanoseconds ?? 0) - (left.createdAt?.nanoseconds ?? 0)
      || left.id.localeCompare(right.id),
    );

    onHistory(entries.map(({ createdAt, ...entry }) => ({
      ...entry,
      timestamp: createdAt ? timestampFormat.format(createdAt.toDate()) : 'Time unavailable',
    })));
  }, error => {
    if (active) onError(error);
  });

  return () => {
    active = false;
    unsubscribe();
  };
}

export function deleteNotificationFromHistory(db: Firestore, id: string): Promise<void> {
  // Firestore checks the stored recipient against the authenticated user on delete.
  return deleteDoc(doc(db, collections.notifications, id));
}

export async function deleteNotificationsFromHistory(db: Firestore, ids: readonly string[]): Promise<void> {
  let failure: PromiseRejectedResult | undefined;
  // Delete only the captured IDs. Independent writes let the remaining records
  // succeed if a device already removed one or a write is rejected.
  for (let index = 0; index < ids.length; index += 25) {
    const results = await Promise.allSettled(ids.slice(index, index + 25).map(id => deleteNotificationFromHistory(db, id)));
    failure ??= results.find((result): result is PromiseRejectedResult => result.status === 'rejected');
  }
  if (failure) throw failure.reason;
}
