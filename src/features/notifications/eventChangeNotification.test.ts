// @ts-nocheck — Executed directly by Node's --experimental-strip-types test runner without @types/node.
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildEventChangeNotificationId,
  buildExpoPushMessages,
  detectChangedScheduleFields,
  extractEventIdFromNotificationData,
  extractNotificationRoute,
  formatDirectMessageNotification,
  formatEventChangeNotification,
  formatGroupMessageNotification,
  formatNewEventNotification,
  sendExpoPushMessages,
} from './eventChangeNotification.ts';

test('detectChangedScheduleFields identifies date, time, location, and no-op edits', () => {
  const baseStart = Date.UTC(2026, 11, 5, 18, 0);
  const baseEnd = Date.UTC(2026, 11, 5, 20, 0);

  assert.deepEqual(
    detectChangedScheduleFields(
      { startAtMs: baseStart, endAtMs: baseEnd, location: 'Cafe A' },
      { startAtMs: baseStart, endAtMs: baseEnd, location: 'Cafe A' },
    ),
    [],
  );

  assert.deepEqual(
    detectChangedScheduleFields(
      { startAtMs: baseStart, endAtMs: baseEnd, location: 'Cafe A' },
      {
        startAtMs: Date.UTC(2026, 11, 6, 18, 0),
        endAtMs: Date.UTC(2026, 11, 6, 20, 0),
        location: 'Cafe A',
      },
    ),
    ['date'],
  );

  assert.deepEqual(
    detectChangedScheduleFields(
      { startAtMs: baseStart, endAtMs: baseEnd, location: 'Cafe A' },
      {
        startAtMs: Date.UTC(2026, 11, 5, 19, 0),
        endAtMs: Date.UTC(2026, 11, 5, 21, 0),
        location: 'Cafe A',
      },
    ),
    ['time'],
  );

  assert.deepEqual(
    detectChangedScheduleFields(
      { startAtMs: baseStart, endAtMs: baseEnd, location: { name: 'Cafe A' } },
      {
        startAtMs: Date.UTC(2026, 11, 6, 19, 0),
        endAtMs: Date.UTC(2026, 11, 6, 21, 0),
        location: { name: 'Park B' },
      },
    ),
    ['date', 'time', 'location'],
  );
});

test('formatEventChangeNotification names event, editor, and changed fields', () => {
  assert.deepEqual(
    formatEventChangeNotification({
      eventTitle: 'Event #1',
      editorName: 'Bob',
      changedFields: ['time', 'location'],
    }),
    {
      title: 'Event #1',
      body: 'Bob updated the time and location for Event #1',
    },
  );
});

test('buildEventChangeNotificationId builds deterministic per-recipient keys', () => {
  assert.equal(
    buildEventChangeNotificationId('evt1', 'edit_abc12345', 'user2'),
    'eventChange_evt1_edit_abc12345_user2',
  );
});

test('buildExpoPushMessages respects opt-out, default-enabled, and token validity', () => {
  const result = buildExpoPushMessages({
    recipients: ['u_enabled', 'u_default_enabled', 'u_opted_out', 'u_missing_token', 'u_bad_token'],
    settingsByUid: {
      u_enabled: { enabled: true, expoPushToken: 'ExponentPushToken[good_token_1]' },
      u_default_enabled: { expoPushToken: 'ExponentPushToken[default_token_2]' },
      u_opted_out: { enabled: false, expoPushToken: 'ExponentPushToken[muted_token_3]' },
      u_missing_token: undefined,
      u_bad_token: { enabled: true, expoPushToken: 'invalid-token' },
    },
    title: 'Event #1',
    body: 'Bob updated the time for Event #1',
    eventId: 'evt1',
  });

  assert.deepEqual(result.sentRecipientIds, ['u_enabled', 'u_default_enabled']);
  assert.deepEqual(result.skippedRecipientIds, ['u_opted_out', 'u_missing_token', 'u_bad_token']);
  assert.deepEqual(result.messages, [
    {
      to: 'ExponentPushToken[good_token_1]',
      sound: 'default',
      title: 'Event #1',
      body: 'Bob updated the time for Event #1',
      data: { type: 'event', eventId: 'evt1' },
    },
    {
      to: 'ExponentPushToken[default_token_2]',
      sound: 'default',
      title: 'Event #1',
      body: 'Bob updated the time for Event #1',
      data: { type: 'event', eventId: 'evt1' },
    },
  ]);
});

