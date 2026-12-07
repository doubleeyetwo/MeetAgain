// @ts-nocheck — Run directly by Node's test runner.
import assert from 'node:assert/strict';
import test from 'node:test';
import harness from '../../../../scripts/events/screenHarness.cjs';

test('a history row opens its destination on the first tap and the last dismissal shows the empty state', async () => {
  let publish;
  let dismissRecords = async () => publish([]);
  let hook = 0;
  const slots = [];
  const effects = [];
  const calls = [];
  const database = {};
  const { openNotificationRoute } = harness.loadModule('src/features/notifications/notificationNavigation.ts');
  const formatter = harness.loadModule('src/features/notifications/eventChangeNotification.ts');
  const { groupNotificationHistory, describeGroupedNotification } = harness.loadModule('src/features/notifications/notificationHistory.ts', {
    modules: { 'firebase/firestore': {}, '@/data/firestorePaths': {}, './eventChangeNotification': formatter },
  });
  const row = harness.host('NotificationRow');
  const { NotificationsScreen } = harness.loadScreen('src/features/notifications/screens/NotificationsScreen.tsx', {
    react: {
      useRef: current => slots[hook++] ??= { current },
      useMemo: compute => compute(),
      useState: initial => {
        const slot = hook++;
        if (!(slot in slots)) slots[slot] = initial;
        return [slots[slot], next => { slots[slot] = typeof next === 'function' ? next(slots[slot]) : next; }];
      },
      useEffect: effect => effects.push(effect),
    },
    'react-native': { ...harness.reactNative, Platform: { select: options => options.default } },
    '@/features/auth/AuthContext': { useAuth: () => ({ user: { uid: 'alice' }, loading: false }) },
    '@/config/firebase': { db: database, auth: { currentUser: { uid: 'alice' } } },
    '@/data/firestorePaths': { collections: { publicProfiles: 'publicProfiles', events: 'events' } },
    '@react-navigation/native': { useNavigation: () => ({
      isFocused: () => true,
      navigate: assert.fail,
      getParent: () => ({ navigate: (...args) => calls.push(args) }),
    }) },
    'firebase/firestore': {
      doc: (parent, collection, id) => ({ parent, collection, id }),
      getDoc: async ({ id }) => ({ data: () => ({ spencer: { displayName: 'Spencer' }, canelo: { displayName: 'Canelo' } })[id] }),
      getDocFromServer: async ({ collection, id }) => {
        if (collection === 'polls' && id === 'supplies') return { data: () => ({ question: 'What should we bring?' }) };
        if (collection === 'events') {
          if (id === 'removed') throw new Error('permission-denied');
          return { data: () => ({ title: 'Hiking', creatorId: id === 'trip' ? 'canelo' : 'unknown' }) };
        }
        assert.ok((collection === 'directConversations' && id === 'alice_spencer')
          || (collection === 'groups' && id === 'camping'));
        return { data: () => ({ memberIds: ['alice', 'spencer'], name: 'Camping group' }) };
      },
    },
    '../notificationNavigation': { openNotificationRoute },
    '../eventChangeNotification': formatter,
    '../components/NotificationRow': { NotificationRow: row },
    '../notificationHistory': {
      subscribeToNotificationHistory: (_, uid, receive) => {
        assert.equal(uid, 'alice');
        publish = receive;
        return () => {};
      },
      deleteNotificationsFromHistory: (_, ids) => dismissRecords(ids),
      groupNotificationHistory,
      describeGroupedNotification,
    },
  });
  const child = NotificationsScreen({ active: true, openRow: null, onOpenRowChange() {} });
  const render = () => {
    hook = 0;
    return child.type(child.props);
  };
  assert.equal(harness.visibleText(render()).includes('No notifications'), false);
  effects.slice(0, 3).forEach(effect => effect());
  publish([]);
  assert.ok(harness.visibleText(render()).includes('No notifications'));
  const notifications = [
    { id: 'one', category: 'invitation', target: { kind: 'event', eventId: 'trip' } },
    { id: 'two', category: 'direct_message', target: { kind: 'direct_message', conversationId: 'alice_spencer' } },
    { id: 'three', category: 'group_poll', target: { kind: 'group_message', conversationId: 'camping' } },
    { id: 'four', category: 'friend_request', target: { kind: 'friend_request' } },
  ].map(notification => ({ ...notification, timestamp: 'Today', description: notification.category }));
  for (const notification of notifications) {
    publish([notification]);
    harness.findByType(render(), row).props.onOpen();
    await new Promise(resolve => setImmediate(resolve));
  }
  assert.equal(calls.length, 4);
  assert.equal(calls[0][0], 'EventDetails');
  assert.equal(calls[0][1].eventId, 'trip');
  assert.equal(calls[1][1].params.params.directConversationId, 'alice_spencer');
  assert.equal(calls[2][1].params.params.groupId, 'camping');
  assert.equal(calls[3][1].params.params.section, 'incoming');
  await harness.findByType(render(), row).props.onDismiss();
  assert.ok(harness.visibleText(render()).includes("You're all caught up!"));

  // The update names the participant who edited the event once their profile resolves.
  effects.length = 0;
  publish([{
    id: 'update', category: 'scheduleChange', senderId: 'spencer', timestamp: 'Today',
    description: 'The date, time, and location changed.',
    eventChange: { eventTitle: 'Hike', previousTitle: 'Camp', changedFields: ['date', 'time', 'location'] },
  }]);
  assert.equal(harness.findByType(render(), row).props.notification.description, 'The date, time, and location changed.');
  effects[0]();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(harness.findByType(render(), row).props.notification.description,
    'Spencer renamed “Camp” to “Hike”. They also changed the date, time, and location.');
  publish([{ id: 'request', category: 'friend_request', senderId: 'spencer', description: 'You received a friend request.' }]);
  assert.equal(harness.findByType(render(), row).props.notification.description, 'You received a friend request from Spencer.');

  const assignment = (assignmentType, eventId) => ({
    id: `${eventId}_${assignmentType}`, category: 'event_assignment', assignmentType,
    target: { kind: 'event', eventId }, description: 'You were assigned “Check the map”.',
  });
  const assignmentCopy = () => harness.findByType(render(), row).props.notification.description;
  const resolveAssignmentCopy = async () => {
    effects.length = 0;
    render();
    effects[3]();
    await new Promise(resolve => setImmediate(resolve));
    effects.length = 0;
    render();
    effects[0]();
    await new Promise(resolve => setImmediate(resolve));
    return assignmentCopy();
  };
  publish([assignment('task', 'trip')]);
  assert.equal(assignmentCopy(), 'You were assigned a task.');
  assert.equal(await resolveAssignmentCopy(), 'Canelo assigned you a task for Hiking.');
  publish([assignment('item', 'trip')]);
  assert.equal(assignmentCopy(), 'Canelo assigned you an item for Hiking.');
  publish([assignment('task', 'unknown')]);
  assert.equal(await resolveAssignmentCopy(), 'You were assigned a task for Hiking.');
  publish([assignment('item', 'removed')]);
  assert.equal(await resolveAssignmentCopy(), 'You were assigned an item.');

  const message = (id, kind, conversationId) => ({ id, category: kind, senderId: 'spencer',
    target: { kind, conversationId }, description: 'You received a new message.' });
  for (const [kind, targetId] of [['direct_message', 'alice_spencer'], ['group_message', 'camping']]) {
    const records = [message('photo', kind, targetId), message('text', kind, targetId)];
    publish(records);
    const grouped = harness.findByType(render(), row).props;
    assert.equal(grouped.grouped, true);
    grouped.onOpen();
    await new Promise(resolve => setImmediate(resolve));
    const destination = calls.at(-1)[1].params.params;
    assert.equal(destination.directConversationId ?? destination.groupId, targetId);
    dismissRecords = async ids => {
      assert.deepEqual(Array.from(ids), ['photo', 'text']);
      publish([message('new-photo', kind, targetId)]);
    };
    assert.equal(await grouped.onDismiss(), true);
    assert.deepEqual(Array.from(harness.findByType(render(), row).props.notification.records, record => record.id), ['new-photo']);
  }

  const vote = id => ({ id, category: 'group_poll_vote', senderId: 'spencer', pollId: 'supplies',
    target: { kind: 'group_message', conversationId: 'camping' }, description: 'A member voted in a poll.' });
  publish([vote('vote')]);
  effects.length = 0;
  render();
  effects[4]();
  await new Promise(resolve => setImmediate(resolve));
  const poll = harness.findByType(render(), row).props;
  assert.equal(poll.notification.description, 'Spencer voted on your poll "What should we bring?"');
  poll.onOpen();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls.at(-1)[1].params.params.groupId, 'camping');
  dismissRecords = async ids => {
    assert.deepEqual(Array.from(ids), ['vote']);
    publish([]);
  };
  assert.equal(await poll.onDismiss(), true);
  assert.ok(harness.visibleText(render()).includes("You're all caught up!"));
});
