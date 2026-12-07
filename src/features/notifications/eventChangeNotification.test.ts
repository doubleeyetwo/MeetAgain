// @ts-nocheck — Executed directly by Node's --experimental-strip-types test runner without @types/node.
import assert from 'node:assert/strict';
import test from 'node:test';
import harness from '../../../scripts/events/screenHarness.cjs';
import {
  buildEventChangeNotificationId,
  buildExpoPushMessages,
  detectChangedScheduleFields,
  extractEventIdFromNotificationData,
  extractNotificationRoute,
  formatDirectMessageNotification,
  formatEventChangeNotification,
  formatEventChangePushNotification,
  formatFriendRequestBody,
  formatGroupMessageNotification,
  formatNewEventNotification,
  sendExpoPushMessages,
  shouldSuppressForegroundNotification,
} from './eventChangeNotification.ts';

test('detectChangedScheduleFields identifies date, time, location, and no-op edits', () => {
  const baseStart = +new Date(2026, 11, 5, 18);
  const baseEnd = +new Date(2026, 11, 5, 20);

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
        startAtMs: +new Date(2026, 11, 6, 18),
        endAtMs: +new Date(2026, 11, 6, 20),
        location: 'Cafe A',
      },
    ),
    ['date'],
  );

  assert.deepEqual(
    detectChangedScheduleFields(
      { startAtMs: baseStart, endAtMs: baseEnd, location: 'Cafe A' },
      {
        startAtMs: +new Date(2026, 11, 5, 19),
        endAtMs: +new Date(2026, 11, 5, 21),
        location: 'Cafe A',
      },
    ),
    ['time'],
  );

  assert.deepEqual(
    detectChangedScheduleFields(
      { startAtMs: baseStart, endAtMs: baseEnd, location: { name: 'Cafe A' } },
      {
        startAtMs: +new Date(2026, 11, 6, 19),
        endAtMs: +new Date(2026, 11, 6, 21),
        location: { name: 'Park B' },
      },
    ),
    ['date', 'time', 'location'],
  );
});

test('an edit crossing UTC midnight on the same local day only reports a time change', () => {
  const originalZone = process.env.TZ;
  try {
    process.env.TZ = 'America/Los_Angeles';
    const before = { startAtMs: Date.UTC(2026, 11, 10, 23), endAtMs: Date.UTC(2026, 11, 11, 0) };
    const after = { startAtMs: Date.UTC(2026, 11, 10, 22), endAtMs: Date.UTC(2026, 11, 10, 23) };
    const changedFields = detectChangedScheduleFields(before, after);
    assert.deepEqual(changedFields, ['time']);
    const { body } = formatEventChangePushNotification({ eventTitle: 'Hiking', editorName: 'Lela', changedFields }, after);
    assert.match(body, /^Lela changed the time for Hiking to /);
    assert.doesNotMatch(body, /changed the date/);

    const nextDay = { startAtMs: Date.UTC(2026, 11, 11, 22), endAtMs: Date.UTC(2026, 11, 11, 23) };
    assert.deepEqual(detectChangedScheduleFields(after, nextDay), ['date']);
  } finally {
    if (originalZone === undefined) delete process.env.TZ;
    else process.env.TZ = originalZone;
  }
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
      body: 'Bob changed the time and location for Event #1.',
    },
  );
});

test('includes the old and new titles and combines schedule changes into one description', () => {
  const notification = formatEventChangeNotification({
    previousTitle: 'Camp', eventTitle: 'Hike', editorName: 'Spencer', changedFields: ['date', 'time', 'location'],
  });
  assert.equal(notification.title, 'Hike');
  assert.equal(notification.body, 'Spencer renamed “Camp” to “Hike”. They also changed the date, time, and location.');
});

