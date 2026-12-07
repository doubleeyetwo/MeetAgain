import { collection, deleteDoc, doc, onSnapshot, query, Timestamp, where } from 'firebase/firestore';
import type { Firestore } from 'firebase/firestore';
import { collections } from '@/data/firestorePaths';
import { formatEventChangeNotification } from './eventChangeNotification';
import type { EventScheduleChangeField } from './eventChangeNotification';

export type NotificationCategory = 'invitation' | 'scheduleChange' | 'event_cancellation' | 'event_assignment' | 'direct_message' | 'group_message' | 'group_poll' | 'friend_request' | 'friend_accepted';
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
  assignmentType?: 'task' | 'item';
  eventChange?: { eventTitle: string; previousTitle: string; changedFields: EventScheduleChangeField[] };
};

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
      return [{ id: document.id, category, target, senderId, description, eventChange, assignmentType, createdAt }];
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
