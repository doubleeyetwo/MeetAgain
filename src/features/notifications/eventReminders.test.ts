// @ts-nocheck — Executed directly by Node's --experimental-strip-types test runner without @types/node.
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildReminderIdentifier,
  diffReminders,
  formatEventReminderNotification,
  formatLocationLabel,
  humanizeReminderOffset,
  isAttendingEvent,
  isReminderIdentifier,
  planEventReminders,
  resolveReminderOffsetMinutes,
} from './eventReminders.ts';
import { resolveRemindersEnabled } from './notificationSettings.ts';

const MINUTE = 60_000;
const START = Date.UTC(2026, 11, 17, 23, 0, 0);
const NOW = START - 10 * 60 * MINUTE;

function attendingEvent(overrides = {}) {
  return {
    eventId: 'event1',
    title: 'Hiking',
    startAtMs: START,
    location: '32225 Blue St. Long Beach',
    reminderMinutesBefore: 60,
    rsvpStatus: 'yes',
    ...overrides,
  };
}

test('plans one reminder at the configured offset before the event starts', () => {
  const planned = planEventReminders({
    events: [attendingEvent()],
    remindersEnabled: true,
    nowMs: NOW,
  });

  assert.equal(planned.length, 1);
  assert.equal(planned[0].identifier, 'eventReminder_event1');
  assert.equal(planned[0].eventId, 'event1');
  assert.equal(planned[0].triggerAtMs, START - 60 * MINUTE);
  assert.equal(planned[0].title, 'Hiking');
  assert.equal(planned[0].body, 'Starts in 1 hour at 32225 Blue St. Long Beach');
});

test('each reminder offset lands at its own trigger time', () => {
  for (const [offset, expected] of [
    [10, START - 10 * MINUTE],
    [30, START - 30 * MINUTE],
    [60, START - 60 * MINUTE],
    [120, START - 120 * MINUTE],
    [1440, START - 1440 * MINUTE],
  ]) {
    const planned = planEventReminders({
      events: [attendingEvent({ reminderMinutesBefore: offset })],
      remindersEnabled: true,
      nowMs: START - 2 * 1440 * MINUTE,
    });
    assert.equal(planned.length, 1);
    assert.equal(planned[0].triggerAtMs, expected);
  }
});

test('preferences turned off plan no reminders at all', () => {
  const events = [attendingEvent()];

  // The stored preference goes through the same resolver the scheduler uses.
  const planFor = (settings) =>
    planEventReminders({
      events,
      remindersEnabled: resolveRemindersEnabled(settings),
      nowMs: NOW,
    });

  assert.deepEqual(planFor({ enabled: false }), []);
  assert.deepEqual(planFor({ enabled: true, reminders: false }), []);
  assert.equal(planFor({ enabled: true, reminders: true }).length, 1);
  // A user who has never opened the settings screen still gets reminders.
  assert.equal(planFor(null).length, 1);
});

test('declined, reminder-less, and already-due events are left unplanned', () => {
  const cases = [
    attendingEvent({ rsvpStatus: 'no' }),
    attendingEvent({ reminderMinutesBefore: null }),
    attendingEvent({ reminderMinutesBefore: 0 }),
    attendingEvent({ reminderMinutesBefore: 'soon' }),
    attendingEvent({ startAtMs: NOW + 30 * MINUTE }),
    attendingEvent({ eventId: '' }),
  ];

  for (const event of cases) {
    assert.deepEqual(planEventReminders({ events: [event], remindersEnabled: true, nowMs: NOW }), []);
  }
});

test('an invitee who never RSVPs is not reminded', () => {
  for (const rsvpStatus of [undefined, null, 'pending']) {
    assert.deepEqual(
      planEventReminders({
        events: [attendingEvent({ rsvpStatus })],
        remindersEnabled: true,
        nowMs: NOW,
      }),
      [],
      `rsvpStatus ${String(rsvpStatus)} must not plan a reminder`,
    );
  }
});

test('a moved start time cancels the old reminder and schedules the new one', () => {
  const before = planEventReminders({ events: [attendingEvent()], remindersEnabled: true, nowMs: NOW });
  const after = planEventReminders({
    events: [attendingEvent({ startAtMs: START + 120 * MINUTE })],
    remindersEnabled: true,
    nowMs: NOW,
  });

  const scheduled = before.map((entry) => ({
    identifier: entry.identifier,
    triggerAtMs: entry.triggerAtMs,
  }));

  const diff = diffReminders(after, scheduled);
  assert.deepEqual(diff.toCancel, ['eventReminder_event1']);
  assert.equal(diff.toSchedule.length, 1);
  assert.equal(diff.toSchedule[0].triggerAtMs, START + 60 * MINUTE);
});

