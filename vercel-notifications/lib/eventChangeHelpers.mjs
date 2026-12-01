export function isValidExpoPushToken(token) {
  return (
    typeof token === 'string' &&
    token.length <= 255 &&
    /^ExponentPushToken\[[A-Za-z0-9_-]+\]$/.test(token)
  );
}

export function shouldSendPush(settingsDoc) {
  if (typeof settingsDoc?.enabled === 'boolean') {
    return settingsDoc.enabled;
  }
  return true;
}

export function isValidEditId(editId) {
  return typeof editId === 'string' && /^[A-Za-z0-9_-]{8,128}$/.test(editId);
}

export function buildEventChangeNotificationId(eventId, editId, recipientId) {
  return `eventChange_${eventId}_${editId}_${recipientId}`;
}

export function normalizeLocation(location) {
  if (location == null) return null;
  if (typeof location === 'string') {
    const trimmed = location.trim();
    return trimmed ? trimmed : null;
  }
  if (typeof location === 'object') {
    const name = typeof location.name === 'string' ? location.name.trim() : '';
    const address = typeof location.address === 'string' ? location.address.trim() : '';
    if (!name && !address) return null;
    return JSON.stringify({ address, name });
  }
  return null;
}

function utcDateKey(ms) {
  return new Date(ms).toISOString().slice(0, 10);
}

function utcTimeKey(ms) {
  return new Date(ms).toISOString().slice(11, 16);
}

/**
 * Compares before/after schedule & location values and returns changed categories
 * in deterministic display order: ['date', 'time', 'location'].
 */
export function detectChangedScheduleFields(before, after) {
  const changed = [];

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

export function formatChangedFieldsList(fields) {
  if (fields.length === 0) return 'details';
  if (fields.length === 1) return fields[0];
  if (fields.length === 2) return `${fields[0]} and ${fields[1]}`;
  return `${fields.slice(0, -1).join(', ')}, and ${fields[fields.length - 1]}`;
}

export function formatEventChangeNotification({ eventTitle, editorName, changedFields }) {
  const title = (typeof eventTitle === 'string' && eventTitle.trim()) || 'Event Updated';
  const actor = (typeof editorName === 'string' && editorName.trim()) || 'Someone';
  const summary = formatChangedFieldsList(changedFields);
  return {
    title,
    body: `${actor} updated the ${summary} for ${title}`,
  };
}

export function buildExpoPushMessages({
  recipients,
  settingsByUid,
  title,
  body,
  eventId,
}) {
  const messages = [];
  const sentRecipientIds = [];
  const skippedRecipientIds = [];

  for (const uid of recipients) {
    const settings = settingsByUid?.[uid];
    const token = settings?.expoPushToken;
    if (!shouldSendPush(settings) || !isValidExpoPushToken(token)) {
      skippedRecipientIds.push(uid);
      continue;
    }

    sentRecipientIds.push(uid);
    messages.push({
      to: token,
      sound: 'default',
      title,
      body,
      data: { type: 'event', eventId },
    });
  }

  return { messages, sentRecipientIds, skippedRecipientIds };
}
