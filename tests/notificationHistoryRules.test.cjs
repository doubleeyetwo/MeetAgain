const assert = require('node:assert/strict');
const fs = require('node:fs');
const { execFileSync } = require('node:child_process');
const { after, before, test } = require('node:test');
const { assertFails, assertSucceeds, initializeTestEnvironment } = require('@firebase/rules-unit-testing');
const firestore = require('firebase/firestore');
const { collection, deleteDoc, doc, getDoc, getDocs, query, serverTimestamp, setDoc, updateDoc, where, writeBatch } = firestore;
const harness = require('../scripts/events/screenHarness.cjs');

let env;
before(async () => {
  env = await initializeTestEnvironment({
    projectId: 'demo-meetagain-notification-rules',
    firestore: { rules: fs.readFileSync('firestore.rules', 'utf8') },
  });
  await env.clearFirestore();
});
after(async () => { if (env) await env.cleanup(); });

async function seed(entries) {
  await env.withSecurityRulesDisabled(context => Promise.all(entries.map(([path, data]) =>
    setDoc(doc(context.firestore(), path), data),
  )));
}

for (const [type, collection, conversationId] of [
  ['direct_message', 'directConversations', 'alice_bob'],
  ['group_message', 'groups', 'camping'],
]) {
  test(`${type} history requires a new message and a real recipient, including after dismissal`, async () => {
    await seed([
      [`${collection}/${conversationId}`, { memberIds: ['alice', 'bob'] }],
      ['friendships/alice_bob', { status: 'accepted', memberIds: ['alice', 'bob'] }],
    ]);
    const alice = env.authenticatedContext('alice').firestore();
    const bob = env.authenticatedContext('bob').firestore();
    const messageId = 'Abcdefgh123456789012';
    const message = doc(alice, collection, conversationId, 'messages', messageId);
    const historyId = recipient => `${type}_${conversationId}_${messageId}_${recipient}`;
    const payload = recipientId => ({
      type, senderId: 'alice', recipientId, conversationId, messageId,
      title: 'New message', body: 'You received a new message.', createdAt: serverTimestamp(),
    });
    const write = recipient => {
      const batch = writeBatch(alice);
      batch.set(message, { senderId: 'alice', text: 'Private text', createdAt: serverTimestamp() });
      batch.set(doc(alice, 'notifications', historyId(recipient)), payload(recipient));
      return batch.commit();
    };

    await assertFails(write('charlie'));
    await assertFails(setDoc(doc(alice, 'notifications', historyId('bob')), payload('bob')));
    await assertSucceeds(write('bob'));
    const recipientRow = doc(bob, 'notifications', historyId('bob'));
    assert.equal((await assertSucceeds(getDoc(recipientRow))).data().body, 'You received a new message.');
    await assertFails(getDoc(doc(alice, 'notifications', historyId('bob'))));
    await assertSucceeds(deleteDoc(recipientRow));
    await assertFails(setDoc(doc(alice, 'notifications', historyId('bob')), payload('bob')));
  });
}

test('friend-request history is written only with a new or reopened pending request', async () => {
  await seed([
    ['users/carol', { username: 'carol' }],
    ['usernames/carol', { uid: 'carol' }],
    ['usernames/diana', { uid: 'diana' }],
  ]);
  const alice = env.authenticatedContext('carol').firestore();
  const bob = env.authenticatedContext('diana').firestore();
  const id = 'carol_diana';
  const relationship = doc(alice, 'friendships', id);
  const historyId = `friend_request_${id}_diana`;
  const senderRow = doc(alice, 'notifications', historyId);
  const recipientRow = doc(bob, 'notifications', historyId);
  const payload = () => ({
    type: 'friend_request', recipientId: 'diana', friendshipId: id,
    title: 'Friend request', body: 'You received a friend request.', createdAt: serverTimestamp(),
  });

  await assertFails(setDoc(senderRow, payload()));
  const send = writeBatch(alice);
  send.set(relationship, {
    memberIds: ['carol', 'diana'], requesterId: 'carol', recipientId: 'diana',
    requesterUsername: 'carol', recipientUsername: 'diana', status: 'pending',
    createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
  });
  send.set(senderRow, payload());
  await assertSucceeds(send.commit());
  await assertFails(setDoc(senderRow, payload()));
  await assertSucceeds(updateDoc(doc(bob, 'friendships', id), { status: 'declined', updatedAt: serverTimestamp() }));
  const reopen = writeBatch(alice);
  reopen.update(relationship, { status: 'pending', updatedAt: serverTimestamp() });
  reopen.set(senderRow, payload());
  await assertSucceeds(reopen.commit());
  assert.equal((await assertSucceeds(getDoc(recipientRow))).data().type, 'friend_request');
  await assertSucceeds(deleteDoc(recipientRow));
  await assertFails(setDoc(senderRow, payload()));
});

