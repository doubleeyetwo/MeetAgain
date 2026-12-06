import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect } from '@react-navigation/native';
import { colors, spacing, text } from '@/theme';
import { Dropdown, type DropdownOption } from '@/components/Dropdown';
import { mergeBusyIntervals, type MemberBusyBlock } from '@/features/calendar/calendarPrivacy';
import { BusyInterval, getGoogleCalendarSnapshot } from '@/features/calendar/googleCalendar';
import { loadMemberCalendar, type MemberCalendar, type MemberCalendarStatus } from '@/features/calendar/groupCalendar';
import { useAuth } from '@/features/auth/AuthContext';
import { friendDisplayName } from '@/features/messages/FriendDisplay';
import { type Group, watchGroups } from '@/features/messages/groups';
import { useAcceptedMessageFriends } from '@/features/messages/useAcceptedMessageFriends';

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const ONLY_ME = 'me';

function offsetDate(date: Date, days: number) {
  const result = new Date(date);
  result.setDate(result.getDate() + days);
  return result;
}

function formatDateInput(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function formatTime(iso: string) {
  return new Date(iso).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
}

function formatRange(start: number, end: number) {
  return `${formatTime(new Date(start).toISOString())} – ${formatTime(new Date(end).toISOString())}`;
}

function localMidnight(date: string) {
  return new Date(`${date}T00:00:00`);
}

function isValidInputDate(value: string) {
  return DATE_PATTERN.test(value) && Number.isFinite(localMidnight(value).getTime()) && formatDateInput(localMidnight(value)) === value;
}

function buildTimeline(start: Date, end: Date, busy: BusyInterval[]) {
  const merged = mergeBusyIntervals(busy, start.getTime(), end.getTime());
  const timeline: { kind: 'busy' | 'free'; start: number; end: number }[] = [];
  let cursor = start.getTime();
  for (const block of merged) {
    if (cursor < block.start) timeline.push({ kind: 'free', start: cursor, end: block.start });
    timeline.push({ kind: 'busy', ...block });
    cursor = Math.max(cursor, block.end);
  }
  if (cursor < end.getTime()) timeline.push({ kind: 'free', start: cursor, end: end.getTime() });
  return timeline;
}

type AvailabilityResult = {
  startDate: string;
  endDate: string;
  // Null when the viewer's own calendar is missing or does not cover the dates; ownNote says why.
  busy: BusyInterval[] | null;
  ownNote: string;
  // Null when only the viewer's own calendar was requested.
  members: { title: string; calendars: MemberCalendar[] } | null;
};

const STATUS_TEXT: Record<MemberCalendarStatus, string> = {
  details: 'Sharing event details',
  'busy-only': 'Busy/free only',
  'not-shared': 'Calendar not shared with you',
  'out-of-range': 'Saved calendar does not cover these dates',
};

export function CalendarViewScreen() {
  const { user } = useAuth();
  const today = formatDateInput(new Date());
  const [startDate, setStartDate] = useState(today);
  const [endDate, setEndDate] = useState(formatDateInput(offsetDate(new Date(), 6)));
  const [imported, setImported] = useState<boolean | null>(null);
  const [availability, setAvailability] = useState<AvailabilityResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [selection, setSelection] = useState(ONLY_ME);
  const [groups, setGroups] = useState<Group[]>([]);
  const { friends } = useAcceptedMessageFriends();
  const loadingRef = useRef(false);
  const availabilityRequest = useRef(0);

  useEffect(() => {
    setGroups([]);
    if (!user) return;
    // Without groups the picker still offers "Just me" and friends.
    return watchGroups(user.uid, (next) => setGroups(next.filter((group) => !group.deleting)), () => setGroups([]));
  }, [user?.uid]);

  const options = useMemo(() => {
    const result: DropdownOption<string>[] = [{ label: 'Just me', value: ONLY_ME }];
    const sortedGroups = [...groups].sort((a, b) => (a.name || '').localeCompare(b.name || ''));
    for (const group of sortedGroups) result.push({ label: `Group: ${group.name || 'Unnamed group'}`, value: `group:${group.id}` });
    const sortedFriends = [...friends].sort((a, b) => friendDisplayName(a).localeCompare(friendDisplayName(b)));
    for (const friend of sortedFriends) result.push({ label: `Friend: ${friendDisplayName(friend)}`, value: `friend:${friend.uid}` });
    return result;
  }, [groups, friends]);
  // A group the viewer left or a removed friend falls back to "Just me".
  const selectedOption = options.find((option) => option.value === selection) ?? options[0];

  const resetResults = () => {
    availabilityRequest.current += 1;
    setAvailability(null);
  };
  const updateStartDate = (value: string) => {
    resetResults();
    setStartDate(value);
  };
  const updateEndDate = (value: string) => {
    resetResults();
    setEndDate(value);
  };
  const updateSelection = (value: string) => {
    resetResults();
    setError('');
    setSelection(value);
  };

  const refreshConnection = useCallback(async () => {
    try {
      const snapshot = user ? await getGoogleCalendarSnapshot(user.uid) : null;
      setImported(snapshot !== null);
      if (!snapshot) setAvailability(null);
      setError('');
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not check Google Calendar status.');
    }
  }, [user]);

  useFocusEffect(useCallback(() => { void refreshConnection(); }, [refreshConnection]));

  const loadAvailability = async () => {
    if (loadingRef.current) return;
    setError('');
    setAvailability(null);
    if (!user) {
      setError('Sign in to check availability.');
      return;
    }
    const value = selectedOption.value;
    const group = value.startsWith('group:') ? groups.find((item) => `group:${item.id}` === value) : undefined;
    const friendUid = value.startsWith('friend:') ? value.slice('friend:'.length) : null;
    const memberIds = group ? group.memberIds.filter((uid) => uid !== user.uid) : friendUid ? [friendUid] : [];
    const viewingOthers = value !== ONLY_ME;
    if (!viewingOthers && imported !== true) {
      setError(imported === false ? 'Import Google Calendar from Settings to check availability.' : 'Check your saved calendar snapshot and try again.');
      return;
    }
    if (!isValidInputDate(startDate) || !isValidInputDate(endDate)) {
      setError('Enter dates in YYYY-MM-DD format.');
      return;
    }
    const start = localMidnight(startDate);
    const endExclusive = offsetDate(localMidnight(endDate), 1);
    const startDay = Date.UTC(start.getFullYear(), start.getMonth(), start.getDate());
    const endDay = Date.UTC(localMidnight(endDate).getFullYear(), localMidnight(endDate).getMonth(), localMidnight(endDate).getDate());
    const dayCount = (endDay - startDay) / (24 * 60 * 60 * 1000) + 1;
    if (!Number.isFinite(start.getTime()) || !Number.isFinite(endExclusive.getTime()) || dayCount <= 0) {
      setError('Choose an end date after the start date.');
      return;
    }
    const fallbackNames = new Map(friends.map((friend) => [friend.uid, friendDisplayName(friend)]));
    loadingRef.current = true;
    const requestId = ++availabilityRequest.current;
    setLoading(true);
    try {
      const [ownSnapshot, memberCalendars] = await Promise.all([
        imported === true ? getGoogleCalendarSnapshot(user.uid) : Promise.resolve(null),
        Promise.all(memberIds.map((uid) => loadMemberCalendar(uid, start, endExclusive, fallbackNames.get(uid)))),
      ]);
      let busy: BusyInterval[] | null = null;
      let ownNote = '';
      if (!ownSnapshot) {
        ownNote = 'Import Google Calendar from Settings to check availability.';
        if (imported === true) setImported(false);
      } else if (start < ownSnapshot.rangeStart || endExclusive > ownSnapshot.rangeEnd) {
        ownNote = 'Choose dates within the saved snapshot, then import again from Settings to refresh it.';
      } else {
        busy = ownSnapshot.busy;
      }
      // Viewing only yourself keeps the original behavior: a missing or short snapshot is an error.
      if (!viewingOthers && !busy) throw new Error(ownNote);
      if (availabilityRequest.current !== requestId) return;
      setAvailability({
        startDate,
        endDate,
        busy,
        ownNote,
        members: viewingOthers ? { title: selectedOption.label.replace(/^(Group|Friend): /, ''), calendars: memberCalendars } : null,
      });
    } catch (failure) {
      if (availabilityRequest.current === requestId) setError(failure instanceof Error ? failure.message : 'Could not load availability.');
    } finally {
      loadingRef.current = false;
      setLoading(false);
    }
  };

  const start = availability ? localMidnight(availability.startDate) : new Date(NaN);
  const end = availability ? offsetDate(localMidnight(availability.endDate), 1) : new Date(NaN);
  const timeline = availability?.busy && Number.isFinite(start.getTime()) && Number.isFinite(end.getTime())
    ? buildTimeline(start, end, availability.busy)
    : [];

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Text style={styles.title}>Calendar</Text>
      <Text style={styles.description}>Check busy and free time for you, a friend, or a group from saved Google Calendar snapshots.</Text>
      <View style={styles.card}>
        <Text style={styles.label}>Show calendars for</Text>
        <Dropdown
          accessibilityLabel="Show calendars for"
          displayText={selectedOption.label}
          options={options}
          value={selectedOption.value}
          onChange={updateSelection}
        />
        <Text style={styles.label}>Start date</Text>
        <TextInput value={startDate} onChangeText={updateStartDate} placeholder="YYYY-MM-DD" placeholderTextColor={colors.white} style={styles.input} accessibilityLabel="Start date" />
        <Text style={styles.label}>End date</Text>
        <TextInput value={endDate} onChangeText={updateEndDate} placeholder="YYYY-MM-DD" placeholderTextColor={colors.white} style={styles.input} accessibilityLabel="End date" />
        <Pressable accessibilityRole="button" onPress={loadAvailability} disabled={loading} style={({ pressed }) => [styles.button, pressed && styles.pressed, loading && styles.disabled]}>
          {loading ? <ActivityIndicator color={colors.white} /> : <Text style={styles.buttonText}>Check availability</Text>}
        </Pressable>
      </View>
      {imported === false ? <Text style={styles.hint}>Import Google Calendar from Settings first.</Text> : null}
      {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
      {availability !== null ? (
        <View style={styles.results}>
          <Text style={styles.resultsTitle}>{availability.members ? 'Your availability' : 'Availability'}</Text>
          {!availability.busy ? <Text style={styles.hint}>{availability.ownNote}</Text>
            : timeline.length ? timeline.map((interval, index) => (
              <View key={`${interval.start}-${interval.end}-${index}`} style={[styles.interval, interval.kind === 'busy' ? styles.busyInterval : styles.freeInterval]}>
                <Text style={styles.intervalLabel}>{interval.kind === 'busy' ? 'Busy' : 'Free'}</Text>
                <Text style={styles.intervalTime}>{formatRange(interval.start, interval.end)}</Text>
              </View>
            )) : <Text style={styles.hint}>No busy intervals were found; this date range is free on your primary calendar.</Text>}
        </View>
      ) : null}
      {availability?.members ? (
        <View style={styles.results}>
          <Text style={styles.resultsTitle}>{availability.members.title}</Text>
          {availability.members.calendars.length
            ? availability.members.calendars.map((member) => <MemberCalendarCard key={member.uid} member={member} />)
            : <Text style={styles.hint}>No other members to show.</Text>}
        </View>
      ) : null}
    </ScrollView>
  );
}

function MemberCalendarCard({ member }: { member: MemberCalendar }) {
  const readable = member.status === 'details' || member.status === 'busy-only';
  return (
    <View style={styles.memberCard}>
      <View style={styles.memberHeader}>
        <Text style={styles.memberName} numberOfLines={1}>{member.name}</Text>
        <Text style={styles.memberStatus}>{STATUS_TEXT[member.status]}</Text>
      </View>
      {!readable ? null
        : member.blocks.length ? member.blocks.map((block) => <MemberBlock key={`${block.start}-${block.end}`} block={block} />)
        : <Text style={styles.memberFree}>Free for this whole date range.</Text>}
    </View>
  );
}

// A block without events is a private member's busy time: no title, location, or attendees.
function MemberBlock({ block }: { block: MemberBusyBlock }) {
  if (!block.events.length) {
    return (
      <View style={[styles.interval, styles.busyInterval]}>
        <Text style={styles.intervalLabel}>Busy</Text>
        <Text style={styles.intervalTime}>{formatRange(block.start, block.end)}</Text>
      </View>
    );
  }
  return (
    <View style={[styles.interval, styles.busyInterval]}>
      {block.events.map((event, index) => (
        <View key={`${event.start}-${index}`} style={index > 0 ? styles.eventDivider : undefined}>
          <Text style={styles.intervalLabel}>{event.title}</Text>
          <Text style={styles.intervalTime}>{formatRange(event.start, event.end)}</Text>
          {event.location ? (
            <View style={styles.eventMetaRow}>
              <Ionicons name="location-outline" size={13} color={colors.white} />
              <Text style={styles.eventMeta}>{event.location}</Text>
            </View>
          ) : null}
          {event.attendees?.length ? (
            <View style={styles.eventMetaRow}>
              <Ionicons name="people-outline" size={13} color={colors.white} />
              <Text style={styles.eventMeta}>{event.attendees.join(', ')}</Text>
            </View>
          ) : null}
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flexGrow: 1, backgroundColor: colors.bg, padding: spacing.lg },
  title: { ...text.title, color: colors.white, marginBottom: spacing.xs },
  description: { ...text.body, color: colors.white, opacity: 0.75, marginBottom: spacing.lg },
  card: { backgroundColor: colors.cardDarker, borderRadius: 14, padding: spacing.md, gap: spacing.sm },
  label: { ...text.body, color: colors.white, fontSize: 14 },
  input: { ...text.body, color: colors.white, borderColor: '#657080', borderWidth: 1, borderRadius: 8, paddingHorizontal: spacing.sm, paddingVertical: spacing.xs },
  button: { alignItems: 'center', backgroundColor: colors.linkAccent, borderRadius: 24, padding: spacing.sm, marginTop: spacing.sm },
  buttonText: { ...text.body, color: colors.white, fontWeight: '600' },
  pressed: { opacity: 0.8 },
  disabled: { opacity: 0.6 },
  hint: { ...text.body, color: colors.white, opacity: 0.72, marginTop: spacing.md },
  error: { ...text.body, color: '#ff9aa8', marginTop: spacing.md },
  results: { marginTop: spacing.lg, gap: spacing.sm },
  resultsTitle: { ...text.body, color: colors.white, fontSize: 18, fontWeight: '600', marginBottom: spacing.xs },
  interval: { borderRadius: 10, padding: spacing.sm, gap: 2 },
  busyInterval: { backgroundColor: '#73414d' },
  freeInterval: { backgroundColor: '#285b50' },
  intervalLabel: { ...text.body, color: colors.white, fontWeight: '700' },
  intervalTime: { ...text.body, color: colors.white, fontSize: 13 },
  memberCard: { backgroundColor: colors.cardDarker, borderRadius: 14, padding: spacing.sm, gap: spacing.xs },
  memberHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  memberName: { ...text.body, color: colors.white, fontSize: 16, fontWeight: '600', flexShrink: 1 },
  memberStatus: { ...text.body, color: colors.white, opacity: 0.72, fontSize: 12 },
  memberFree: { ...text.body, color: colors.white, opacity: 0.72, fontSize: 13 },
  eventDivider: { marginTop: spacing.xs, paddingTop: spacing.xs, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.white },
  eventMetaRow: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  eventMeta: { ...text.body, color: colors.white, fontSize: 12, opacity: 0.85, flexShrink: 1 },
});
