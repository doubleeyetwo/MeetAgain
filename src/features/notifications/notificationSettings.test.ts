// @ts-nocheck — Executed directly by Node's --experimental-strip-types test runner without @types/node.
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildNotificationTogglePayload,
  DEFAULT_NOTIFICATIONS_ENABLED,
  isValidExpoPushToken,
  buildRemindersTogglePayload,
  resolveNotificationsEnabled,
  resolveRemindersEnabled,
  shouldSendNotification,
} from './notificationSettings.ts';

test('new users default to notifications enabled when doc or field is missing', () => {
  assert.equal(DEFAULT_NOTIFICATIONS_ENABLED, true);
  assert.equal(resolveNotificationsEnabled(null), true);
  assert.equal(resolveNotificationsEnabled(undefined), true);
  assert.equal(resolveNotificationsEnabled({}), true);
  assert.equal(shouldSendNotification(null), true);
  assert.equal(shouldSendNotification({}), true);
});

test('explicit disabled preference suppresses notifications', () => {
  assert.equal(resolveNotificationsEnabled({ enabled: false }), false);
  assert.equal(shouldSendNotification({ enabled: false }), false);
});

test('explicit enabled preference allows notifications', () => {
  assert.equal(resolveNotificationsEnabled({ enabled: true }), true);
  assert.equal(shouldSendNotification({ enabled: true }), true);
});

test('isValidExpoPushToken accepts valid Expo tokens and rejects invalid values', () => {
  assert.equal(isValidExpoPushToken('ExponentPushToken[abc123_XYZ-9]'), true);
  assert.equal(isValidExpoPushToken(''), false);
  assert.equal(isValidExpoPushToken('not-a-token'), false);
  assert.equal(isValidExpoPushToken('ExponentPushToken[]'), false);
  assert.equal(isValidExpoPushToken(null), false);
  assert.equal(isValidExpoPushToken(`ExponentPushToken[${'a'.repeat(250)}]`), false);
});

test('buildNotificationTogglePayload preserves valid existing token and omits invalid ones', () => {
  assert.deepEqual(
    buildNotificationTogglePayload(false, 'ExponentPushToken[validToken_1]'),
    { enabled: false, expoPushToken: 'ExponentPushToken[validToken_1]' },
  );
  assert.deepEqual(buildNotificationTogglePayload(true, null), { enabled: true });
  assert.deepEqual(buildNotificationTogglePayload(false, 'invalid'), { enabled: false });
});

test('reminders default on, follow the master toggle, and respect an explicit choice', () => {
  assert.equal(resolveRemindersEnabled(null), true);
  assert.equal(resolveRemindersEnabled({}), true);
  assert.equal(resolveRemindersEnabled({ enabled: true, reminders: true }), true);
  assert.equal(resolveRemindersEnabled({ enabled: true, reminders: false }), false);
  // Turning all notifications off turns reminders off with them.
  assert.equal(resolveRemindersEnabled({ enabled: false, reminders: true }), false);
});

test('toggling one preference preserves the other and any stored token', () => {
  const token = 'ExponentPushToken[abc-123]';

  assert.deepEqual(buildRemindersTogglePayload(false, { enabled: true, expoPushToken: token }), {
    enabled: true,
    reminders: false,
    expoPushToken: token,
  });
  // A new user flipping reminders off keeps the default-on master toggle.
  assert.deepEqual(buildRemindersTogglePayload(false, null), { enabled: true, reminders: false });

  assert.deepEqual(buildNotificationTogglePayload(false, token, false), {
    enabled: false,
    expoPushToken: token,
    reminders: false,
  });
  assert.deepEqual(buildNotificationTogglePayload(true, undefined, undefined), { enabled: true });
});