test('poll vote history records only the first vote and cannot replay after dismissal', async () => {
  const groupId = 'pollVoteGroup';
  const pollId = 'firstVotePoll';
  const voteId = (voterId, sourcePollId = pollId) =>
    `groupPollVote_${groupId.length}_${groupId}_${sourcePollId.length}_${sourcePollId}_${voterId.length}_${voterId}`;
  await seed([
    [`groups/${groupId}`, { memberIds: ['alice', 'bob', 'carol'], deleting: false }],
    [`groups/${groupId}/polls/${pollId}`, {
      createdBy: 'alice', question: 'Where?', options: ['Park', 'Cafe', 'Home'], votes: {},
      createdAt: firestore.Timestamp.fromMillis(Date.now()),
    }],
    [`groups/${groupId}/polls/forgedRecipientPoll`, {
      createdBy: 'alice', question: 'Where else?', options: ['Park', 'Cafe'], votes: {},
      createdAt: firestore.Timestamp.fromMillis(Date.now()),
    }],
    [`groups/${groupId}/polls/invalidVotePoll`, {
      createdBy: 'alice', question: 'Invalid?', options: ['Park', 'Cafe'], votes: {},
      createdAt: firestore.Timestamp.fromMillis(Date.now()),
    }],
    [`groups/${groupId}/polls/expiredPoll`, {
      createdBy: 'alice', question: 'Expired?', options: ['Park', 'Cafe'], votes: {}, durationHours: 1,
      createdAt: firestore.Timestamp.fromMillis(Date.now() - 2 * 60 * 60 * 1000),
    }],
  ]);

  const bob = env.authenticatedContext('bob').firestore();
  const alice = env.authenticatedContext('alice').firestore();
  const outsider = env.authenticatedContext('dave').firestore();
  const carol = env.authenticatedContext('carol').firestore();
  const vote = loadWriters(bob).castPollVote;
  const carolVote = loadWriters(carol).castPollVote;
  const pollRef = doc(bob, 'groups', groupId, 'polls', pollId);
  const historyRef = doc(alice, 'notifications', voteId('bob'));
  const carolHistoryRef = doc(alice, 'notifications', voteId('carol'));

  // Racing first votes serialize on the poll. Exactly one creates the row;
  // the retry changes/keeps the vote without generating a second notification.
  await Promise.all([
    vote(groupId, pollId, 'bob', 0),
    vote(groupId, pollId, 'bob', 1),
    carolVote(groupId, pollId, 'carol', 2),
  ]);
  const persistedVotes = (await getDoc(pollRef)).data().votes;
  const firstVote = persistedVotes.bob;
  assert.ok(firstVote === 0 || firstVote === 1);
  assert.equal(persistedVotes.carol, 2);
  const firstRow = await assertSucceeds(getDoc(historyRef));
  const carolRow = await assertSucceeds(getDoc(carolHistoryRef));
  assert.equal(carolRow.data().senderId, 'carol');
  assert.equal(carolRow.data().recipientId, 'alice');
  assert.deepEqual(Object.keys(firstRow.data()).sort(), [
    'body', 'conversationId', 'createdAt', 'pollId', 'recipientId', 'senderId', 'title', 'type',
  ]);
  assert.equal(firstRow.data().type, 'group_poll_vote');
  assert.equal(firstRow.data().senderId, 'bob');
  assert.equal(firstRow.data().recipientId, 'alice');
  assert.equal(firstRow.data().conversationId, groupId);
  assert.equal(firstRow.data().pollId, pollId);
  assert.equal(firstRow.data().title, 'Poll vote');
  assert.equal(firstRow.data().body, 'A member voted in a poll.');
  assert.equal(firstRow.data().createdAt.toMillis() > 0, true);

  await assert.rejects(loadWriters(outsider).castPollVote(groupId, pollId, 'dave', 2));
  await assert.rejects(loadWriters(env.unauthenticatedContext().firestore()).castPollVote(groupId, pollId, 'bob', 2));

  // Repeating the existing choice succeeds without adding a second row.
  await vote(groupId, pollId, 'bob', firstVote);
  assert.equal((await assertSucceeds(getDoc(historyRef))).data().type, 'group_poll_vote');

  // Later vote changes keep working but never create a replacement history row.
  await vote(groupId, pollId, 'bob', 2);
  assert.equal((await getDoc(pollRef)).data().votes.bob, 2);
  await assertSucceeds(deleteDoc(historyRef));
  await vote(groupId, pollId, 'bob', 0);
  await env.withSecurityRulesDisabled(async context => {
    assert.equal((await getDoc(doc(context.firestore(), 'notifications', voteId('bob')))).exists(), false);
  });

  // Replaying the old record without a first-vote source transition is denied.
  await assertFails(setDoc(historyRef, {
    type: 'group_poll_vote', senderId: 'bob', recipientId: 'alice', conversationId: groupId, pollId,
    title: 'Poll vote', body: 'A member voted in a poll.', createdAt: serverTimestamp(),
  }));
  // A current member cannot redirect a first-vote record to another member.
  const forged = writeBatch(bob);
  forged.update(doc(bob, 'groups', groupId, 'polls', 'forgedRecipientPoll'), { 'votes.bob': 0 });
  forged.set(doc(bob, 'notifications', voteId('bob', 'forgedRecipientPoll')), {
    type: 'group_poll_vote', senderId: 'bob', recipientId: 'carol', conversationId: groupId, pollId: 'forgedRecipientPoll',
    title: 'Poll vote', body: 'A member voted in a poll.', createdAt: serverTimestamp(),
  });
  await assertFails(forged.commit());

  // Invalid and expired first votes are denied by the existing vote rules and
  // leave both the poll and history collection unchanged.
  await assert.rejects(vote(groupId, 'invalidVotePoll', 'bob', 4));
  await assert.rejects(vote(groupId, 'expiredPoll', 'bob', 0));
  await env.withSecurityRulesDisabled(async context => {
    const db = context.firestore();
    for (const id of ['invalidVotePoll', 'expiredPoll']) {
      assert.deepEqual((await getDoc(doc(db, 'groups', groupId, 'polls', id))).data().votes, {});
      assert.equal((await getDoc(doc(db, 'notifications', voteId('bob', id)))).exists(), false);
    }
  });
});

