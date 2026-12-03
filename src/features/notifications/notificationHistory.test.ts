// @ts-nocheck — Run directly by Node's test runner, like the other notification tests.
import assert from 'node:assert/strict';
import test from 'node:test';
import { Timestamp } from 'firebase/firestore';
import harness from '../../../scripts/events/screenHarness.cjs';

function setup() {
  const listeners = [];
  const deletes = [];
  const db = {};
  const denied = new Error('permission-denied');
  const service = harness.loadModule('src/features/notifications/notificationHistory.ts', {
    modules: {
      '@/data/firestorePaths': harness.loadModule('src/data/firestorePaths.ts'),
      'firebase/firestore': {
        Timestamp,
        collection: (database, name) => [database, name],
        where: (...constraint) => constraint,
        query: (path, constraint) => ({ path, constraint }),
        onSnapshot: (query, next, error) => {
          const listener = { query, next, error, stopped: false };
          listeners.push(listener);
          return () => { listener.stopped = true; };
        },
        doc: (database, collection, id) => ({ database, collection, id }),
        deleteDoc: async ref => {
          deletes.push(ref);
          if (ref.id === 'denied') throw denied;
        },
      },
    },
  });
  return { ...service, db, listeners, deletes, denied };
}

function event(id, { recipientId = 'alice', body = id, createdAt, type = 'event' } = {}) {
  return {
    id,
    data(options) {
      assert.equal(options.serverTimestamps, 'estimate');
      return { recipientId, body, createdAt, type };
    },
  };
}

test('subscribes by recipient only, maps Spencer’s event records and sorts newest first', () => {
  const { subscribeToNotificationHistory, db, listeners } = setup();
  let history;
  subscribeToNotificationHistory(db, 'alice', rows => { history = rows; }, assert.fail);
  const listener = listeners[0];
  assert.deepEqual(listener.query.path, [db, 'notifications']);
  assert.deepEqual(listener.query.constraint, ['recipientId', '==', 'alice']);

  const newest = new Timestamp(1800000000, 900);
  listener.next({ docs: [
    event('eventCreate_trip_alice', { createdAt: new Timestamp(1800000000, 100) }),
    event('eventCreate_lunch_bob', { recipientId: 'bob', createdAt: newest }),
    event('unrecognized', { type: 'unknown' }),
    event('eventCreate_lunch_alice'),
    event('eventChange_trip_edit1_alice', { body: 'Camping Trip starts at 9 AM', createdAt: newest }),
  ] });

  assert.deepEqual(Array.from(history, row => row.id), [
    'eventChange_trip_edit1_alice', 'eventCreate_trip_alice', 'eventCreate_lunch_alice',
  ]);
  assert.equal(history[0].category, 'scheduleChange');
  assert.equal(history[0].description, 'Camping Trip starts at 9 AM');
  const format = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
  assert.equal(history[0].timestamp, format.format(newest.toDate()));
  assert.equal(history[1].category, 'invitation');
  assert.equal(history[2].timestamp, 'Time unavailable');
});

test('unsubscribes on account change and ignores delayed data and errors from the old listener', () => {
  const { subscribeToNotificationHistory, db, listeners, denied } = setup();
  const stop = subscribeToNotificationHistory(db, 'alice', assert.fail, assert.fail);
  stop();
  assert.equal(listeners[0].stopped, true);

  const received = [];
  const errors = [];
  subscribeToNotificationHistory(db, 'bob', rows => received.push(...rows), error => errors.push(error));
  listeners[0].next({ docs: [event('eventCreate_trip_alice')] });
  listeners[0].error(denied);
  listeners[1].next({ docs: [event('eventCreate_trip_bob', { recipientId: 'bob' })] });
  listeners[1].error(denied);
  assert.deepEqual(received.map(row => row.id), ['eventCreate_trip_bob']);
  assert.deepEqual(errors, [denied]);
});

test('deletes the exact history document and propagates rejection to the swipe UI', async () => {
  const { deleteNotificationFromHistory, db, deletes, denied } = setup();
  await deleteNotificationFromHistory(db, 'eventCreate_trip_alice');
  assert.deepEqual(deletes[0], { database: db, collection: 'notifications', id: 'eventCreate_trip_alice' });
  await assert.rejects(deleteNotificationFromHistory(db, 'denied'), error => error === denied);
});

test('a rejected delete can restore the row through the next Firestore snapshot', async () => {
  const { subscribeToNotificationHistory, deleteNotificationFromHistory, db, listeners } = setup();
  const history = [];
  subscribeToNotificationHistory(db, 'alice', rows => history.push(Array.from(rows, row => row.id)), assert.fail);
  const document = event('denied');
  listeners[0].next({ docs: [document] });
  const deletion = deleteNotificationFromHistory(db, document.id);
  // Simulate the SDK’s local deletion followed by a server rejection and rollback.
  listeners[0].next({ docs: [] });
  await assert.rejects(deletion);
  listeners[0].next({ docs: [document] });
  assert.deepEqual(history, [['denied'], [], ['denied']]);
});

test('a mounted row springs closed after a failed dismissal and can be dismissed again', async () => {
  const targets = [];
  let finishSwipe;
  const { NotificationRow } = harness.loadScreen('src/features/notifications/components/NotificationRow.tsx', {
    react: {
      useEffect: run => run(),
      useRef: current => ({ current }),
    },
    'react-native': {
      Animated: {
        Value: class {},
        View: 'animated-view',
        spring: (_, { toValue }) => ({ start: () => targets.push(toValue) }),
        timing: (_, { toValue }) => ({
          start: callback => {
            targets.push(toValue);
            finishSwipe = callback;
          },
        }),
      },
      PanResponder: { create: panHandlers => ({ panHandlers }) },
      Platform: { OS: 'web' },
      Pressable: 'button',
      StyleSheet: { create: styles => styles },
      Text: 'text',
      View: 'view',
    },
  });
  let attempts = 0;
  const row = NotificationRow({
    notification: { id: '1', category: 'invitation', description: 'Camping Trip', timestamp: 'Today' },
    open: true,
    onOpenChange: assert.fail,
    onDismiss: async () => ++attempts === 2,
  });
  row.props.onLayout({ nativeEvent: { layout: { width: 320 } } });
  const deleteButton = row.props.children[0].props.children;
  deleteButton.props.onPress();
  await finishSwipe({ finished: true });
  deleteButton.props.onPress();
  await finishSwipe({ finished: true });
  assert.deepEqual(targets, [-72, -320, 0, -320]);
  assert.equal(attempts, 2);
});
