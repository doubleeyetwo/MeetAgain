import { Platform } from 'react-native';
import * as Notifications from 'expo-notifications';
import { doc, getDoc } from 'firebase/firestore';
import { db } from '@/config/firebase';
import { collections } from '@/data/firestorePaths';
import {
  resolveRemindersEnabled,
  type NotificationSettingsDoc,
} from './notificationSettings';
import {
  diffReminders,
  isReminderIdentifier,
  planEventReminders,
  type PlannedReminder,
  type ReminderEventInput,
  type ScheduledReminderSummary,
} from './eventReminders';

/**
 * The device side of event reminders. The scheduling decisions live in
 * `eventReminders.ts` as pure functions; this module only talks to
 * expo-notifications and Firestore.
 */

/**
 * Reads back the reminders this app scheduled. The trigger time is carried in
 * the payload so it can be compared without parsing platform trigger shapes.
 */
export async function readScheduledReminders(): Promise<ScheduledReminderSummary[]> {
  const scheduled = await Notifications.getAllScheduledNotificationsAsync();
  return scheduled
    .filter((request) => isReminderIdentifier(request.identifier))
    .map((request) => {
      const data = request.content.data as { triggerAtMs?: unknown } | null | undefined;
      const triggerAtMs = typeof data?.triggerAtMs === 'number' ? data.triggerAtMs : null;
      return { identifier: request.identifier, triggerAtMs };
    });
}

async function applyReminderPlan(plan: {
  toSchedule: PlannedReminder[];
  toCancel: string[];
}): Promise<void> {
  for (const identifier of plan.toCancel) {
    try {
      await Notifications.cancelScheduledNotificationAsync(identifier);
    } catch {
      // A reminder the OS already fired or dropped is not an error.
    }
  }

  for (const reminder of plan.toSchedule) {
    try {
      await Notifications.scheduleNotificationAsync({
        identifier: reminder.identifier,
        content: {
          title: reminder.title,
          body: reminder.body,
          sound: 'default',
          // Same payload shape the pushes use, so App.tsx routes a tapped
          // reminder to the event with no extra handling.
          data: {
            type: 'event',
            eventId: reminder.eventId,
            triggerAtMs: reminder.triggerAtMs,
          },
        },
        trigger: {
          type: Notifications.SchedulableTriggerInputTypes.DATE,
          date: new Date(reminder.triggerAtMs),
        },
      });
    } catch {
      // Scheduling is best effort; the next sync retries.
    }
  }
}

/**
 * Reconciles this device's scheduled reminders with the user's current events.
 * Safe to call on every events snapshot: it only touches what changed, so an
 * event whose time moved is rescheduled and a declined event is cancelled.
 */
export async function syncEventReminders(
  uid: string,
  events: ReminderEventInput[],
): Promise<void> {
  if (!uid || Platform.OS === 'web') return;

  let settings: NotificationSettingsDoc | null = null;
  try {
    const snap = await getDoc(doc(db, collections.notificationSettings, uid));
    settings = snap.exists() ? (snap.data() as NotificationSettingsDoc) : null;
  } catch {
    // Without the settings document the preference cannot be confirmed, so
    // leave whatever is already scheduled alone rather than guessing.
    return;
  }

  const planned = planEventReminders({
    events,
    remindersEnabled: resolveRemindersEnabled(settings),
    nowMs: Date.now(),
  });
  const existing = await readScheduledReminders();
  await applyReminderPlan(diffReminders(planned, existing));
}

/**
 * Cancels every reminder this app scheduled. Used on sign-out so the next
 * account on this device does not inherit them.
 */
export async function cancelAllEventReminders(): Promise<void> {
  if (Platform.OS === 'web') return;
  const existing = await readScheduledReminders();
  for (const entry of existing) {
    try {
      await Notifications.cancelScheduledNotificationAsync(entry.identifier);
    } catch {
      // Ignore reminders the OS has already dropped.
    }
  }
}