test('poll vote history is separate per poll and creator votes do not notify themselves', async () => {
  const groupId = 'pollVoteSeparate';
  const members = ['alice', 'bob'];
  await seed([
    [`groups/${groupId}`, { memberIds: members, deleting: false }],
    [`groups/${groupId}/polls/first_poll`, {
      createdBy: 'alice', question: 'First?', options: ['A', 'B'], votes: {}, createdAt: firestore.Timestamp.fromMillis(Date.now()),
    }],
    [`groups/${groupId}/polls/second_poll`, {
      createdBy: 'alice', question: 'Second?', options: ['A', 'B'], votes: {}, createdAt: firestore.Timestamp.fromMillis(Date.now()),
    }],
    [`groups/${groupId}/polls/creator_poll`, {
      createdBy: 'alice', question: 'Self?', options: ['A', 'B'], votes: {}, createdAt: firestore.Timestamp.fromMillis(Date.now()),
    }],
  ]);
  const bob = env.authenticatedContext('bob').firestore();
  const alice = env.authenticatedContext('alice').firestore();
  const writer = loadWriters(bob);
  await writer.castPollVote(groupId, 'first_poll', 'bob', 0);
  await writer.castPollVote(groupId, 'second_poll', 'bob', 1);
  const firstId = `groupPollVote_${groupId.length}_${groupId}_10_first_poll_3_bob`;
  const secondId = `groupPollVote_${groupId.length}_${groupId}_11_second_poll_3_bob`;
  assert.equal((await assertSucceeds(getDoc(doc(alice, 'notifications', firstId)))).data().pollId, 'first_poll');
  assert.equal((await assertSucceeds(getDoc(doc(alice, 'notifications', secondId)))).data().pollId, 'second_poll');
  assert.notEqual(firstId, secondId);

  await loadWriters(alice).castPollVote(groupId, 'creator_poll', 'alice', 1);
  await env.withSecurityRulesDisabled(async context => {
    const selfVoteHistory = await getDocs(query(collection(context.firestore(), 'notifications'), where('pollId', '==', 'creator_poll')));
    assert.equal(selfVoteHistory.size, 0);
  });
});

