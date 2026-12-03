import { collection, deleteDoc, doc, onSnapshot, query, Timestamp, where } from 'firebase/firestore';
import type { Firestore } from 'firebase/firestore';
import { collections } from '@/data/firestorePaths';

export type NotificationCategory = 'invitation' | 'scheduleChange';

export type Notification = {
  id: string;
  category: NotificationCategory;
  description: string;
  timestamp: string;
};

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
      if (data.recipientId !== uid || data.type !== 'event' || typeof data.body !== 'string') return [];

      // Both writers store type 'event'. Their document IDs distinguish the two producers.
      const category: NotificationCategory = document.id.startsWith('eventChange_')
        ? 'scheduleChange'
        : 'invitation';
      const createdAt = data.createdAt instanceof Timestamp ? data.createdAt : null;
      return [{ id: document.id, category, description: data.body, createdAt }];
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
