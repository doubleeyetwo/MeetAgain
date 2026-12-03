import { useEffect, useRef, useState } from 'react';
import { StyleSheet, Switch, Text, View } from 'react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { LinearGradient } from 'expo-linear-gradient';
import { ScreenHeader } from '@/components/ScreenHeader';
import { useAuth } from '@/features/auth/AuthContext';
import {
  getNotificationsEnabled,
  setNotificationsEnabled,
} from '@/features/notifications/pushRegistration';
import type { ProfileStackParamList } from '@/navigation/types';
import { colors, gradients, spacing, text } from '@/theme';

export function NotificationSettingsScreen({
  navigation,
}: NativeStackScreenProps<ProfileStackParamList, 'NotificationSettings'>) {
  const uid = useAuth().user?.uid;
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const writePending = useRef(false);

  useEffect(() => {
    if (!uid) return;
    let active = true;
    setEnabled(null);
    setError('');
    void getNotificationsEnabled(uid).then(
      (value) => {
        if (active) setEnabled(value);
      },
      () => {
        if (active) setError('Could not load notification settings. Reopen Notification Settings to retry.');
      },
    );
    return () => {
      active = false;
    };
  }, [uid]);

  async function updateNotifications(nextEnabled: boolean) {
    if (!uid || enabled === null || writePending.current) return;
    writePending.current = true;
    setSaving(true);
    setError('');
    try {
      await setNotificationsEnabled(uid, nextEnabled);
      setEnabled(nextEnabled);
    } catch {
      setError('Could not update notification settings. Try again.');
    } finally {
      writePending.current = false;
      setSaving(false);
    }
  }

  return (
    <LinearGradient colors={gradients.background} style={styles.screen}>
      <ScreenHeader title="Notification Settings" onBack={() => navigation.goBack()} />
      <View style={styles.content}>
        <View style={styles.row}>
          <Text style={styles.label}>All Notifications</Text>
          <Switch
            accessibilityLabel="All Notifications"
            value={enabled === true}
            disabled={!uid || enabled === null || saving}
            onValueChange={updateNotifications}
            trackColor={{ true: colors.primaryAccent }}
          />
        </View>
        {error ? (
          <Text accessibilityRole="alert" style={styles.error}>
            {error}
          </Text>
        ) : null}
      </View>
    </LinearGradient>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: { paddingHorizontal: spacing.md, gap: spacing.sm },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    borderRadius: 14,
    backgroundColor: colors.cardDarker,
    paddingHorizontal: spacing.md,
    minHeight: 48,
  },
  label: { ...text.body, fontSize: 16, color: colors.white, flex: 1 },
  error: { ...text.body, color: '#ff9aa8', paddingHorizontal: spacing.md },
});