test('grouped dismissal persists for a text and photo while a new message arrives', async () => {
  const groupId = 'dismissGroupMessage';
  await seed([[`groups/${groupId}`, { memberIds: ['alice', 'bob'], createdBy: 'alice', adminIds: ['alice'], deleting: false }]]);
  const alice = env.authenticatedContext('alice').firestore();
  const bob = env.authenticatedContext('bob').firestore();
  const writers = loadWriters(alice);
  const { deleteNotificationsFromHistory } = harness.loadModule('src/features/notifications/notificationHistory.ts', {
    modules: {
      'firebase/firestore': firestore,
      '@/data/firestorePaths': { collections: { notifications: 'notifications' } },
      './eventChangeNotification': {},
    },
  });
  const history = async database => (await firestore.getDocsFromServer(
    query(collection(database, 'notifications'), where('recipientId', '==', 'bob')),
  )).docs.filter(snapshot => snapshot.data().type === 'group_message' && snapshot.data().conversationId === groupId);

  await writers.sendGroupMessage(groupId, 'alice', 'First update');
  await writers.sendGroupPhoto(groupId, 'alice', 'data:image/jpeg;base64,YQ==', '');
  const captured = (await history(bob)).map(snapshot => snapshot.id);
  assert.equal(captured.length, 2);
  await Promise.all([
    deleteNotificationsFromHistory(bob, captured),
    writers.sendGroupMessage(groupId, 'alice', 'Second update'),
  ]);
  const reloaded = env.authenticatedContext('bob').firestore();
  const remaining = await history(reloaded);
  assert.equal(remaining.length, 1);
  assert.equal(captured.includes(remaining[0].id), false);
  assert.equal('readAt' in remaining[0].data(), false);
});

function loadWriters(db) {
  // Firestore checks the prototype of objects, including nested maps. The VM
  // creates those in another realm, so convert plain data into this realm.
  function normalize(data) {
    if (Array.isArray(data)) return Array.from(data, normalize);
    if (data && data.constructor?.name === 'Object') {
      return Object.fromEntries(Object.entries(data).map(([key, value]) => [key, normalize(value)]));
    }
    return data;
  }
  function normalizeWriter(writer) {
    return {
      set: (ref, data) => writer.set(ref, normalize(data)),
      update: (ref, data) => writer.update(ref, normalize(data)),
      delete: ref => writer.delete(ref),
    };
  }
  const modules = {
    'firebase/firestore': {
      ...firestore,
      writeBatch(database) {
        const batch = writeBatch(database);
        return { ...normalizeWriter(batch), commit: () => batch.commit() };
      },
      updateDoc: (ref, data) => updateDoc(ref, normalize(data)),
      setDoc: (ref, data) => setDoc(ref, normalize(data)),
      runTransaction: (database, update) => firestore.runTransaction(database, transaction =>
        update({ ...normalizeWriter(transaction), get: ref => transaction.get(ref) })),
    },
    '@/config/firebase': { db },
    '@/data/firestorePaths': harness.loadModule('src/data/firestorePaths.ts'),
    './eventChangeNotification': {},
    '@/features/auth/profilePhoto': { PROFILE_PHOTO_MAX_DATA_URL_LENGTH: 200023 },
  };
  const dispatcher = harness.loadModule('src/features/notifications/notificationDispatcher.ts', { modules });
  // Test Firestore writes without contacting Expo's push delivery service.
  modules['@/features/notifications/notificationDispatcher'] = {
    ...dispatcher, notifyDirectMessage: async () => {}, notifyGroupMessage: async () => {}, notifyNewEvent: async () => {},
  };
  modules['@/features/notifications/eventChangeNotification'] = {
    ...harness.loadModule('src/features/notifications/eventChangeNotification.ts'), sendExpoPushMessages: async () => {},
  };
  const messages = harness.loadModule('src/features/messages/messages.ts', { modules });
  modules['./messages'] = messages;
  const eventEditing = harness.loadModule('src/features/events/eventEditingService.ts', { modules });
  modules['@/features/events/eventEditingService'] = eventEditing;
  modules['./eventEditingService'] = eventEditing;
  modules['./eventPlanning'] = harness.loadModule('src/features/events/eventPlanning.ts');
  return {
    ...messages,
    ...eventEditing,
    ...harness.loadModule('src/features/events/eventService.ts', { modules }),
    ...harness.loadModule('src/features/messages/groups.ts', { modules }),
    ...harness.loadModule('src/features/friends/friendships.ts', { modules }),
    ...harness.loadModule('src/features/messages/polls.ts', { modules }),
    ...harness.loadModule('src/features/messages/directMessages.ts', { modules: { ...modules, './messages': messages } }),
  };
}

