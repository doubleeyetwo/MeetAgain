import { Platform } from 'react-native';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import Constants, { ExecutionEnvironment } from 'expo-constants';
import { doc, getDoc, runTransaction, serverTimestamp } from 'firebase/firestore';
import { auth, db } from '@/config/firebase';
import { collections } from '@/data/firestorePaths';
import {
  shouldSuppressForegroundNotification,
} from './eventChangeNotification';
import {
  buildNotificationTogglePayload,
  buildRemindersTogglePayload,
  isValidExpoPushToken,
  resolveNotificationsEnabled,
  resolveRemindersEnabled,
} from './notificationSettings';

let handlerConfigured = false;

/**
 * Configures foreground notification presentation on native platforms.
 */
export function configureNotificationHandler(
  getCurrentRoute?: () => { name?: string; params?: unknown } | undefined,
): void {
  if (handlerConfigured || Platform.OS === 'web') return;
  handlerConfigured = true;
  try {
    Notifications.setNotificationHandler({
      handleNotification: async (notification) => {
        const suppress = shouldSuppressForegroundNotification(
          notification.request.content.data,
          getCurrentRoute?.(),
        );
        return {
          shouldShowBanner: !suppress,
          shouldShowList: !suppress,
          shouldPlaySound: !suppress,
          shouldSetBadge: false,
        };
      },
    });
  } catch {
    // Ignore when notification handler setup is unsupported in the current runtime.
  }
}

/**
 * Reads whether notifications are enabled for the given user (defaults to true).
 */
export async function getNotificationsEnabled(uid: string): Promise<boolean> {
  const snap = await getDoc(doc(db, collections.notificationSettings, uid));
  return resolveNotificationsEnabled(snap.exists() ? snap.data() : null);
}

/**
 * Saves the user's all-or-nothing notification toggle while preserving any valid push token.
 */
export async function setNotificationsEnabled(uid: string, enabled: boolean): Promise<void> {
  const ref = doc(db, collections.notificationSettings, uid);
  await runTransaction(db, async (transaction) => {
    const existing = await transaction.get(ref);
    const payload = buildNotificationTogglePayload(
      enabled,
      existing.data()?.expoPushToken,
      existing.data()?.reminders,
    );
    transaction.set(ref, { ...payload, updatedAt: serverTimestamp() });
  });
}

/**
 * Reads whether event reminders are enabled for the given user (defaults to true).
 */
export async function getRemindersEnabled(uid: string): Promise<boolean> {
  const snap = await getDoc(doc(db, collections.notificationSettings, uid));
  return resolveRemindersEnabled(snap.exists() ? snap.data() : null);
}

/**
 * Saves the user's event reminder preference without disturbing the master
 * toggle or a stored push token.
 */
export async function setRemindersEnabled(uid: string, reminders: boolean): Promise<void> {
  const ref = doc(db, collections.notificationSettings, uid);
  await runTransaction(db, async (transaction) => {
    const existing = await transaction.get(ref);
    const payload = buildRemindersTogglePayload(reminders, existing.data());
    transaction.set(ref, { ...payload, updatedAt: serverTimestamp() });
  });
}

/**
 * Requests permission on physical native dev/prod builds and stores the Expo push token.
 */
export async function registerPushTokenForUser(uid: string): Promise<string | null> {
  if (!uid || Platform.OS === 'web' || !Device.isDevice) {
    return null;
  }
  if (Constants.executionEnvironment === ExecutionEnvironment.StoreClient) {
    return null;
  }

  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync('default', {
      name: 'default',
      importance: Notifications.AndroidImportance.DEFAULT,
    });
  }

  const { status: existingStatus } = await Notifications.getPermissionsAsync();
  let finalStatus = existingStatus;
  if (existingStatus !== 'granted') {
    const { status } = await Notifications.requestPermissionsAsync();
    finalStatus = status;
  }
  if (finalStatus !== 'granted') {
    return null;
  }

  const projectId =
    Constants.expoConfig?.extra?.eas?.projectId ?? Constants.easConfig?.projectId;
  if (!projectId) {
    return null;
  }

  const { data: token } = await Notifications.getExpoPushTokenAsync({ projectId });
  if (!isValidExpoPushToken(token)) {
    return null;
  }

  const ref = doc(db, collections.notificationSettings, uid);
  return runTransaction(db, async (transaction) => {
    if (auth.currentUser?.uid !== uid) return null;
    const existing = await transaction.get(ref);
    if (auth.currentUser?.uid !== uid) return null;

    // Firestore retries if the user changes their preference during registration.
    transaction.set(ref, {
      enabled: resolveNotificationsEnabled(existing.data()),
      expoPushToken: token,
      updatedAt: serverTimestamp(),
    });
    return token;
  });
}