test('extractEventIdFromNotificationData extracts eventId cleanly', () => {
  assert.equal(extractEventIdFromNotificationData({ type: 'event', eventId: 'evt_42' }), 'evt_42');
  assert.equal(extractEventIdFromNotificationData({ eventId: '  ' }), null);
  assert.equal(extractEventIdFromNotificationData(null), null);
});

test('sendExpoPushMessages skips empty lists and posts non-empty payloads to Expo', async () => {
  let calls = 0;
  let capturedUrl = '';
  let capturedBody = null;

  await sendExpoPushMessages([], async () => {
    calls += 1;
    return new Response('{}', { status: 200 });
  });
  assert.equal(calls, 0);

  const payload = [
    {
      to: 'ExponentPushToken[good_token_1]',
      sound: 'default' as const,
      title: 'Event #1',
      body: 'Bob updated the time for Event #1',
      data: { type: 'event' as const, eventId: 'evt_1' },
    },
  ];

  await sendExpoPushMessages(payload, async (url, init) => {
    calls += 1;
    capturedUrl = String(url);
    capturedBody = JSON.parse(String(init?.body));
    return new Response(JSON.stringify({ data: [{ status: 'ok' }] }), { status: 200 });
  });

  assert.equal(calls, 1);
  assert.equal(capturedUrl, 'https://exp.host/--/api/v2/push/send');
  assert.deepEqual(capturedBody, payload);
});

test('formatDirectMessageNotification handles text, photo-only, and long previews', () => {
  assert.deepEqual(
    formatDirectMessageNotification({ senderName: 'Bob', text: 'Hey, are we still on?' }),
    { title: 'Bob', body: 'Hey, are we still on?' },
  );
  assert.deepEqual(
    formatDirectMessageNotification({ senderName: 'Bob', text: '', hasImage: true }),
    { title: 'Bob', body: 'Sent a photo' },
  );
  const longResult = formatDirectMessageNotification({
    senderName: 'Bob',
    text: 'a'.repeat(160),
  });
  assert.equal(longResult.body.length, 140);
  assert.equal(longResult.body.endsWith('…'), true);
});

test('formatGroupMessageNotification includes group name, sender, and message or photo', () => {
  assert.deepEqual(
    formatGroupMessageNotification({
      groupName: 'Weekend Crew',
      senderName: 'Alice',
      text: 'See you at 5!',
    }),
    { title: 'Weekend Crew', body: 'Alice: See you at 5!' },
  );
  assert.deepEqual(
    formatGroupMessageNotification({
      groupName: 'Weekend Crew',
      senderName: 'Alice',
      text: '',
      hasImage: true,
    }),
    { title: 'Weekend Crew', body: 'Alice sent a photo' },
  );
});

test('formatNewEventNotification names creator and event title', () => {
  assert.deepEqual(
    formatNewEventNotification({ eventTitle: 'Beach Day', creatorName: 'Alice' }),
    { title: 'Beach Day', body: 'Alice invited you to Beach Day' },
  );
});

test('extractNotificationRoute parses event, DM, group, and invalid payloads', () => {
  assert.deepEqual(extractNotificationRoute({ type: 'event', eventId: 'evt_1' }), {
    kind: 'event',
    eventId: 'evt_1',
  });
  assert.deepEqual(
    extractNotificationRoute({
      type: 'direct_message',
      directConversationId: 'u1_u2',
      title: 'Bob',
      memberIds: ['u1', 'u2'],
    }),
    {
      kind: 'direct_message',
      directConversationId: 'u1_u2',
      title: 'Bob',
      memberIds: ['u1', 'u2'],
    },
  );
  assert.deepEqual(
    extractNotificationRoute({
      type: 'group_message',
      groupId: 'grp_1',
      title: 'Weekend Crew',
      memberIds: ['u1', 'u2', 'u3'],
    }),
    {
      kind: 'group_message',
      groupId: 'grp_1',
      title: 'Weekend Crew',
      memberIds: ['u1', 'u2', 'u3'],
    },
  );
  assert.equal(extractNotificationRoute({ type: 'direct_message', memberIds: [] }), null);
  assert.equal(extractNotificationRoute(null), null);
});