async function verifyWriters(environment, expectHistory) {
  const memberIds = ['erin', 'frank', 'george', 'harry', 'irene', 'jane', 'kate', 'lisa', 'mike', 'nick'];
  await environment.withSecurityRulesDisabled(async context => {
    const db = context.firestore();
    await Promise.all([
      setDoc(doc(db, 'friendships/erin_frank'), { status: 'accepted', memberIds: memberIds.slice(0, 2) }),
      setDoc(doc(db, 'directConversations/erin_frank'), { memberIds: memberIds.slice(0, 2) }),
      setDoc(doc(db, 'groups/largeGroup'), { memberIds }),
      setDoc(doc(db, 'directConversations/erin_frank/messages/existing'), { senderId: 'frank', text: 'Earlier message' }),
    ]);
  });
  const erin = environment.authenticatedContext('erin').firestore();
  const writers = loadWriters(erin);
  await writers.sendDirectMessage('erin_frank', 'erin', 'first private message');
  await writers.sendDirectMessage('erin_frank', 'erin', 'second private message');
  await writers.sendGroupMessage('largeGroup', 'erin', 'first group item');
  await writers.sendGroupPhoto('largeGroup', 'erin', 'data:image/jpeg;base64,YQ==', 'second group item');
  await writers.sendGroupPoll('largeGroup', 'erin', 'Where next?', ['Park', 'Cafe'], 1);

  assert.equal((await getDocs(collection(erin, 'directConversations/erin_frank/messages'))).size, 3);
  assert.equal((await getDocs(collection(erin, 'groups/largeGroup/messages'))).size, 3);
  assert.equal((await getDocs(collection(erin, 'groups/largeGroup/polls'))).size, 1);
  for (const uid of memberIds) {
    const db = environment.authenticatedContext(uid).firestore();
    const history = await getDocs(query(collection(db, 'notifications'), where('recipientId', '==', uid)));
    const rows = history.docs.map(item => item.data());
    const expected = !expectHistory || uid === 'erin' ? [] : uid === 'frank'
      ? ['direct_message', 'direct_message', 'group_message', 'group_message', 'group_poll']
      : ['group_message', 'group_message', 'group_poll'];
    assert.deepEqual(rows.map(row => row.type).sort(), expected, `History for ${uid}`);
    assert.equal(new Set(rows.map(row => row.messageId)).size, expected.length);
    assert.ok(rows.every(row => row.senderId === 'erin' && !row.body.includes('private')));
  }
}

test('real writers fan out sequential messages, photos, and polls at the ten-member cap', async () => {
  await verifyWriters(env, true);
});

