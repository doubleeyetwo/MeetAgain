import { useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
  type DimensionValue,
  type ScrollViewInstance,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import type { NativeStackNavigationProp, NativeStackScreenProps } from '@react-navigation/native-stack';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { colors, fontFamily, spacing, text } from '@/theme';
import { LogoMark } from '@/components/Logo';
import { getEventColor, useCalendarData, type CalendarOwner } from '@/features/calendar/screens/CalendarViewScreen';
import { CalendarOwnerMark } from '@/features/calendar/components/SharedCalendarBar';
import {
  collectDayPlans,
  describeFilter,
  formatDayTitle,
  formatPlanTime,
  formatWeekday,
  friendCalendarPlans,
  getDayBounds,
  getHourMarks,
  getInitialScrollTime,
  googleEventPlan,
  layoutDayTimeline,
  meetAgainPlan,
  parseDateKey,
  type CalendarPlan,
  type DayPlan,
  type PlanPerson,
  type TimelineItem,
} from '@/features/calendar/dayView';
import { friendDisplayName } from '@/features/messages/FriendDisplay';
import { useNow } from '@/features/messages/useNow';
import type { AppStackParamList, CalendarStackParamList } from '@/navigation/types';

type Props = NativeStackScreenProps<CalendarStackParamList, 'DayView'>;

const HOUR_MS = 60 * 60 * 1000;
const HOUR_HEIGHT = 64;
// Room above 12 AM and below the last hour so their labels are not cut off.
const TIMELINE_INSET = 10;
const LABEL_WIDTH = 52;
// Narrowest a plan gets when several overlap. Past that, the timeline scrolls sideways instead.
const MIN_COLUMN_WIDTH = 104;
const CARD_GAP = 4;
const CARD_PADDING = 8;
const TITLE_LINE = 18;
const META_LINE = 16;
const AVATAR_SIZE = 22;
const OWNER_MARK_SIZE = 16;

function colorChannels(color: string) {
  return [1, 3, 5].map((index) => Number.parseInt(color.slice(index, index + 2), 16));
}

// Blends two #rrggbb colors for the tinted cards. weight is how much of `color` to keep, from 0 to 1.
function mixColors(color: string, base: string, weight: number): string {
  const from = colorChannels(color);
  const to = colorChannels(base);
  return `#${from.map((channel, index) => (
    Math.round(channel * weight + to[index] * (1 - weight)).toString(16).padStart(2, '0')
  )).join('')}`;
}

function initialOf(name: string) {
  return name.trim().charAt(0).toLocaleUpperCase() || '?';
}

export function DayViewScreen({ navigation, route }: Props) {
  const { date: dateKey, memberIds = [] } = route.params;
  const { uid, googleEvents, googleFailed, meetAgainEvents, meetAgainFailed, sharedOwners, sharedLoading, friends } = useCalendarData();
  const { top } = useSafeAreaInsets();
  const { fontScale } = useWindowDimensions();
  const now = useNow(60 * 1000);
  const [trackWidth, setTrackWidth] = useState(0);
  const scrollRef = useRef<ScrollViewInstance>(null);
  const scrolledToStart = useRef(false);

  const date = useMemo(() => parseDateKey(dateKey), [dateKey]);
  const day = useMemo(() => (date ? getDayBounds(date) : null), [date]);
  // The friends selected on the month calendar who still share their calendar with you.
  const owners = useMemo(() => {
    const selected = new Set(memberIds);
    return sharedOwners.filter((owner) => selected.has(owner.uid));
  }, [sharedOwners, memberIds]);
  const ownersById = useMemo(() => new Map<string, CalendarOwner>(owners.map((owner) => [owner.uid, owner])), [owners]);

  const plans = useMemo<CalendarPlan[]>(() => {
    if (!uid) return [];
    const friendsByUid = new Map(friends.map((friend) => [friend.uid, friend]));
    const findPerson = (personUid: string): PlanPerson | null => {
      const friend = friendsByUid.get(personUid);
      if (!friend) return null;
      return {
        key: personUid,
        name: friendDisplayName(friend),
        photoURI: friend.profile?.photoDataUrl || friend.profile?.photoURL || null,
      };
    };
    // Same colors as the month calendar, so a plan is easy to find again.
    return [
      ...(googleEvents ?? []).map((event) => googleEventPlan(event, uid, getEventColor(event.id))),
      ...(meetAgainEvents ?? []).map((event) => meetAgainPlan(event, uid, getEventColor(event.id), findPerson)),
      ...owners.flatMap((owner) => friendCalendarPlans(owner.uid, owner.color, owner.blocks)),
    ];
  }, [uid, friends, googleEvents, meetAgainEvents, owners]);

  const dayPlans = useMemo(() => {
    if (!day || !uid) return [];
    return collectDayPlans(plans, day, new Set([uid, ...owners.map((owner) => owner.uid)]));
  }, [plans, day, uid, owners]);
  const minPlanHeight = (CARD_PADDING * 2 + TITLE_LINE) * Math.min(fontScale, 1.6);
  const timeline = useMemo(() => (
    day ? layoutDayTimeline(dayPlans, day, { hourHeight: HOUR_HEIGHT, minHeight: minPlanHeight }) : []
  ), [dayPlans, day, minPlanHeight]);
  const allDayPlans = dayPlans.filter((plan) => plan.allDay);
  const loading = googleEvents === null || meetAgainEvents === null || (memberIds.length > 0 && sharedLoading);

  const goBack = () => {
    if (navigation.canGoBack()) navigation.goBack();
    else navigation.navigate('CalendarHome');
  };
  const openEvent = ({ eventId, end }: DayPlan) => {
    if (!eventId) return;
    if (end <= Date.now()) {
      navigation.navigate('PastEvent', { eventId });
      return;
    }
    navigation.getParent<NativeStackNavigationProp<AppStackParamList>>()?.navigate('EventDetails', { eventId });
  };

  const header = (
    <View style={[styles.header, { paddingTop: top + spacing.sm }]}>
      <Pressable accessibilityRole="button" accessibilityLabel="Back to calendar" hitSlop={12} onPress={goBack} style={styles.headerSide}>
        <Ionicons name="chevron-back" size={24} color={colors.white} />
      </Pressable>
      <View style={styles.headerText}>
        <Text accessibilityRole="header" numberOfLines={1} style={styles.title}>
          {date ? formatDayTitle(date) : 'Day View'}
        </Text>
        {date ? <Text style={styles.weekday}>{formatWeekday(date)}</Text> : null}
      </View>
      <View style={styles.headerSide} />
    </View>
  );

  if (!date || !day) {
    return (
      <View style={styles.container}>
        {header}
        <View style={styles.divider} />
        <View style={styles.message}>
          <Text style={styles.messageTitle}>This date could not be opened.</Text>
        </View>
      </View>
    );
  }

  const friendOwnersOf = (plan: DayPlan) => plan.ownerIds.flatMap((ownerId) => {
    const owner = ownersById.get(ownerId);
    return owner ? [owner] : [];
  });

  const describePlan = (plan: DayPlan, time: string) => {
    const parts = [plan.title ?? 'Busy', time];
    if (plan.location) parts.push(`at ${plan.location}`);
    const ownerNames = friendOwnersOf(plan).map((owner) => owner.name);
    if (ownerNames.length) parts.push(`on ${ownerNames.join(' and ')}'s calendar`);
    if (plan.eventId) parts.push('opens event');
    return parts.join(', ');
  };

  const renderOwnerMarks = (plan: DayPlan, style?: object) => {
    const planOwners = friendOwnersOf(plan).slice(0, 3);
    if (!planOwners.length) return null;
    return (
      <View style={[styles.ownerMarks, style]}>
        {planOwners.map((owner, index) => (
          <View key={owner.uid} style={[styles.ownerMark, index > 0 && styles.ownerMarkOverlap]}>
            <CalendarOwnerMark owner={owner} size={OWNER_MARK_SIZE} />
          </View>
        ))}
      </View>
    );
  };

  const renderMeta = (icon: 'time-outline' | 'location-outline', value: string, color: string) => (
    <View style={styles.metaRow}>
      <Ionicons name={icon} size={12 * Math.min(fontScale, 1.4)} color={color} />
      <Text numberOfLines={1} style={[styles.metaText, { color }]}>{value}</Text>
    </View>
  );

  const renderAttendees = (plan: DayPlan) => {
    const people = plan.attendees ?? [];
    const shown = people.slice(0, 3);
    const more = people.length - shown.length + (plan.hiddenAttendeeCount ?? 0);
    return (
      <View style={styles.attendeeRow} accessibilityLabel={`${people.length + (plan.hiddenAttendeeCount ?? 0)} other attendees`}>
        {shown.map((person, index) => (
          person.photoURI ? (
            <Image key={person.key} source={{ uri: person.photoURI }} style={[styles.attendee, index > 0 && styles.attendeeOverlap]} />
          ) : (
            <View
              key={person.key}
              style={[styles.attendee, index > 0 && styles.attendeeOverlap, { backgroundColor: mixColors(getEventColor(person.name), colors.bg, 0.7) }]}
            >
              <Text style={styles.attendeeInitial}>{initialOf(person.name)}</Text>
            </View>
          )
        ))}
        {more > 0 ? (
          <View style={[styles.attendee, styles.attendeeMore, shown.length > 0 && styles.attendeeOverlap]}>
            <Text style={styles.attendeeMoreText}>+{more}</Text>
          </View>
        ) : null}
      </View>
    );
  };

  // Plans share the width while they overlap. When that would make them too narrow to read,
  // the canvas widens and scrolls sideways instead.
  const widestGroup = timeline.reduce((widest, item) => Math.max(widest, item.columnCount), 1);
  const scrollsSideways = trackWidth > 0 && widestGroup * MIN_COLUMN_WIDTH > trackWidth;
  const canvasWidth = scrollsSideways ? widestGroup * MIN_COLUMN_WIDTH : trackWidth;
  const horizontalPlacement = (item: TimelineItem): { left: DimensionValue; width: DimensionValue } => {
    if (!scrollsSideways) {
      return {
        left: `${(item.column / item.columnCount) * 100}%`,
        width: `${(item.columnSpan / item.columnCount) * 100}%`,
      };
    }
    const groupWidth = Math.max(trackWidth, item.columnCount * MIN_COLUMN_WIDTH);
    return {
      left: (item.column * groupWidth) / item.columnCount,
      width: (item.columnSpan * groupWidth) / item.columnCount,
    };
  };
  const yOf = (time: number) => TIMELINE_INSET + ((time - day.start) / HOUR_MS) * HOUR_HEIGHT;
  const timelineHeight = ((day.end - day.start) / HOUR_MS) * HOUR_HEIGHT + 2 * TIMELINE_INSET;
  const hourMarks = getHourMarks(day);
  const showsNow = now >= day.start && now < day.end;

  const renderPlanCard = (item: TimelineItem) => {
    const { plan } = item;
    const time = formatPlanTime(plan, day);
    const accent = mixColors(plan.color, colors.white, 0.6);
    const ownerMarks = renderOwnerMarks(plan, styles.cardOwnerMarks);
    // Fill the card from the top in order of importance, keeping only what fits its height.
    let room = item.height - 2 - CARD_PADDING * 2 - TITLE_LINE * fontScale;
    const fits = (height: number) => {
      if (room < height) return false;
      room -= height;
      return true;
    };
    const showsTime = fits(META_LINE * fontScale);
    const showsLocation = showsTime && !!plan.location && fits(META_LINE * fontScale);
    const hasAttendees = !!plan.attendees?.length || !!plan.hiddenAttendeeCount;
    const showsAttendees = showsTime && hasAttendees && fits(AVATAR_SIZE + spacing.xs);

    return (
      <View
        key={plan.id}
        style={[styles.planSlot, { top: TIMELINE_INSET + item.top, height: item.height }, horizontalPlacement(item)]}
      >
        <Pressable
          disabled={!plan.eventId}
          onPress={() => openEvent(plan)}
          accessibilityRole={plan.eventId ? 'button' : 'text'}
          accessibilityLabel={describePlan(plan, time)}
          style={({ pressed }) => [
            styles.planCard,
            { backgroundColor: mixColors(plan.color, colors.bg, pressed ? 0.34 : 0.24), borderLeftColor: plan.color },
          ]}
        >
          {plan.title === null ? (
            // Busy-only display from Calendar Privacy #37: the time, a lock, and nothing about the plan.
            <View style={[styles.busyContent, !showsTime && styles.busyContentInline]}>
              {renderMeta('time-outline', time, accent)}
              <Ionicons name="lock-closed-outline" size={14} color={accent} />
            </View>
          ) : (
            <>
              <View style={[styles.titleRow, ownerMarks ? styles.titleRowWithMarks : null]}>
                {plan.source === 'meetagain' ? (
                  <LogoMark size={12} />
                ) : (
                  <Ionicons name="calendar-outline" size={13} color={accent} />
                )}
                <Text numberOfLines={1} style={styles.planTitle}>
                  {showsTime ? plan.title : `${plan.title} · ${time}`}
                </Text>
              </View>
              {showsTime ? renderMeta('time-outline', time, accent) : null}
              {showsLocation && plan.location ? renderMeta('location-outline', plan.location, accent) : null}
              {showsAttendees ? renderAttendees(plan) : null}
            </>
          )}
          {ownerMarks}
        </Pressable>
      </View>
    );
  };

  const renderAllDayPlan = (plan: DayPlan) => {
    const time = formatPlanTime(plan, day);
    return (
      <Pressable
        key={plan.id}
        disabled={!plan.eventId}
        onPress={() => openEvent(plan)}
        accessibilityRole={plan.eventId ? 'button' : 'text'}
        accessibilityLabel={describePlan(plan, time)}
        style={[styles.allDayChip, { backgroundColor: mixColors(plan.color, colors.bg, 0.24), borderLeftColor: plan.color }]}
      >
        {renderOwnerMarks(plan)}
        {plan.title === null ? <Ionicons name="lock-closed-outline" size={12} color={colors.white} /> : null}
        <Text numberOfLines={1} style={styles.allDayTitle}>{plan.title ?? 'Busy'}</Text>
        {time === 'All day' ? null : <Text numberOfLines={1} style={styles.allDayTime}>{time}</Text>}
      </Pressable>
    );
  };

  const scrollToStart = () => {
    if (scrolledToStart.current) return;
    scrolledToStart.current = true;
    const y = yOf(getInitialScrollTime(dayPlans, day, Date.now())) - TIMELINE_INSET;
    scrollRef.current?.scrollTo({ y: Math.max(0, y), animated: false });
  };

  const canvas = (
    <View style={{ width: scrollsSideways ? canvasWidth : '100%', height: timelineHeight }}>
      {hourMarks.map((mark) => (
        <View key={mark.time} style={[styles.hourLine, { top: yOf(mark.time) }]} />
      ))}
      {timeline.map(renderPlanCard)}
      {showsNow ? <View pointerEvents="none" style={[styles.nowLine, { top: yOf(now) }]} /> : null}
    </View>
  );

  let body;
  if (loading) {
    body = (
      <View style={styles.message}>
        <ActivityIndicator color={colors.white} />
        <Text style={styles.messageText}>Loading plans…</Text>
      </View>
    );
  } else if (dayPlans.length === 0) {
    body = (
      <View style={styles.message}>
        <Ionicons name="calendar-clear-outline" size={40} color={colors.linkAccent} />
        <Text style={styles.messageTitle}>No plans on this day</Text>
        <Text style={styles.messageText}>
          {owners.length
            ? 'Nothing is scheduled on your calendar or the calendars you selected.'
            : 'Nothing is scheduled on your calendar.'}
        </Text>
      </View>
    );
  } else {
    body = (
      <>
        {allDayPlans.length > 0 ? (
          <View style={styles.allDaySection}>
            <Text style={styles.allDayLabel}>All day</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.allDayList}>
              {allDayPlans.map(renderAllDayPlan)}
            </ScrollView>
          </View>
        ) : null}
        <ScrollView ref={scrollRef} style={styles.timelineScroll} onContentSizeChange={scrollToStart}>
          <View style={[styles.timelineRow, { height: timelineHeight }]}>
            <View style={styles.hourLabels}>
              {hourMarks.map((mark) => (
                <Text key={mark.time} style={[styles.hourLabel, { top: yOf(mark.time) - 8 }]}>{mark.label}</Text>
              ))}
            </View>
            <View style={styles.track} onLayout={({ nativeEvent }) => setTrackWidth(nativeEvent.layout.width)}>
              {scrollsSideways ? (
                <ScrollView horizontal nestedScrollEnabled showsHorizontalScrollIndicator>
                  {canvas}
                </ScrollView>
              ) : canvas}
            </View>
          </View>
        </ScrollView>
      </>
    );
  }

  return (
    <View style={styles.container}>
      {header}
      <View style={styles.filterRow}>
        {owners.length ? (
          <View style={styles.ownerMarks}>
            {owners.slice(0, 4).map((owner, index) => (
              <View key={owner.uid} style={[styles.ownerMark, index > 0 && styles.ownerMarkOverlap]}>
                <CalendarOwnerMark owner={owner} size={18} />
              </View>
            ))}
          </View>
        ) : null}
        <Text numberOfLines={1} style={styles.filterText}>{describeFilter(owners.map((owner) => owner.name))}</Text>
      </View>
      <View style={styles.divider} />
      {googleFailed ? <Text accessibilityRole="alert" style={styles.alert}>Couldn’t load Google Calendar events.</Text> : null}
      {meetAgainFailed ? <Text accessibilityRole="alert" style={styles.alert}>Couldn’t load your MeetAgain plans.</Text> : null}
      {body}
    </View>
  );
}

