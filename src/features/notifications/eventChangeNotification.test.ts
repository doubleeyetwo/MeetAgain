// @ts-nocheck — Executed directly by Node's --experimental-strip-types test runner without @types/node.
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  extractEventIdFromNotificationData,
  hasScheduleOrLocationChange,
  resolveNotificationBackendMode,
  saveEventDetailsViaBackend,
} from './eventChangeNotification.ts';
import {
  buildEventChangeNotificationId,
  buildExpoPushMessages,
  detectChangedScheduleFields,
  formatEventChangeNotification,
} from '../../../vercel-notifications/lib/eventChangeHelpers.mjs';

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

test('buildEventChangeNotificationId builds deterministic per-recipient idempotency keys', () => {
  assert.equal(
    buildEventChangeNotificationId('evt1', 'edit_abc12345', 'user2'),
    'eventChange_evt1_edit_abc12345_user2',
  );
});

test('buildExpoPushMessages respects opt-out and token validity', () => {
  const result = buildExpoPushMessages({
    recipients: ['u_enabled', 'u_opted_out', 'u_missing_token', 'u_bad_token'],
    settingsByUid: {
      u_enabled: { enabled: true, expoPushToken: 'ExponentPushToken[good_token_1]' },
      u_opted_out: { enabled: false, expoPushToken: 'ExponentPushToken[muted_token_2]' },
      u_missing_token: undefined,
      u_bad_token: { enabled: true, expoPushToken: 'invalid-token' },
    },
    title: 'Event #1',
    body: 'Bob updated the time for Event #1',
    eventId: 'evt1',
  });

  assert.deepEqual(result.sentRecipientIds, ['u_enabled']);
  assert.deepEqual(result.skippedRecipientIds, ['u_opted_out', 'u_missing_token', 'u_bad_token']);
  assert.deepEqual(result.messages, [
    {
      to: 'ExponentPushToken[good_token_1]',
      sound: 'default',
      title: 'Event #1',
      body: 'Bob updated the time for Event #1',
      data: { type: 'event', eventId: 'evt1' },
    },
  ]);
});

test('resolveNotificationBackendMode fails loudly on non-dev native builds without URL', () => {
  assert.equal(
    resolveNotificationBackendMode({
      hasScheduleChange: false,
      apiUrl: '',
      isDev: false,
      platformOS: 'ios',
    }),
    'direct',
  );
  assert.equal(
    resolveNotificationBackendMode({
      hasScheduleChange: true,
      apiUrl: 'https://meetagain.vercel.app',
      isDev: false,
      platformOS: 'ios',
    }),
    'backend',
  );
  assert.equal(
    resolveNotificationBackendMode({
      hasScheduleChange: true,
      apiUrl: '',
      isDev: false,
      platformOS: 'ios',
    }),
    'missing_config',
  );
  assert.equal(
    resolveNotificationBackendMode({
      hasScheduleChange: true,
      apiUrl: '',
      isDev: true,
      platformOS: 'ios',
    }),
    'direct',
  );
});

test('hasScheduleOrLocationChange and extractEventIdFromNotificationData handle payloads cleanly', () => {
  assert.equal(hasScheduleOrLocationChange({ title: 'New Name' }), false);
  assert.equal(hasScheduleOrLocationChange({ location: 'Park' }), true);
  assert.equal(extractEventIdFromNotificationData({ type: 'event', eventId: 'evt_42' }), 'evt_42');
  assert.equal(extractEventIdFromNotificationData({ eventId: '  ' }), null);
  assert.equal(extractEventIdFromNotificationData(null), null);
});

test('saveEventDetailsViaBackend serializes timestamps and surfaces backend errors', async () => {
  let capturedUrl = '';
  let capturedBody = null;

  const result = await saveEventDetailsViaBackend({
    apiUrl: 'https://example.vercel.app/',
    eventId: 'evt_1',
    editId: 'edit_12345678',
    idToken: 'tok_abc',
    changes: {
      startAt: { toMillis: () => 1700000000000 },
      location: 'Cafe B',
    },
    fetchImpl: async (url, init) => {
      capturedUrl = String(url);
      capturedBody = JSON.parse(String(init?.body));
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    },
  });

  assert.equal(capturedUrl, 'https://example.vercel.app/api/events/update');
  assert.deepEqual(capturedBody, {
    eventId: 'evt_1',
    editId: 'edit_12345678',
    changes: { startAtMs: 1700000000000, location: 'Cafe B' },
  });
  assert.deepEqual(result, { ok: true });

  await assert.rejects(
    saveEventDetailsViaBackend({
      apiUrl: 'https://example.vercel.app',
      eventId: 'evt_1',
      idToken: 'tok_abc',
      changes: { location: 'Cafe B' },
      fetchImpl: async () =>
        new Response(JSON.stringify({ error: 'Only creator can edit.' }), { status: 403 }),
    }),
    /Only creator can edit\./,
  );
});