async function verifyEventAndFriendWriters(environment, expectHistory) {
  const memberIds = ['owner', ...Array.from({ length: 9 }, (_, index) => `user${index}`)];
  const groupId = 'notifyCleanup';
  const pairId = 'owner_user0';
  const pair = { memberIds: ['owner', 'user0'], requesterId: 'owner', recipientId: 'user0',
    requesterUsername: 'owner', recipientUsername: 'user0', status: 'pending' };
  const { Timestamp } = firestore;
  const revision = Timestamp.fromMillis(1700000000000);
  const starts = Date.now() + 48 * 60 * 60 * 1000;
  const task = (id, assigneeId, completed = false) => ({ id, name: `Task ${id}`, assigneeId, completed });
  const initialTasks = [task(1, null), task(2, 'owner'), task(3, 'user1')];
  const eventFixture = {
    creatorId: 'user0', groupId, participantIds: [...memberIds.slice(1), 'formerAttendee'], title: 'Cleanup event',
    startAt: Timestamp.fromMillis(starts), endAt: Timestamp.fromMillis(starts + 3600000), updatedAt: revision,
  };
  await environment.withSecurityRulesDisabled(async context => {
    const db = context.firestore();
    await Promise.all([
      setDoc(doc(db, 'groups', groupId), { createdBy: 'owner', memberIds, deleting: false, updatedAt: revision }),
      setDoc(doc(db, 'events', 'cleanupEvent'), eventFixture),
      setDoc(doc(db, 'friendships', pairId), { ...pair, updatedAt: revision }),
      setDoc(doc(db, 'users/owner'), { username: 'owner' }),
      setDoc(doc(db, 'usernames/owner'), { uid: 'owner' }),
      setDoc(doc(db, 'usernames/user0'), { uid: 'user0' }),
      setDoc(doc(db, 'friendCounts/owner'), { count: 0 }),
      setDoc(doc(db, 'friendCounts/user0'), { count: 0 }),
    ]);
  });
  const account = uid => environment.authenticatedContext(uid).firestore();
  const owner = account('owner');
  const writers = loadWriters(owner);
  const eventId = await writers.createEvent({
    creatorId: 'owner', title: 'Camp', category: 'Other', description: '', groupId, participantIds: memberIds,
    startAt: new Date(starts).toISOString(), endAt: new Date(starts + 3600000).toISOString(),
    items: [], tasks: initialTasks, reminderMinutesBefore: null, photoURL: null, location: 'North',
  });
  const eventRef = doc(owner, 'events', eventId);
  if (expectHistory) {
    const before = (await getDoc(eventRef)).data();
    const duplicate = writeBatch(owner);
    duplicate.update(eventRef, { title: 'Forged edit', updatedAt: serverTimestamp() });
    const payload = {
      type: 'event_update', eventId, recipientId: 'user0', oldTitle: 'Camp', newTitle: 'Forged edit', changedFields: [],
      title: 'Event updated', body: 'An event you were invited to was updated.', createdAt: serverTimestamp(),
    };
    // An alternate ID cannot duplicate a valid recipient notification within the same edit.
    duplicate.set(doc(owner, 'notifications', `eventUpdate_${eventId}_${Math.floor(before.updatedAt.toMillis())}_user0`), payload);
    duplicate.set(doc(owner, 'notifications', `eventUpdate_${eventId}_duplicate_user0`), payload);
    await assertFails(duplicate.commit());
    assert.equal((await getDoc(eventRef)).data().title, 'Camp');
  }
  await writers.saveEventDetails(eventId, 'owner', {
    title: 'Hike', startAt: Timestamp.fromMillis(starts + 90000000), endAt: Timestamp.fromMillis(starts + 93600000), location: 'South',
  });
  await writers.saveEventDetails(eventId, 'owner', { description: 'Minor edit' });
  await writers.saveEventPlanningDraft(eventId, 'owner', {
    originalItems: [], items: [{ ...task(4, 'user0'), price: 10 }], originalTasks: initialTasks,
    tasks: [task(3, 'user1', true), task(2, 'owner'), task(1, 'user0')],
  });
  const recipient = account('user0');
  await loadWriters(recipient).respondToFriendRequest({ id: pairId, ...pair }, 'user0', 'accepted');
  assert.equal((await getDoc(doc(owner, 'friendships', pairId))).data().status, 'accepted');
  assert.equal((await getDoc(eventRef)).data().title, 'Hike');
  assert.equal((await getDoc(eventRef)).data().items[0].assigneeId, 'user0');

  // The direct event is removed first. Group cleanup must also cancel events
  // created by someone other than the group owner.
  await writers.deleteEventWithHistory(eventId, 'owner');
  await writers.deleteGroup(groupId, 'owner');
  await environment.withSecurityRulesDisabled(async context => {
    const db = context.firestore();
    for (const ref of [doc(db, 'events', eventId), doc(db, 'events/cleanupEvent'), doc(db, 'groups', groupId)]) {
      assert.equal((await getDoc(ref)).exists(), false);
    }
  });

  const historyFor = async uid => {
    const db = account(uid);
    return (await getDocs(query(collection(db, 'notifications'), where('recipientId', '==', uid)))).docs
      .filter(snapshot => ['event_update', 'event_assignment', 'event_cancellation', 'friend_accepted'].includes(snapshot.data().type));
  };
  for (const uid of memberIds) {
    const rows = await historyFor(uid);
    const expected = !expectHistory ? [] : uid === 'owner' ? ['friend_accepted'] : [
      'event_update', 'event_cancellation', 'event_cancellation',
      ...(['user0', 'user1'].includes(uid) ? ['event_assignment'] : []),
    ];
    assert.deepEqual(rows.map(row => row.data().type).sort(), expected.sort(), `History for ${uid}`);
    const update = rows.find(row => row.data().type === 'event_update');
    if (update) {
      assert.equal(update.data().senderId, 'owner');
      assert.equal(update.data().oldTitle, 'Camp');
      assert.equal(update.data().newTitle, 'Hike');
      assert.deepEqual(update.data().changedFields, ['date', 'time', 'location']);
    }
  }
  assert.deepEqual((await historyFor('formerAttendee')).map(row => row.data().type), expectHistory ? ['event_cancellation'] : []);
  if (expectHistory) {
    const cancellationId = `eventCancellation_${eventId}_user0`;
    const cancellation = doc(recipient, 'notifications', cancellationId);
    const data = (await getDoc(cancellation)).data();
    await assertFails(getDoc(doc(account('user1'), 'notifications', cancellationId)));
    await assertSucceeds(deleteDoc(cancellation));
    await assertFails(setDoc(doc(owner, 'notifications', cancellationId), { ...data, createdAt: serverTimestamp() }));

    const acceptanceId = `friendAccepted_${pairId}_${revision.toMillis()}_owner`;
    const accepted = doc(owner, 'notifications', acceptanceId);
    const original = (await getDoc(accepted)).data();
    await assertSucceeds(deleteDoc(accepted));
    await assertFails(setDoc(doc(recipient, 'notifications', acceptanceId), { ...original, createdAt: serverTimestamp() }));
  }
}