const muted = 'rgba(244, 241, 247, 0.6)';
const faint = 'rgba(244, 241, 247, 0.1)';

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.bg },
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: spacing.md, paddingBottom: spacing.xs },
  headerSide: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  headerText: { flex: 1, alignItems: 'center' },
  title: { ...text.title, color: colors.white, textAlign: 'center' },
  weekday: { fontFamily: fontFamily.regular, fontSize: 16, color: muted, textAlign: 'center' },
  filterRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing.xs, paddingHorizontal: spacing.lg, paddingBottom: spacing.sm },
  filterText: { fontFamily: fontFamily.regular, fontSize: 12, color: muted, flexShrink: 1 },
  divider: { height: StyleSheet.hairlineWidth, backgroundColor: 'rgba(244, 241, 247, 0.2)' },
  alert: { color: colors.white, fontSize: 12, textAlign: 'center', paddingTop: spacing.sm },
  message: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: spacing.sm, paddingHorizontal: spacing.xl },
  messageTitle: { ...text.header, color: colors.white, textAlign: 'center' },
  messageText: { ...text.body, color: muted, textAlign: 'center' },
  allDaySection: { flexDirection: 'row', alignItems: 'center', paddingVertical: spacing.sm, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: faint },
  allDayLabel: { width: LABEL_WIDTH, fontFamily: fontFamily.regular, fontSize: 11, color: muted, textAlign: 'center' },
  allDayList: { gap: spacing.xs, paddingRight: spacing.md },
  allDayChip: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, maxWidth: 240, paddingVertical: 4, paddingHorizontal: spacing.sm, borderRadius: 8, borderLeftWidth: 3 },
  allDayTitle: { fontFamily: fontFamily.semibold, fontSize: 12, color: colors.white, flexShrink: 1 },
  allDayTime: { fontFamily: fontFamily.regular, fontSize: 11, color: muted },
  timelineScroll: { flex: 1 },
  timelineRow: { flexDirection: 'row', paddingRight: spacing.md },
  hourLabels: { width: LABEL_WIDTH },
  hourLabel: { position: 'absolute', left: 0, right: spacing.sm, fontFamily: fontFamily.regular, fontSize: 12, lineHeight: 16, color: muted, textAlign: 'right' },
  track: { flex: 1, minWidth: 0 },
  hourLine: { position: 'absolute', left: 0, right: 0, height: StyleSheet.hairlineWidth, backgroundColor: faint },
  nowLine: { position: 'absolute', left: 0, right: 0, height: 2, marginTop: -1, backgroundColor: colors.purpleAccentGradientEnd },
  planSlot: { position: 'absolute', paddingRight: CARD_GAP, paddingBottom: 2 },
  planCard: {
    flex: 1,
    overflow: 'hidden',
    borderRadius: 10,
    borderLeftWidth: 4,
    paddingVertical: CARD_PADDING,
    paddingHorizontal: 10,
    gap: 2,
  },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: TITLE_LINE },
  titleRowWithMarks: { paddingRight: OWNER_MARK_SIZE + 2 * 10 },
  planTitle: { fontFamily: fontFamily.semibold, fontSize: 14, lineHeight: TITLE_LINE, color: colors.white, flexShrink: 1 },
  metaRow: { flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: META_LINE },
  metaText: { fontFamily: fontFamily.regular, fontSize: 12, lineHeight: META_LINE, flexShrink: 1 },
  busyContent: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 4 },
  busyContentInline: { flexDirection: 'row', gap: spacing.sm },
  cardOwnerMarks: { position: 'absolute', top: 6, right: 6 },
  ownerMarks: { flexDirection: 'row', alignItems: 'center' },
  ownerMark: { borderRadius: 999, borderWidth: 1, borderColor: colors.bg },
  ownerMarkOverlap: { marginLeft: -6 },
  attendeeRow: { flexDirection: 'row', alignItems: 'center', marginTop: spacing.xs },
  attendee: {
    width: AVATAR_SIZE,
    height: AVATAR_SIZE,
    borderRadius: AVATAR_SIZE / 2,
    borderWidth: 1.5,
    borderColor: colors.bg,
    backgroundColor: colors.cardLighter,
    alignItems: 'center',
    justifyContent: 'center',
  },
  attendeeOverlap: { marginLeft: -7 },
  attendeeInitial: { fontFamily: fontFamily.semibold, fontSize: 10, color: colors.white },
  attendeeMore: { backgroundColor: colors.footer },
  attendeeMoreText: { fontFamily: fontFamily.semibold, fontSize: 9, color: colors.white },
});
