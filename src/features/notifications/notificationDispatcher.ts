import { doc, getDoc, serverTimestamp, writeBatch } from 'firebase/firestore';
import type { DocumentData, DocumentReference } from 'firebase/firestore';
import { db } from '@/config/firebase';
import { collections } from '@/data/firestorePaths';
import {
  buildExpoPushMessages,
  formatDirectMessageNotification,
  formatFriendRequestBody,
  formatGroupMessageNotification,
  formatNewEventNotification,
  sendExpoPushMessages,
} from './eventChangeNotification';

export async function saveMessageWithHistory(params: {
  message: DocumentReference;
  data: DocumentData;
  conversationId: string;
  type: 'direct_message' | 'group_message' | 'group_poll';
  recipients: readonly string[];
  poll?: { ref: DocumentReference; data: DocumentData };
  conversationUpdate?: { ref: DocumentReference; data: DocumentData };
}): Promise<void> {
  const { message, data, conversationId, type, recipients, poll, conversationUpdate } = params;
  const senderId = data.senderId;
  const eligible = [...new Set(recipients)].filter(uid => uid && uid !== senderId && !uid.includes('/'));
  const sourceBatch = () => {
    const batch = writeBatch(db);
    if (poll) batch.set(poll.ref, poll.data);
    batch.set(message, data);
    if (conversationUpdate) batch.update(conversationUpdate.ref, conversationUpdate.data);
    return batch;
  };
  if (!eligible.length) return sourceBatch().commit();

  // Rules bind each history row to the new message in this same commit.
  try {
    const batch = sourceBatch();
    for (const recipientId of eligible) {
      const ref = doc(db, collections.notifications, `${type}_${conversationId}_${message.id}_${recipientId}`);
      batch.set(ref, {
        type, senderId, recipientId, conversationId, messageId: message.id,
        title: type === 'group_poll' ? 'New poll' : 'New message',
        body: type === 'group_poll' ? 'A new poll was started. Go vote!' : 'You received a new message.',
        createdAt: serverTimestamp(),
      });
    }
    await batch.commit();
  } catch (error) {
    // Keep sending compatible with older rules or membership changes during the write.
    // Reuse the same message ID and retry only an explicitly rejected batch.
    const code = (error as { code?: string })?.code;
    if (!['permission-denied', 'invalid-argument', 'failed-precondition', 'resource-exhausted'].includes(code ?? '')) throw error;
    await sourceBatch().commit();
  }
}

export async function getGroupHistoryRecipients(groupId: string, senderId: string): Promise<string[]> {
  const group = await getDoc(doc(db, 'groups', groupId)).catch(() => undefined);
  const members = group?.data()?.memberIds;
  return Array.isArray(members)
    ? members.filter((uid): uid is string => typeof uid === 'string' && uid !== senderId)
    : [];
}

async function getUserDisplayName(uid: string, fallback = 'Someone'): Promise<string> {
  try {
    const snap = await getDoc(doc(db, collections.publicProfiles, uid));
    if (snap.exists()) {
      const profile = snap.data() as { displayName?: unknown; username?: unknown };
      if (typeof profile.displayName === 'string' && profile.displayName.trim()) {
        return profile.displayName.trim();
      }
      if (typeof profile.username === 'string' && profile.username.trim()) {
        return profile.username.trim();
      }
    }
  } catch {
    // Fallback below keeps notifications working if profile lookup fails.
  }
  return fallback;
}

async function sendPushToUsers(params: {
  recipients: string[];
  title: string;
  body: string;
  data: Record<string, unknown>;
}): Promise<void> {
  if (params.recipients.length === 0) return;

  const settingsResults = await Promise.allSettled(
    params.recipients.map((uid) => getDoc(doc(db, collections.notificationSettings, uid))),
  );

  const settingsByUid: Record<string, { enabled?: unknown; expoPushToken?: unknown } | null> = {};
  params.recipients.forEach((uid, index) => {
    const result = settingsResults[index];
    settingsByUid[uid] =
      result?.status === 'fulfilled' && result.value.exists()
        ? (result.value.data() as { enabled?: unknown; expoPushToken?: unknown })
        : null;
  });

  const { messages } = buildExpoPushMessages({
    recipients: params.recipients,
    settingsByUid,
    title: params.title,
    body: params.body,
    data: params.data,
  });

  await sendExpoPushMessages(messages);
}

export async function notifyFriendRequest(requesterId: string, recipientId: string): Promise<void> {
  const requesterName = await getUserDisplayName(requesterId, '');
  await sendPushToUsers({
    recipients: [recipientId],
    title: 'Friend request',
    body: formatFriendRequestBody(requesterName),
    data: { type: 'friend_request' },
  });
}

export async function notifyDirectMessage(params: {
  conversationId: string;
  senderId: string;
  memberIds: string[];
  text: string;
  hasImage?: boolean;
}): Promise<void> {
  const recipients = params.memberIds.filter((uid) => uid && uid !== params.senderId);
  if (recipients.length === 0) return;

  const senderName = await getUserDisplayName(params.senderId);
  const { title, body } = formatDirectMessageNotification({
    senderName,
    text: params.text,
    hasImage: params.hasImage,
  });

  await sendPushToUsers({
    recipients,
    title,
    body,
    data: {
      type: 'direct_message',
      directConversationId: params.conversationId,
      title: senderName,
      memberIds: params.memberIds,
    },
  });
}

export async function notifyGroupMessage(params: {
  groupId: string;
  senderId: string;
  text: string;
  hasImage?: boolean;
}): Promise<void> {
  const [groupSnap, senderName] = await Promise.all([
    getDoc(doc(db, 'groups', params.groupId)),
    getUserDisplayName(params.senderId),
  ]);

  if (!groupSnap.exists()) return;
  const group = groupSnap.data() as { name?: unknown; memberIds?: unknown };
  const memberIds = Array.isArray(group.memberIds)
    ? group.memberIds.filter((uid): uid is string => typeof uid === 'string' && uid.length > 0)
    : [];
  const recipients = memberIds.filter((uid) => uid !== params.senderId);
  if (recipients.length === 0) return;

  const groupName =
    typeof group.name === 'string' && group.name.trim() ? group.name.trim() : 'Group';
  const { title, body } = formatGroupMessageNotification({
    groupName,
    senderName,
    text: params.text,
    hasImage: params.hasImage,
  });

  await sendPushToUsers({
    recipients,
    title,
    body,
    data: {
      type: 'group_message',
      groupId: params.groupId,
      title: groupName,
      memberIds,
    },
  });
}

export async function notifyNewEvent(params: {
  eventId: string;
  creatorId: string;
  eventTitle: string;
  participantIds: string[];
}): Promise<void> {
  const recipients = params.participantIds.filter((uid) => uid && uid !== params.creatorId);
  if (recipients.length === 0) return;

  const creatorName = await getUserDisplayName(params.creatorId);
  const { title, body } = formatNewEventNotification({
    eventTitle: params.eventTitle,
    creatorName,
  });

  try {
    const batch = writeBatch(db);
    for (const recipientId of recipients) {
      const notifRef = doc(
        db,
        collections.notifications,
        `eventCreate_${params.eventId}_${recipientId}`,
      );
      batch.set(notifRef, {
        recipientId,
        eventId: params.eventId,
        type: 'event',
        title,
        body,
        createdAt: serverTimestamp(),
      });
    }
    await batch.commit();
  } catch {
    // Still send push notifications if writing history fails.
  }

  await sendPushToUsers({
    recipients,
    title,
    body,
    data: { type: 'event', eventId: params.eventId },
  });
}