test('event and friendship writers handle combined edits, max fan-out, assignment isolation, and group cleanup', async () => {
  await verifyEventAndFriendWriters(env, true);
});

test('a participant event edit records its real sender and rejects impersonation', async () => {
  const eventId = 'participantEventUpdate';
  const startAt = firestore.Timestamp.fromMillis(Date.now() + 3600000);
  const endAt = firestore.Timestamp.fromMillis(startAt.toMillis() + 3600000);
  await seed([[`events/${eventId}`, {
    creatorId: 'owner', title: 'Camp', participantIds: ['owner', 'planner'], startAt, endAt,
  }]]);
  const planner = env.authenticatedContext('planner').firestore();
  const owner = env.authenticatedContext('owner').firestore();
  const historyId = `eventUpdate_${eventId}_legacy_owner`;
  const batch = writeBatch(planner);
  batch.update(doc(planner, 'events', eventId), { title: 'Hike', updatedAt: serverTimestamp() });
  batch.set(doc(planner, 'notifications', historyId), {
    type: 'event_update', eventId, recipientId: 'owner', senderId: 'someone-else',
    oldTitle: 'Camp', newTitle: 'Hike', changedFields: [],
    title: 'Event updated', body: 'An event you were invited to was updated.', createdAt: serverTimestamp(),
  });
  await assertFails(batch.commit());
  await loadWriters(planner).saveEventDetails(eventId, 'planner', { title: 'Hike' });
  const row = await assertSucceeds(getDoc(doc(owner, 'notifications', historyId)));
  assert.equal(row.data().senderId, 'planner');
  assert.equal(row.data().newTitle, 'Hike');
});

