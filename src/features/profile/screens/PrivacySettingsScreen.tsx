import { useEffect, useRef, useState } from 'react';
import { StyleSheet, Switch, Text, View } from 'react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { LinearGradient } from 'expo-linear-gradient';
import { ScreenHeader } from '@/components/ScreenHeader';
import { useAuth } from '@/features/auth/AuthContext';
import type { CalendarPrivacy } from '@/features/calendar/calendarPrivacy';
import { getCalendarPrivacy, getCalendarSharing, setCalendarPrivacy, setCalendarSharing } from '@/features/calendar/googleCalendar';
import type { ProfileStackParamList } from '@/navigation/types';
import { colors, gradients, spacing, text } from '@/theme';

export function PrivacySettingsScreen({ navigation }: NativeStackScreenProps<ProfileStackParamList, 'PrivacySettings'>) {
  const uid = useAuth().user?.uid;
  const [sharing, setSharing] = useState<boolean | null>(null);
  const [privacy, setPrivacy] = useState<CalendarPrivacy | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const writePending = useRef(false);

  useEffect(() => {
    if (!uid) return;
    let active = true;
    setSharing(null);
    setPrivacy(null);
    setError('');
    void getCalendarSharing(uid).then(
      (enabled) => { if (active) setSharing(enabled); },
      () => { if (active) setError('Could not load calendar sharing. Reopen Privacy Settings to retry.'); },
    );
    void getCalendarPrivacy(uid).then(
      (value) => { if (active) setPrivacy(value); },
      () => { if (active) setError('Could not load calendar privacy. Reopen Privacy Settings to retry.'); },
    );
    return () => { active = false; };
  }, [uid]);

  // One write at a time across both switches, so a slow save cannot overwrite a newer one.
  async function runWrite(write: () => Promise<void>, failure: string) {
    if (!uid || writePending.current) return;
    writePending.current = true;
    setSaving(true);
    setError('');
    try {
      await write();
    } catch {
      setError(failure);
    } finally {
      writePending.current = false;
      setSaving(false);
    }
  }

  function updateSharing(enabled: boolean) {
    if (!uid || sharing === null) return;
    void runWrite(async () => {
      await setCalendarSharing(uid, enabled);
      setSharing(enabled);
    }, 'Could not update calendar sharing. Try again.');
  }

  function updatePrivacy(makePrivate: boolean) {
    if (!uid || privacy === null) return;
    const next: CalendarPrivacy = makePrivate ? 'busy-only' : 'details';
    void runWrite(async () => {
      await setCalendarPrivacy(uid, next);
      setPrivacy(next);
    }, 'Could not update calendar privacy. Try again.');
  }

  // Until the saved value loads, show the default: private.
  const calendarPrivate = privacy !== 'details';

  return (
    <LinearGradient colors={gradients.background} style={styles.screen}>
      <ScreenHeader title="Privacy Settings" onBack={() => navigation.goBack()} />
      <View style={styles.content}>
        <View style={styles.row}>
          <Text style={styles.label}>Free Now Visibility</Text>
          <Switch accessibilityLabel="Free Now Visibility" value={false} disabled />
        </View>

        <Text style={styles.sectionTitle}>CALENDAR PRIVACY</Text>
        <View style={styles.row}>
          <Text style={styles.label}>Make Calendar Private</Text>
          <Switch
            accessibilityLabel="Make Calendar Private: show groups busy/free times only, without event details"
            value={calendarPrivate}
            disabled={!uid || privacy === null || saving}
            onValueChange={updatePrivacy}
            trackColor={{ true: colors.primaryAccent }}
          />
        </View>
        <Text style={styles.hint}>
          {calendarPrivate
            ? 'Show busy/free only: your groups see when you are busy, but not event titles, locations, or attendees.'
            : 'Show event details: accepted friends in your groups see event titles, locations, and attendees. Refresh Google Calendar in Settings to update what they see.'}
        </Text>

        <View style={styles.row}>
          <Text style={styles.label}>Share Calendar Availability</Text>
          <Switch
            accessibilityLabel="Share my busy/free times with accepted friends for event planning"
            value={sharing === true}
            disabled={!uid || sharing === null || saving}
            onValueChange={updateSharing}
            trackColor={{ true: colors.primaryAccent }}
          />
        </View>
        <Text style={styles.hint}>Accepted friends can see your busy/free times when planning events.</Text>
        {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
      </View>
    </LinearGradient>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: { paddingHorizontal: spacing.md, gap: spacing.sm },
  sectionTitle: { ...text.body, fontSize: 12, lineHeight: 16, color: colors.white, opacity: 0.8, marginTop: spacing.sm, paddingHorizontal: spacing.md },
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
  hint: { ...text.body, color: colors.white, opacity: 0.72, paddingHorizontal: spacing.md },
  error: { ...text.body, color: '#ff9aa8', paddingHorizontal: spacing.md },
});
