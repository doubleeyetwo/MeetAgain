export const DEFAULT_NOTIFICATIONS_ENABLED = true;
export const DEFAULT_REMINDERS_ENABLED = true;

export type NotificationSettingsDoc = {
  enabled?: unknown;
  reminders?: unknown;
  expoPushToken?: unknown;
  updatedAt?: unknown;
};

/**
 * Resolves whether notifications are enabled for a user.
 * New users (no settings document or unset `enabled`) default to enabled.
 */
export function resolveNotificationsEnabled(
  data: NotificationSettingsDoc | null | undefined,
): boolean {
  if (typeof data?.enabled === 'boolean') {
    return data.enabled;
  }
  return DEFAULT_NOTIFICATIONS_ENABLED;
}

/**
 * Returns true if notifications should be sent based on the user's settings.
 */
export function shouldSendNotification(
  settings: NotificationSettingsDoc | null | undefined,
): boolean {
  return resolveNotificationsEnabled(settings);
}

/**
 * Validates that a value is a well-formed Expo push token string.
 */
export function isValidExpoPushToken(token: unknown): token is string {
  return (
    typeof token === 'string' &&
    token.length <= 255 &&
    /^ExponentPushToken\[[A-Za-z0-9_-]+\]$/.test(token)
  );
}

/**
 * Builds the Firestore payload for toggling notification preferences,
 * preserving an existing valid push token when present.
 */
export function buildNotificationTogglePayload(
  enabled: boolean,
  existingToken?: unknown,
  existingReminders?: unknown,
): { enabled: boolean; expoPushToken?: string | null; reminders?: boolean } {
  const payload: { enabled: boolean; expoPushToken?: string | null; reminders?: boolean } = {
    enabled,
  };
  if (isValidExpoPushToken(existingToken)) {
    payload.expoPushToken = existingToken;
  }
  if (typeof existingReminders === 'boolean') {
    payload.reminders = existingReminders;
  }
  return payload;
}

/**
 * Resolves whether event reminders are enabled for a user.
 * Reminders sit under the master toggle, so turning all notifications off
 * also turns reminders off. Unset reminders default to enabled.
 */
export function resolveRemindersEnabled(
  data: NotificationSettingsDoc | null | undefined,
): boolean {
  if (!resolveNotificationsEnabled(data)) {
    return false;
  }
  if (typeof data?.reminders === 'boolean') {
    return data.reminders;
  }
  return DEFAULT_REMINDERS_ENABLED;
}

/**
 * Builds the Firestore payload for toggling the reminders preference,
 * preserving the master toggle and any valid push token.
 */
export function buildRemindersTogglePayload(
  reminders: boolean,
  existing?: NotificationSettingsDoc | null,
): { enabled: boolean; reminders: boolean; expoPushToken?: string } {
  const payload: { enabled: boolean; reminders: boolean; expoPushToken?: string } = {
    enabled: resolveNotificationsEnabled(existing),
    reminders,
  };
  if (isValidExpoPushToken(existing?.expoPushToken)) {
    payload.expoPushToken = existing.expoPushToken;
  }
  return payload;
}