test('event push includes the new date, time range, and venue without the street address', () => {
  const start = new Date(2026, 11, 6, 19, 30);
  const end = new Date(2026, 11, 7, 1, 15);
  const preview = formatEventChangePushNotification({
    eventTitle: 'Hike', previousTitle: 'Camp', editorName: 'Spencer', changedFields: ['date', 'time', 'location'],
  }, { startAtMs: +start, endAtMs: +end, location: { name: 'Trailhead', address: '123 Private Road' } });
  const date = new Intl.DateTimeFormat(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
  const time = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit', timeZoneName: 'short' });
  assert.deepEqual(preview, {
    title: 'Hike',
    body: `Spencer renamed “Camp” to “Hike”. They also changed the date for Hike to ${date.format(start)} – ${date.format(end)}, the time to ${time.format(start)} – ${time.format(end)}, and the location to Trailhead.`,
  });
});

test('event push omits address-only locations and unchanged fields', () => {
  const schedule = { startAtMs: +new Date(2026, 11, 6, 12), endAtMs: +new Date(2026, 11, 6, 13), location: '123 Private Road' };
  const locationOnly = { eventTitle: 'Hike', changedFields: ['location'] };
  assert.deepEqual(formatEventChangePushNotification(locationOnly, schedule), formatEventChangeNotification(locationOnly));
  const params = { eventTitle: 'Hike', editorName: 'Spencer' };
  const date = new Intl.DateTimeFormat(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
  const time = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit', timeZoneName: 'short' });
  for (const [field, value] of [
    ['date', date.format(schedule.startAtMs)],
    ['time', `${time.format(schedule.startAtMs)} – ${time.format(schedule.endAtMs)}`],
    ['location', 'Trailhead'],
  ]) {
    const { body } = formatEventChangePushNotification({ ...params, changedFields: [field] }, { ...schedule, location: { name: 'Trailhead', address: schedule.location } });
    assert.equal(body, `Spencer changed the ${field} for Hike to ${value}.`);
  }
});

test('friend request copy uses the requester name when available and routes to incoming requests', () => {
  assert.equal(formatFriendRequestBody(' Spencer '), 'You received a friend request from Spencer.');
  assert.equal(formatFriendRequestBody(), 'You received a friend request.');
  assert.deepEqual(extractNotificationRoute({ type: 'friend_request' }), { kind: 'friend_request' });
});

test('friend request push targets the recipient and honors their opt-out', async () => {
  let enabled = true;
  const pushes = [];
  const { notifyFriendRequest } = harness.loadModule('src/features/notifications/notificationDispatcher.ts', {
    modules: {
      '@/config/firebase': { db: {} },
      '@/data/firestorePaths': harness.loadModule('src/data/firestorePaths.ts'),
      './eventChangeNotification': {
        ...harness.loadModule('src/features/notifications/eventChangeNotification.ts'),
        sendExpoPushMessages: async messages => pushes.push(...messages),
      },
      'firebase/firestore': {
        doc: (_, collection, uid) => ({ collection, uid }),
        getDoc: async ({ collection, uid }) => {
          assert.equal(uid, collection === 'publicProfiles' ? 'spencer' : 'alice');
          return { exists: () => true, data: () => collection === 'publicProfiles'
            ? { displayName: 'Spencer' }
            : { enabled, expoPushToken: 'ExponentPushToken[alice_token]' } };
        },
      },
    },
  });
  await notifyFriendRequest('spencer', 'alice');
  enabled = false;
  await notifyFriendRequest('spencer', 'alice');
  assert.equal(pushes.length, 1);
  assert.equal(pushes[0].to, 'ExponentPushToken[alice_token]');
  assert.equal(pushes[0].body, 'You received a friend request from Spencer.');
  assert.equal(pushes[0].data.type, 'friend_request');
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

test('shouldSuppressForegroundNotification suppresses only active conversation messages', () => {
  const dmData = {
    type: 'direct_message',
    directConversationId: 'u1_u2',
    title: 'Bob',
    memberIds: ['u1', 'u2'],
  };
  const groupData = {
    type: 'group_message',
    groupId: 'grp_1',
    title: 'Weekend Crew',
    memberIds: ['u1', 'u2', 'u3'],
  };
  const activeDmRoute = {
    name: 'Conversation',
    params: { kind: 'friend', directConversationId: 'u1_u2', title: 'Bob', memberIds: ['u1', 'u2'] },
  };
  const activeGroupRoute = {
    name: 'Conversation',
    params: { kind: 'group', groupId: 'grp_1', title: 'Weekend Crew', memberIds: ['u1', 'u2', 'u3'] },
  };

  assert.equal(shouldSuppressForegroundNotification(dmData, activeDmRoute), true);
  assert.equal(shouldSuppressForegroundNotification(groupData, activeGroupRoute), true);

  assert.equal(shouldSuppressForegroundNotification(dmData, activeGroupRoute), false);
  assert.equal(shouldSuppressForegroundNotification(groupData, activeDmRoute), false);
  assert.equal(
    shouldSuppressForegroundNotification(
      { ...dmData, directConversationId: 'u1_u3' },
      activeDmRoute,
    ),
    false,
  );
  assert.equal(
    shouldSuppressForegroundNotification(
      { ...groupData, groupId: 'grp_2' },
      activeGroupRoute,
    ),
    false,
  );

  assert.equal(shouldSuppressForegroundNotification(dmData, { name: 'Messages' }), false);
  assert.equal(shouldSuppressForegroundNotification(dmData, undefined), false);

  assert.equal(
    shouldSuppressForegroundNotification({ type: 'event', eventId: 'evt_1' }, activeDmRoute),
    false,
  );
  assert.equal(
    shouldSuppressForegroundNotification({ type: 'friend_request' }, activeDmRoute),
    false,
  );
});
