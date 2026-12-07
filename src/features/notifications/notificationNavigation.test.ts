// @ts-nocheck — Run directly by Node's test runner.
import assert from 'node:assert/strict';
import test from 'node:test';
import { openNotificationRoute } from './notificationNavigation.ts';

test('routes event, direct, group, and incoming-request notifications', () => {
  const calls = [];
  const navigate = (...args) => calls.push(args);
  const memberIds = ['alice', 'bob'];
  openNotificationRoute(navigate, { kind: 'event', eventId: 'trip' });
  openNotificationRoute(navigate, { kind: 'direct_message', directConversationId: 'alice_bob', title: 'Bob', memberIds });
  openNotificationRoute(navigate, { kind: 'group_message', groupId: 'camping', title: 'Camping', memberIds });
  openNotificationRoute(navigate, { kind: 'friend_request' });
  openNotificationRoute(navigate, { kind: 'friend_request', accepted: true });
  assert.deepEqual(calls, [
    ['EventDetails', { eventId: 'trip' }],
    ['MainTabs', { screen: 'Messages', params: { screen: 'Conversation', initial: false,
      params: { kind: 'friend', directConversationId: 'alice_bob', title: 'Bob', memberIds } } }],
    ['MainTabs', { screen: 'Messages', params: { screen: 'Conversation', initial: false,
      params: { kind: 'group', groupId: 'camping', title: 'Camping', memberIds } } }],
    ['MainTabs', { screen: 'Profile', params: { screen: 'Friends', initial: false,
      params: { section: 'incoming' } } }],
    ['MainTabs', { screen: 'Profile', params: { screen: 'Friends', initial: false, params: undefined } }],
  ]);
});
