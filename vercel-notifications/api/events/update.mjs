import { cert, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { FieldValue, getFirestore, Timestamp } from 'firebase-admin/firestore';
import {
  buildEventChangeNotificationId,
  buildExpoPushMessages,
  detectChangedScheduleFields,
  formatEventChangeNotification,
  isValidEditId,
  normalizeLocation,
} from '../../lib/eventChangeHelpers.mjs';

const EXPO_PUSH_URL = 'https://exp.host/--/api/v2/push/send';
const ALLOWED_KEYS = new Set([
  'title',
  'category',
  'description',
  'photoURL',
  'location',
  'startAtMs',
  'endAtMs',
]);

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function getFirebaseServices() {
  if (getApps().length === 0) {
    const raw = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
    if (!raw) {
      throw new Error('FIREBASE_SERVICE_ACCOUNT_JSON is not configured.');
    }
    initializeApp({ credential: cert(JSON.parse(raw)) });
  }
  return { auth: getAuth(), db: getFirestore() };
}

function validateAndBuildUpdate(event, callerUid, changes) {
  const requestedKeys = Object.keys(changes);
  if (requestedKeys.length === 0) {
    return { update: {}, nextStartMs: event.startAt.toMillis(), nextEndMs: event.endAt.toMillis(), nextLocation: event.location };
  }
  if (requestedKeys.some((key) => !ALLOWED_KEYS.has(key))) {
    throw new HttpError(400, 'Unsupported event detail change.');
  }

  const isCreator = event.creatorId === callerUid;
  if (!isCreator && requestedKeys.some((key) => key === 'location' || key === 'startAtMs' || key === 'endAtMs')) {
    throw new HttpError(403, 'Only the event creator can edit the date, time, or location.');
  }

  const update = {};

  if (changes.title !== undefined) {
    if (typeof changes.title !== 'string' || !changes.title.trim() || changes.title.length > 150) {
      throw new HttpError(400, 'Invalid event title.');
    }
    if (changes.title !== event.title) update.title = changes.title;
  }

  if (changes.category !== undefined) {
    if (typeof changes.category !== 'string' || changes.category.length > 80) {
      throw new HttpError(400, 'Invalid event category.');
    }
    if (changes.category !== event.category) update.category = changes.category;
  }

  if (changes.description !== undefined) {
    if (typeof changes.description !== 'string' || changes.description.length > 2000) {
      throw new HttpError(400, 'Invalid event description.');
    }
    if (changes.description !== event.description) update.description = changes.description;
  }

  if (changes.photoURL !== undefined) {
    if (changes.photoURL !== null && (typeof changes.photoURL !== 'string' || changes.photoURL.length > 200023)) {
      throw new HttpError(400, 'Invalid event photo.');
    }
    if (changes.photoURL !== event.photoURL) update.photoURL = changes.photoURL;
  }

  let nextLocation = event.location;
  if (changes.location !== undefined) {
    const loc = changes.location;
    if (typeof loc !== 'string' && (typeof loc !== 'object' || loc === null || typeof loc.name !== 'string')) {
      throw new HttpError(400, 'Invalid event location.');
    }
    if (normalizeLocation(loc) !== normalizeLocation(event.location)) {
      update.location = loc;
    }
    nextLocation = loc;
  }

  const nextStartMs = changes.startAtMs !== undefined ? changes.startAtMs : event.startAt.toMillis();
  const nextEndMs = changes.endAtMs !== undefined ? changes.endAtMs : event.endAt.toMillis();

  if (!Number.isFinite(nextStartMs) || !Number.isFinite(nextEndMs) || nextEndMs <= nextStartMs) {
    throw new HttpError(400, 'The event end time must be after its start time.');
  }

  if (changes.startAtMs !== undefined && nextStartMs !== event.startAt.toMillis()) {
    update.startAt = Timestamp.fromMillis(nextStartMs);
  }
  if (changes.endAtMs !== undefined && nextEndMs !== event.endAt.toMillis()) {
    update.endAt = Timestamp.fromMillis(nextEndMs);
  }

  return { update, nextStartMs, nextEndMs, nextLocation };
}

async function updateNotificationStatuses(db, eventId, editId, recipientIds, patch) {
  if (recipientIds.length === 0) return;
  await Promise.all(
    recipientIds.map((uid) =>
      db
        .collection('notifications')
        .doc(buildEventChangeNotificationId(eventId, editId, uid))
        .set(patch, { merge: true })
        .catch(() => {}),
    ),
  );
}

export default async function handler(req, res) {
  if (req.method === 'OPTIONS') {
    return res.status(204).end();
  }
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed.' });
  }

  try {
    const { auth, db } = getFirebaseServices();
    const authHeader = req.headers.authorization || '';
    const idToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    if (!idToken) {
      return res.status(401).json({ error: 'Missing Authorization Bearer token.' });
    }

    let decoded;
    try {
      decoded = await auth.verifyIdToken(idToken);
    } catch {
      return res.status(401).json({ error: 'Invalid or expired authentication token.' });
    }
    const callerUid = decoded.uid;

    const { eventId, editId, changes } = req.body || {};
    if (typeof eventId !== 'string' || !eventId.trim()) {
      return res.status(400).json({ error: 'Missing eventId.' });
    }
    if (!isValidEditId(editId)) {
      return res.status(400).json({ error: 'Invalid editId.' });
    }
    if (!changes || typeof changes !== 'object' || Array.isArray(changes)) {
      return res.status(400).json({ error: 'Invalid changes payload.' });
    }

    const eventRef = db.collection('events').doc(eventId);
    const editorProfileRef = db.collection('publicProfiles').doc(callerUid);

    const txResult = await db.runTransaction(async (tx) => {
      const eventSnap = await tx.get(eventRef);
      if (!eventSnap.exists) {
        throw new HttpError(404, 'This event no longer exists.');
      }

      const event = eventSnap.data();
      const participantIds = Array.isArray(event.participantIds) ? event.participantIds : [];
      if (!participantIds.includes(callerUid)) {
        throw new HttpError(403, 'You are not a participant.');
      }
      if (!(event.endAt instanceof Timestamp) || event.endAt.toMillis() <= Date.now()) {
        throw new HttpError(400, 'Past events cannot be edited.');
      }

      const recipients = participantIds.filter((uid) => typeof uid === 'string' && uid !== callerUid);
      const firstNotifRef =
        recipients.length > 0
          ? db.collection('notifications').doc(buildEventChangeNotificationId(eventId, editId, recipients[0]))
          : null;

      const [firstNotifSnap, editorProfileSnap] = await Promise.all([
        firstNotifRef ? tx.get(firstNotifRef) : Promise.resolve(null),
        tx.get(editorProfileRef),
      ]);

      if (firstNotifSnap?.exists) {
        return { duplicate: true, changedFields: [], recipients: [], notification: null };
      }

      const { update, nextStartMs, nextEndMs, nextLocation } = validateAndBuildUpdate(
        event,
        callerUid,
        changes,
      );
      if (Object.keys(update).length === 0) {
        return { duplicate: false, changedFields: [], recipients: [], notification: null };
      }

      const changedFields = detectChangedScheduleFields(
        {
          startAtMs: event.startAt.toMillis(),
          endAtMs: event.endAt.toMillis(),
          location: event.location,
        },
        {
          startAtMs: nextStartMs,
          endAtMs: nextEndMs,
          location: nextLocation,
        },
      );

      tx.update(eventRef, {
        ...update,
        updatedAt: FieldValue.serverTimestamp(),
      });

      if (changedFields.length === 0 || recipients.length === 0) {
        return { duplicate: false, changedFields, recipients: [], notification: null };
      }

      const editorName = editorProfileSnap.exists
        ? editorProfileSnap.data()?.displayName || editorProfileSnap.data()?.username || 'Someone'
        : 'Someone';
      const notification = formatEventChangeNotification({
        eventTitle: typeof update.title === 'string' ? update.title : event.title,
        editorName,
        changedFields,
      });

      for (const recipientId of recipients) {
        const notifRef = db
          .collection('notifications')
          .doc(buildEventChangeNotificationId(eventId, editId, recipientId));
        tx.set(notifRef, {
          recipientId,
          eventId,
          editId,
          type: 'event',
          title: notification.title,
          body: notification.body,
          pushStatus: 'pending',
          createdAt: FieldValue.serverTimestamp(),
        });
      }

      return { duplicate: false, changedFields, recipients, notification };
    });

    if (txResult.duplicate || txResult.changedFields.length === 0 || txResult.recipients.length === 0) {
      return res.status(200).json({
        ok: true,
        duplicate: txResult.duplicate,
        changedFields: txResult.changedFields,
        notificationsCreated: 0,
        pushesSent: 0,
      });
    }

    const settingRefs = txResult.recipients.map((uid) => db.collection('notificationSettings').doc(uid));
    const settingSnaps = await db.getAll(...settingRefs);
    const settingsByUid = Object.fromEntries(
      settingSnaps.map((snap, index) => [txResult.recipients[index], snap.exists ? snap.data() : null]),
    );

    const { messages, sentRecipientIds, skippedRecipientIds } = buildExpoPushMessages({
      recipients: txResult.recipients,
      settingsByUid,
      title: txResult.notification.title,
      body: txResult.notification.body,
      eventId,
    });

    await updateNotificationStatuses(db, eventId, editId, skippedRecipientIds, { pushStatus: 'skipped' });

    if (messages.length === 0) {
      return res.status(200).json({
        ok: true,
        changedFields: txResult.changedFields,
        notificationsCreated: txResult.recipients.length,
        pushesSent: 0,
      });
    }

    try {
      const expoRes = await fetch(EXPO_PUSH_URL, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Accept-encoding': 'gzip, deflate',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(messages),
      });

      const expoJson = await expoRes.json().catch(() => null);
      if (!expoRes.ok) {
        const message = `Expo Push HTTP ${expoRes.status}`;
        console.error('Expo Push request failed:', message, expoJson);
        await updateNotificationStatuses(db, eventId, editId, sentRecipientIds, {
          pushStatus: 'failed',
          pushError: message,
        });
        return res.status(200).json({
          ok: true,
          changedFields: txResult.changedFields,
          notificationsCreated: txResult.recipients.length,
          pushesSent: 0,
          pushWarning: message,
        });
      }

      const tickets = Array.isArray(expoJson?.data) ? expoJson.data : [];
      const succeededIds = [];
      const failedIds = [];
      sentRecipientIds.forEach((uid, index) => {
        const ticket = tickets[index];
        if (ticket && ticket.status === 'error') {
          failedIds.push(uid);
        } else {
          succeededIds.push(uid);
        }
      });

      await updateNotificationStatuses(db, eventId, editId, succeededIds, { pushStatus: 'sent' });
      if (failedIds.length > 0) {
        console.error('Some Expo push tickets failed:', tickets);
        await updateNotificationStatuses(db, eventId, editId, failedIds, {
          pushStatus: 'failed',
          pushError: 'One or more Expo push tickets returned an error.',
        });
      }

      return res.status(200).json({
        ok: true,
        changedFields: txResult.changedFields,
        notificationsCreated: txResult.recipients.length,
        pushesSent: succeededIds.length,
        ...(failedIds.length > 0 ? { pushWarning: 'Some push deliveries failed.' } : {}),
      });
    } catch (pushError) {
      const message = pushError instanceof Error ? pushError.message : 'Expo push network error.';
      console.error('Expo Push request threw:', message);
      await updateNotificationStatuses(db, eventId, editId, sentRecipientIds, {
        pushStatus: 'failed',
        pushError: message,
      });
      return res.status(200).json({
        ok: true,
        changedFields: txResult.changedFields,
        notificationsCreated: txResult.recipients.length,
        pushesSent: 0,
        pushWarning: message,
      });
    }
  } catch (error) {
    if (error instanceof HttpError) {
      return res.status(error.status).json({ error: error.message });
    }
    console.error('Unhandled /api/events/update error:', error);
    return res.status(500).json({ error: 'Internal server error.' });
  }
}
