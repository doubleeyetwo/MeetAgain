import { useState } from 'react';
import { Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { SafeAreaView } from 'react-native-safe-area-context';
import { colors, spacing, text } from '@/theme';
import { NotificationRow, notificationText } from '../components/NotificationRow';
import { mockNotifications } from '../mockNotifications';

type Props = {
  openRow: string | null;
  onOpenRowChange: (id: string | null) => void;
};

export function NotificationsScreen({ openRow, onOpenRowChange }: Props) {
  // The pager remounts this screen on each visit to restore the temporary examples.
  const [notifications, setNotifications] = useState(mockNotifications);

  function dismiss(id: string) {
    onOpenRowChange(null);
    setNotifications(previous => previous.filter(notification => notification.id !== id));
  }

  return (
    <LinearGradient colors={['#15111E', colors.bgEnd]} style={styles.screen}>
      <SafeAreaView edges={['top', 'left', 'right']} style={styles.gestures}>
        <Text accessibilityRole="header" style={styles.title}>Notifications</Text>
        {notifications.length ? (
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
  empty: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: spacing.lg },
  emptyTitle: { ...text.header, color: notificationText, marginTop: spacing.md },
  emptySubtitle: { ...text.body, color: '#A49BAA', marginTop: spacing.xs },
});
