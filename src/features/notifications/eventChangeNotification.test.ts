// @ts-nocheck — Executed directly by Node's --experimental-strip-types test runner without @types/node.
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildEventChangeNotificationId,
  buildExpoPushMessages,
  detectChangedScheduleFields,
  extractEventIdFromNotificationData,
  formatEventChangeNotification,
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