test('participant planning appends, price edits, and self-assignment create no history', async () => {
  const eventId = 'participantPlanningHistory';
  const item = { id: 1, name: 'Snacks', price: 5, completed: false, assigneeId: null, legacy: true };
  const task = { id: 2, name: 'Carry water', completed: false, assigneeId: 'planner' };
  await seed([[`events/${eventId}`, {
    creatorId: 'owner', title: 'Planning', participantIds: ['owner', 'planner'], items: [item], tasks: [],
    endAt: firestore.Timestamp.fromMillis(Date.now() + 3600000),
  }]]);
  const planner = env.authenticatedContext('planner').firestore();
  const updated = { ...item, price: 7.5, completed: true };
  const added = { id: 3, name: 'Drinks', price: 3, completed: false, assigneeId: null };
  await loadWriters(planner).saveEventPlanningDraft(eventId, 'planner', {
    originalItems: [item], items: [updated, added], originalTasks: [], tasks: [task],
  });
  const snapshot = await getDoc(doc(planner, 'events', eventId));
  assert.deepEqual(snapshot.data().items, [updated, added]);
  assert.deepEqual(snapshot.data().tasks, [task]);
  // A creator making further price-only and unassigned additions also stays silent.
  const owner = env.authenticatedContext('owner').firestore();
  await loadWriters(owner).saveEventPlanningDraft(eventId, 'owner', {
    originalItems: [updated, added], items: [updated, { ...added, price: 4 }], originalTasks: [task],
    tasks: [task, { id: 4, name: 'Set up chairs', completed: false, assigneeId: null }],
  });
  for (const uid of ['owner', 'planner']) {
    const db = env.authenticatedContext(uid).firestore();
    const history = await getDocs(query(collection(db, 'notifications'), where('recipientId', '==', uid)));
    assert.ok(history.docs.every(record => record.data().eventId !== eventId));
  }
});

test('event creation can notify all nine other attendees of initial assignments', async () => {
  const memberIds = ['planner', ...Array.from({ length: 9 }, (_, index) => `guest${index}`)];
  const groupId = 'assignmentFanout';
  const tasks = memberIds.slice(1).map((assigneeId, id) => ({ id, name: `Task ${id}`, assigneeId, completed: false }));
  await seed([[`groups/${groupId}`, { createdBy: 'planner', memberIds }]]);
  const planner = env.authenticatedContext('planner').firestore();
  const starts = Date.now() + 48 * 60 * 60 * 1000;
  const eventId = await loadWriters(planner).createEvent({
    creatorId: 'planner', title: 'Planning', category: 'Other', description: '', groupId, participantIds: memberIds,
    startAt: new Date(starts).toISOString(), endAt: new Date(starts + 3600000).toISOString(),
    items: [], tasks, reminderMinutesBefore: null, photoURL: null, location: 'North',
  });
  for (const recipientId of memberIds.slice(1)) {
    const recipient = env.authenticatedContext(recipientId).firestore();
    const notification = await getDoc(doc(recipient, 'notifications', `eventAssignment_${eventId}_new_${recipientId}`));
    assert.equal(notification.data()?.recipientId, recipientId);
  }
});

test('real writers still save messages and both poll documents with the older event-only rules', async () => {
  const legacy = await initializeTestEnvironment({
    projectId: 'demo-meetagain-notification-legacy',
    firestore: { rules: execFileSync('git', ['show', '766ad79:firestore.rules'], { encoding: 'utf8' }) },
  });
  try {
    await legacy.clearFirestore();
    await verifyWriters(legacy, false);
  } finally {
    await legacy.cleanup();
  }
});

test('current main-test rules keep event edits, assignments, deletes and friend acceptance working without new history', async () => {
  const legacy = await initializeTestEnvironment({
    projectId: 'demo-meetagain-notification-previous',
    firestore: { rules: execFileSync('git', ['show', 'e79e4aa:firestore.rules'], { encoding: 'utf8' }) },
  });
  try {
    await legacy.clearFirestore();
    await verifyEventAndFriendWriters(legacy, false);
  } finally {
    await legacy.cleanup();
  }
});
