import { useEffect, useState } from 'react';
import { ActivityIndicator, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { SafeAreaView } from 'react-native-safe-area-context';
import { db } from '@/config/firebase';
import { useAuth } from '@/features/auth/AuthContext';
import { colors, spacing, text } from '@/theme';
import { NotificationRow, notificationText } from '../components/NotificationRow';
import { deleteNotificationFromHistory, subscribeToNotificationHistory } from '../notificationHistory';
import type { Notification } from '../notificationHistory';

type Props = {
  openRow: string | null;
  onOpenRowChange: (id: string | null) => void;
};

type History =
  | { status: 'loading' | 'error' }
  | { status: 'ready'; notifications: Notification[] };

export function NotificationsScreen(props: Props) {
  const { user, loading } = useAuth();
  const uid = loading ? undefined : user?.uid;

  // Remount the history on account changes so the previous account's rows are
  // gone on the first render, before any listener cleanup or new snapshot.
  return <NotificationHistoryView key={uid ?? ''} uid={uid} authLoading={loading} {...props} />;
}

function NotificationHistoryView({ uid, authLoading, openRow, onOpenRowChange }: Props & {
  uid?: string;
  authLoading: boolean;
}) {
  const [history, setHistory] = useState<History>({ status: 'loading' });
  const [dismissError, setDismissError] = useState(false);

  useEffect(() => {
    if (!uid) return;
    const unsubscribe = subscribeToNotificationHistory(
      db,
      uid,
      notifications => setHistory({ status: 'ready', notifications }),
      () => setHistory({ status: 'error' }),
    );
    return () => {
      unsubscribe();
      onOpenRowChange(null);
    };
  }, [uid, onOpenRowChange]);

  async function dismiss(id: string): Promise<boolean> {
    onOpenRowChange(null);
    setDismissError(false);
    try {
      // The snapshot removes the pending deletion and restores it if Firestore rejects it.
      await deleteNotificationFromHistory(db, id);
      return true;
    } catch {
      setDismissError(true);
      return false;
    }
  }

  const notifications = history.status === 'ready' ? history.notifications : [];

  return (
    <LinearGradient colors={['#15111E', colors.bgEnd]} style={styles.screen}>
      <SafeAreaView edges={['top', 'left', 'right']} style={styles.gestures}>
        <Text accessibilityRole="header" style={styles.title}>Notifications</Text>
        {dismissError && (
          <Text accessibilityRole="alert" style={styles.dismissError}>Couldn’t dismiss the notification. Try again.</Text>
        )}
        {authLoading || (uid && history.status === 'loading') ? (
          <View style={styles.empty}>
            <ActivityIndicator accessibilityLabel="Loading notifications" color={notificationText} />
          </View>
        ) : uid && history.status === 'error' ? (
          <View style={styles.empty}>
            <Text accessibilityRole="alert" style={styles.emptyTitle}>Couldn’t load notifications</Text>
            <Text style={styles.emptySubtitle}>Leave the Home tab and return to try again.</Text>
          </View>
        ) : notifications.length ? (
          <ScrollView contentContainerStyle={styles.list}>
            {notifications.map(notification => (
              <NotificationRow
                key={notification.id}
                notification={notification}
                open={openRow === notification.id}
                onOpenChange={open => onOpenRowChange(open ? notification.id : null)}
                onDismiss={() => dismiss(notification.id)}
              />
            ))}
          </ScrollView>
        ) : (
          <View style={styles.empty}>
            <Ionicons name="notifications-outline" size={72} color="#A28ABF" />
            <Text style={styles.emptyTitle}>No notifications</Text>
            <Text style={styles.emptySubtitle}>You're all caught up!</Text>
          </View>
        )}
      </SafeAreaView>
    </LinearGradient>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  // On touch browsers, allow native vertical scrolling and handle horizontal swipes here.
  gestures: Platform.select({ web: { flex: 1, touchAction: 'pan-y' }, default: { flex: 1 } }),
  title: {
    ...text.title,
    color: notificationText,
    textAlign: 'center',
    marginTop: spacing.lg,
    marginBottom: spacing.sm,
  },
  list: { paddingHorizontal: spacing.lg },
  dismissError: { ...text.body, color: notificationText, textAlign: 'center', marginHorizontal: spacing.lg, marginBottom: spacing.sm },
  empty: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: spacing.lg },
  emptyTitle: { ...text.header, color: notificationText, marginTop: spacing.md },
  emptySubtitle: { ...text.body, color: '#A49BAA', marginTop: spacing.xs },
});
