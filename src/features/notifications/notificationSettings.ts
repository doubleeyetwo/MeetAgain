export const DEFAULT_NOTIFICATIONS_ENABLED = true;

export type NotificationSettingsDoc = {
  enabled?: unknown;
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
): { enabled: boolean; expoPushToken?: string | null } {
  if (isValidExpoPushToken(existingToken)) {
    return { enabled, expoPushToken: existingToken };
  }
  return { enabled };
}