test('un-RSVPing cancels the reminder and schedules nothing', () => {
  // Declining writes 'no'; pressing an existing 'yes' again writes 'pending'.
  // Both take back the acceptance, so both have to cancel.
  for (const rsvpStatus of ['no', 'pending']) {
    const scheduled = [{ identifier: 'eventReminder_event1', triggerAtMs: START - 60 * MINUTE }];
    const planned = planEventReminders({
      events: [attendingEvent({ rsvpStatus })],
      remindersEnabled: true,
      nowMs: NOW,
    });

    const diff = diffReminders(planned, scheduled);
    assert.deepEqual(diff.toCancel, ['eventReminder_event1'], `${rsvpStatus} must cancel`);
    assert.deepEqual(diff.toSchedule, []);
  }
});

test('re-RSVPing after un-RSVPing schedules the reminder again', () => {
  const planned = planEventReminders({
    events: [attendingEvent({ rsvpStatus: 'yes' })],
    remindersEnabled: true,
    nowMs: NOW,
  });

  const diff = diffReminders(planned, []);
  assert.deepEqual(diff.toCancel, []);
  assert.equal(diff.toSchedule.length, 1);
  assert.equal(diff.toSchedule[0].triggerAtMs, START - 60 * MINUTE);
});

test('only the accepted invitee of a shared event is reminded', () => {
  // One snapshot, one device at a time: the same event reminds the user who
  // said yes and nobody else.
  const forStatus = (rsvpStatus) =>
    planEventReminders({
      events: [attendingEvent({ rsvpStatus })],
      remindersEnabled: true,
      nowMs: NOW,
    }).length;

  assert.equal(forStatus('yes'), 1);
  assert.equal(forStatus('pending'), 0);
  assert.equal(forStatus('no'), 0);
  assert.equal(forStatus(undefined), 0);
});

test('an unchanged reminder is neither cancelled nor rescheduled', () => {
  const planned = planEventReminders({ events: [attendingEvent()], remindersEnabled: true, nowMs: NOW });
  const scheduled = planned.map((entry) => ({
    identifier: entry.identifier,
    triggerAtMs: entry.triggerAtMs,
  }));

  const diff = diffReminders(planned, scheduled);
  assert.deepEqual(diff.toCancel, []);
  assert.deepEqual(diff.toSchedule, []);
});

test('reminder bodies name when and where, falling back when there is no location', () => {
  assert.equal(
    formatEventReminderNotification({
      eventTitle: 'Study Session',
      offsetMinutes: 120,
      location: { name: 'Library', address: '1250 Bellflower Blvd' },
    }).body,
    'Starts in 2 hours at Library',
  );

  const untitled = formatEventReminderNotification({ offsetMinutes: 30, location: '  ' });
  assert.equal(untitled.title, 'Upcoming Event');
  assert.equal(untitled.body, 'Starts in 30 minutes');
});

test('offsets read the way the reminder dropdown words them', () => {
  assert.equal(humanizeReminderOffset(1), '1 minute');
  assert.equal(humanizeReminderOffset(10), '10 minutes');
  assert.equal(humanizeReminderOffset(30), '30 minutes');
  assert.equal(humanizeReminderOffset(60), '1 hour');
  assert.equal(humanizeReminderOffset(120), '2 hours');
  assert.equal(humanizeReminderOffset(1440), '1 day');
  assert.equal(humanizeReminderOffset(2880), '2 days');
  assert.equal(humanizeReminderOffset(90), '90 minutes');
});

test('reminder helpers validate identifiers, offsets, attendance, and locations', () => {
  assert.equal(buildReminderIdentifier('abc'), 'eventReminder_abc');
  assert.equal(isReminderIdentifier('eventReminder_abc'), true);
  assert.equal(isReminderIdentifier('eventChange_abc'), false);
  assert.equal(isReminderIdentifier(null), false);

  assert.equal(resolveReminderOffsetMinutes(60), 60);
  assert.equal(resolveReminderOffsetMinutes(60.7), 60);
  assert.equal(resolveReminderOffsetMinutes(-5), null);
  assert.equal(resolveReminderOffsetMinutes(Number.NaN), null);
  assert.equal(resolveReminderOffsetMinutes(undefined), null);

  assert.equal(isAttendingEvent('yes'), true);
  assert.equal(isAttendingEvent('pending'), false);
  assert.equal(isAttendingEvent('no'), false);
  assert.equal(isAttendingEvent(undefined), false);
  assert.equal(isAttendingEvent(null), false);

  assert.equal(formatLocationLabel('  Long Beach  '), 'Long Beach');
  assert.equal(formatLocationLabel({ address: '1250 Bellflower Blvd' }), '1250 Bellflower Blvd');
  assert.equal(formatLocationLabel({}), null);
  assert.equal(formatLocationLabel(42), null);
});

test('the 10 minute option reads and schedules like the longer ones', () => {
  const planned = planEventReminders({
    events: [attendingEvent({ reminderMinutesBefore: 10 })],
    remindersEnabled: true,
    nowMs: START - 60 * MINUTE,
  });

  assert.equal(planned.length, 1);
  assert.equal(planned[0].triggerAtMs, START - 10 * MINUTE);
  assert.equal(planned[0].body, 'Starts in 10 minutes at 32225 Blue St. Long Beach');
});
