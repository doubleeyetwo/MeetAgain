import { createContext, useCallback, useContext, useEffect, useMemo, useState, type PropsWithChildren } from 'react';
import { collection, onSnapshot, query, Timestamp, where } from 'firebase/firestore';
import { db } from '@/config/firebase';
import { PanResponder, Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { LinearGradient } from 'expo-linear-gradient';
import { colors, fontFamily, gradientDirection, gradients, spacing } from '@/theme';
import { Dropdown } from '@/components/Dropdown';
import { useAuth } from '@/features/auth/AuthContext';
import { getImportedGoogleEvents } from '@/features/calendar/googleCalendar';
import type { CalendarBlock } from '@/features/calendar/calendarPrivacy';
import { CalendarOwnerMark, SharedCalendarBar, type SharedCalendarOwner } from '@/features/calendar/components/SharedCalendarBar';
import { loadSharedCalendar, type SharedCalendar } from '@/features/calendar/groupCalendar';
import { formatDateKey, formatDayTitle } from '@/features/calendar/dayView';
import { friendDisplayName } from '@/features/messages/FriendDisplay';
import { useAcceptedMessageFriends, type MessageFriend } from '@/features/messages/useAcceptedMessageFriends';
import { LogoMark } from '@/components/Logo';
import type { CalendarStackParamList } from '@/navigation/types';
import type { MeetEvent } from '@/types/models';

type Props = NativeStackScreenProps<CalendarStackParamList, 'CalendarHome'>;


const eventLaneHeight = 16;
const eventLaneGap = 5;
const dayLineHeight = 20;
const dayCellInset = 3;
const dayCellRadius = 6;
const overflowLineHeight = 14;
const compactLaneHeight = 12;
const compactOverflowLineHeight = 13;
const dateToEventGap = 6;
const weekGap = spacing.xs;
const outsideMonthOpacity = 0.4;
const monthOptions = Array.from({ length: 12 }, (_, value) => ({
  value,
  label: new Date(2024, value, 1).toLocaleDateString(undefined, { month: 'long' }),
}));
const compactCalendar = { maxEventLanes: 2, laneHeight: compactLaneHeight, overflowHeight: compactOverflowLineHeight, laneGap: 4, dayHeight: 14, inset: 6, verticalInset: 1 };
const regularCalendar = { maxEventLanes: 4, laneHeight: eventLaneHeight, overflowHeight: overflowLineHeight, laneGap: eventLaneGap, dayHeight: dayLineHeight, inset: dayCellInset, verticalInset: spacing.xs };

const eventColors = [
  // For event colors to be displayed on the page (uses event ID so that its consistent across refreshes and things)
  '#ff6b6b', // red
  '#ffa94d', // orange
  '#ffd43b', // yellow
  '#51cf66', // green
  '#74c0fc', // blue
  '#b197fc', // purple
];

type GridEvent = {
  id: string;
  title: string;
  start: Date;
  end: Date;
  color: string;
  source: 'google' | 'meetagain' | 'friend';
  // Whose calendar a 'friend' bar comes from.
  owner?: SharedCalendarOwner;
};

function getWeekEventLanes(week: Date[], events: GridEvent[]) {
  const segments = events.flatMap((event) => {
    const startColumn = week.findIndex((date) => date >= event.start && date <= event.end);
    if (startColumn === -1) return [];

    const span = week.filter((date) => date >= event.start && date <= event.end).length;
    return [{ ...event, startColumn, span }];
  }).sort((a, b) => a.startColumn - b.startColumn);


  const laneEnds: number[] = [];
  return segments.map((segment) => {
    // Sorted segments can reuse a lane once its previous bar has ended.
    const openLane = laneEnds.findIndex((end) => end <= segment.startColumn);
    const lane = openLane === -1 ? laneEnds.length : openLane;
    laneEnds[lane] = segment.startColumn + segment.span;
    return { ...segment, lane };
  });
}

function getAvailableEventHeight(weekHeight: number, fontScale: number, metrics: typeof compactCalendar) {
  // Leave room in every week for the date and overflow label before allocating event lanes.
  return Math.floor(weekHeight) - (metrics.dayHeight + metrics.overflowHeight) * fontScale - dateToEventGap - metrics.verticalInset;
}

function getVisibleLaneCount(weekHeight: number, fontScale: number, metrics: typeof compactCalendar) {
  const availableHeight = getAvailableEventHeight(weekHeight, fontScale, metrics);
  const laneHeight = metrics.laneHeight * fontScale + metrics.laneGap;
  return Math.max(0, Math.min(metrics.maxEventLanes, Math.floor((availableHeight + metrics.laneGap) / laneHeight)));
}

function countHiddenEvents(week: Date[], segments: ReturnType<typeof getWeekEventLanes>, visibleLaneCount: number) {
  const hiddenSegments = segments.filter((segment) => segment.lane >= visibleLaneCount);
  return week.map((_, column) => hiddenSegments.filter(({ startColumn, span }) => (
    column >= startColumn && column < startColumn + span
  )).length);
}

function offsetDate(date: Date, days: number) {
  const result = new Date(date);
  result.setDate(result.getDate() + days);
  return result;
}

function getAllDayGridDates(startDate: string, endDateExclusive: string) {
  const start = new Date(`${startDate}T00:00:00`);
  const endAtMidnight = new Date(`${endDateExclusive}T00:00:00`);

  const end = offsetDate(endAtMidnight, -1);

  return { start, end };
}

function getTimedGridDates(startDateTime: string, endDateTimeExclusive: string) {
  const startMoment = new Date(startDateTime);
  const lastOccupiedMoment = new Date(Date.parse(endDateTimeExclusive) - 1);

  const start = new Date(
    startMoment.getFullYear(),
    startMoment.getMonth(),
    startMoment.getDate(),
  );

  const end = new Date(
    lastOccupiedMoment.getFullYear(),
    lastOccupiedMoment.getMonth(),
    lastOccupiedMoment.getDate(),
  );

  return { start, end };
}

// Day View imports this too, so a plan has the same color on the month and on its day.
export function getEventColor(id: string): string {
  let hash = 0;

  for (let index = 0; index < id.length; index += 1) {
    const characterCode = id.charCodeAt(index);
    hash = (hash * 31 + characterCode) >>> 0;
  }

  return eventColors[hash % eventColors.length];
}

function getDeepEventColor(color: string, brightness = 0.75, channelCurve = 1.6): string {
  const channels = [1, 3, 5].map((index) => {
    const channel = Number.parseInt(color.slice(index, index + 2), 16) / 255;
    // Darken weaker channels more to keep the gradient start saturated.
    return Math.round(channel ** channelCurve * brightness * 255).toString(16).padStart(2, '0');
  });
  return `#${channels.join('')}`;
}

function getEventLeadColors(color: string) {
  const deepColor = getDeepEventColor(color, 0.62, 2.6);
  return [deepColor, `${deepColor}00`] as const;
}

function toGridEvent(event: ImportedGoogleEvent): GridEvent {
  const dates = 'startDate' in event
    ? getAllDayGridDates(event.startDate, event.endDateExclusive)
    : getTimedGridDates(event.startDateTime, event.endDateTimeExclusive);
  return { id: event.id, title: event.title, ...dates, color: getEventColor(event.id), source: 'google' };
}

// A private friend's block has no title, so it reads "Busy": the time shows, the event name does not.
function toFriendGridEvent(owner: CalendarOwner, block: CalendarBlock, index: number): GridEvent {
  const dates = getTimedGridDates(new Date(block.start).toISOString(), new Date(block.end).toISOString());
  const { blocks: _blocks, ...ownerDetails } = owner;
  return {
    id: `friend:${owner.uid}:${index}`,
    title: block.title ?? 'Busy',
    ...dates,
    color: owner.color,
    source: 'friend',
    owner: ownerDetails,
  };
}

function toMeetAgainGridEvent(event: CalendarMeetEvent): GridEvent {
  const id = `meetagain:${event.id}`;

  const dates = getTimedGridDates(event.start.toISOString(), event.end.toISOString());
  return { id, title: event.title, ...dates, color: getEventColor(event.id), source: 'meetagain' };
}

export type ImportedGoogleEvent = Awaited<ReturnType<typeof getImportedGoogleEvents>>[number];

// A MeetAgain event the signed-in user is part of and has not declined.
export type CalendarMeetEvent = {
  id: string;
  title: string;
  start: Date;
  end: Date;
  locationName?: string;
  participantIds: string[];
};

// A friend who shares their calendar with you, and what you may see of it.
export type CalendarOwner = SharedCalendarOwner & { blocks: CalendarBlock[] };

export type CalendarData = {
  uid: string | null;
  // null until the first read finishes.
  googleEvents: ImportedGoogleEvent[] | null;
  googleFailed: boolean;
  meetAgainEvents: CalendarMeetEvent[] | null;
  meetAgainFailed: boolean;
  // Sorted by name. Friends who do not share their calendar are left out.
  sharedOwners: CalendarOwner[];
  sharedLoading: boolean;
  friends: MessageFriend[];
};

const CalendarDataContext = createContext<CalendarData | null>(null);

function locationName(location: unknown): string | undefined {
  if (typeof location === 'string') return location.trim() || undefined;
  if (location && typeof location === 'object' && typeof (location as { name?: unknown }).name === 'string') {
    return (location as { name: string }).name.trim() || undefined;
  }
  return undefined;
}

function toCalendarMeetEvent(id: string, data: Omit<MeetEvent, 'id'>, uid: string): CalendarMeetEvent | null {
  if (!(data.startAt instanceof Timestamp) || !(data.endAt instanceof Timestamp)) return null;
  if (data.endAt.toMillis() <= data.startAt.toMillis()) return null;
  if (data.status === 'cancelled' || data.rsvps?.[uid] === 'no') return null;
  return {
    id,
    title: typeof data.title === 'string' ? data.title : '',
    start: data.startAt.toDate(),
    end: data.endAt.toDate(),
    locationName: locationName(data.location),
    participantIds: Array.isArray(data.participantIds)
      ? data.participantIds.filter((participant): participant is string => typeof participant === 'string')
      : [],
  };
}

// Loads everything the Calendar tab shows, once for the month calendar and Day View together, so a
// plan seen on the month opens with the same details on its day. The tab's navigator wraps both
// screens in this provider. Reads refresh each time the Calendar tab gains focus; moving between
// the month and a day does not reload.
export function CalendarDataProvider({ children }: PropsWithChildren) {
  const { user } = useAuth();
  const uid = user?.uid ?? null;
  const { friends, loading: friendsLoading } = useAcceptedMessageFriends();
  // Reload shared calendars only when the friend list itself changes, not when profiles load.
  const friendKey = friends.map((friend) => friend.uid).sort().join(',');
  const [shared, setShared] = useState<{ uid: string; friendKey: string; calendars: SharedCalendar[] } | null>(null);
  const [imported, setImported] = useState<{ uid: string; events: ImportedGoogleEvent[]; failed: boolean } | null>(null);
  const [meetAgain, setMeetAgain] = useState<{ uid: string; events: CalendarMeetEvent[]; failed: boolean } | null>(null);

  useFocusEffect(useCallback(() => {
    if (!uid) return;
    let active = true;

    // Refresh after returning from Settings. Ignore reads that finish after blur or sign-out.
    void getImportedGoogleEvents(uid).then((events) => {
      if (active) setImported({ uid, events, failed: false });
    }).catch(() => {
      if (active) setImported({ uid, events: [], failed: true });
    });

    return () => { active = false; };
  }, [uid]));

  useFocusEffect(useCallback(() => {
    if (!uid) return;

    const eventsQuery = query(
      collection(db, 'events'),
      where('participantIds', 'array-contains', uid),
    );

    return onSnapshot(
      eventsQuery,
      (snapshot) => {
        const events = snapshot.docs.flatMap((eventDoc) => {
          const event = toCalendarMeetEvent(eventDoc.id, eventDoc.data() as Omit<MeetEvent, 'id'>, uid);
          return event ? [event] : [];
        });
        setMeetAgain({ uid, events, failed: false });
      },
      () => setMeetAgain({ uid, events: [], failed: true }),
    );
  }, [uid]));

  useFocusEffect(useCallback(() => {
    if (!uid || friendsLoading) return;
    let active = true;
    const friendIds = friendKey ? friendKey.split(',') : [];
    // Friends who do not share their calendar come back null and are left out of the row.
    void Promise.all(friendIds.map((friendUid) => loadSharedCalendar(friendUid).catch(() => null))).then((results) => {
      if (active) setShared({ uid, friendKey, calendars: results.filter((calendar): calendar is SharedCalendar => calendar !== null) });
    });
    return () => { active = false; };
  }, [uid, friendKey, friendsLoading]));

  const currentShared = shared && shared.uid === uid && shared.friendKey === friendKey ? shared : null;
  const sharedOwners = useMemo<CalendarOwner[]>(() => {
    const friendsByUid = new Map(friends.map((friend) => [friend.uid, friend]));
    return (currentShared?.calendars ?? []).flatMap((calendar) => {
      const friend = friendsByUid.get(calendar.uid);
      if (!friend) return [];
      return [{
        uid: calendar.uid,
        name: friendDisplayName(friend),
        photoURI: friend.profile?.photoDataUrl || friend.profile?.photoURL || null,
        color: getEventColor(calendar.uid),
        showsDetails: calendar.showsDetails,
        blocks: calendar.blocks,
      }];
    }).sort((a, b) => a.name.localeCompare(b.name));
  }, [currentShared, friends]);

  const currentImport = imported?.uid === uid ? imported : null;
  const currentMeetAgain = meetAgain?.uid === uid ? meetAgain : null;
  const value = useMemo<CalendarData>(() => ({
    uid,
    googleEvents: currentImport?.events ?? null,
    googleFailed: !!currentImport?.failed,
    meetAgainEvents: currentMeetAgain?.events ?? null,
    meetAgainFailed: !!currentMeetAgain?.failed,
    sharedOwners,
    sharedLoading: friendsLoading || !currentShared,
    friends,
  }), [uid, currentImport, currentMeetAgain, sharedOwners, friendsLoading, currentShared, friends]);

  return <CalendarDataContext.Provider value={value}>{children}</CalendarDataContext.Provider>;
}

export function useCalendarData(): CalendarData {
  const data = useContext(CalendarDataContext);
  if (!data) throw new Error('useCalendarData must be used inside CalendarDataProvider.');
  return data;
}

export function CalendarViewScreen({ navigation, route }: Props) {
  // Loaded by CalendarDataProvider, which Day View shares.
  const { googleEvents: importedEvents, googleFailed, meetAgainEvents: meetEvents, sharedOwners, sharedLoading } = useCalendarData();
  // The month and selected friends live here. Day View opens on top of this screen without
  // unmounting it, so both are unchanged when the user comes back.
  const [selectedFriends, setSelectedFriends] = useState<ReadonlySet<string>>(() => new Set());
  const requestedMemberIds = route.params?.memberIds;
  useEffect(() => {
    if (!requestedMemberIds) return;
    setSelectedFriends(new Set(requestedMemberIds));
    navigation.setParams({ memberIds: undefined });
  }, [navigation, requestedMemberIds]);
  const friendEvents = useMemo(() => sharedOwners
    .filter((owner) => selectedFriends.has(owner.uid))
    .flatMap((owner) => owner.blocks.map((block, index) => toFriendGridEvent(owner, block, index))), [sharedOwners, selectedFriends]);
  const toggleFriend = useCallback((friendUid: string) => {
    setSelectedFriends((current) => {
      const next = new Set(current);
      if (next.has(friendUid)) next.delete(friendUid);
      else next.add(friendUid);
      return next;
    });
  }, []);

  const googleEvents = useMemo(() => (importedEvents ?? []).map(toGridEvent), [importedEvents]);
  const meetAgainEvents = useMemo(() => (meetEvents ?? []).map(toMeetAgainGridEvent), [meetEvents]);

  const events: GridEvent[] = [
    ...googleEvents,
    ...meetAgainEvents,
    // Last, so your own events keep the top lanes when a week is crowded.
    ...friendEvents,
  ];
  const { top } = useSafeAreaInsets();
  const { fontScale, width } = useWindowDimensions();
  const compact = width <= 480;
  const metrics = compact ? compactCalendar : regularCalendar;
  const [gridHeight, setGridHeight] = useState(0);
  const today = formatDateKey(new Date());
  const [visibleMonth, setVisibleMonth] = useState(() => {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), 1);
  });
  const shiftMonth = useCallback((direction: -1 | 1) => {
    setVisibleMonth((currentMonth) => new Date(
      currentMonth.getFullYear(),
      currentMonth.getMonth() + direction,
      1,
    ));
  }, []);
  const swipeResponder = useMemo(() => PanResponder.create({
    // Wait for horizontal intent so taps on the navigation arrows still work.
    onMoveShouldSetPanResponder: (_, { dx, dy, numberActiveTouches }) => (
      numberActiveTouches === 1 && Math.abs(dx) > 12 && Math.abs(dx) > Math.abs(dy) * 1.3
    ),
    onPanResponderRelease: (_, { dx, dy }) => {
      if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.3) {
        shiftMonth(dx < 0 ? 1 : -1);
      }
    },
  }), [shiftMonth]);
  const year = visibleMonth.getFullYear();
  const monthIndex = visibleMonth.getMonth();
  const yearOptions = Array.from({ length: 9 }, (_, index) => {
    const value = year - 4 + index;
    return { value, label: String(value) };
  });
  const nextMonth = new Date(year, monthIndex + 1, 1);
  const isDateInVisibleMonth = (date: Date) => date >= visibleMonth && date < nextMonth;
  const leadingDays = (visibleMonth.getDay() + 6) % 7; // Calendar day offset
  const firstVisibleDay = offsetDate(visibleMonth, -leadingDays);
  // Keep the grid height consistent across months.
  const weeks = Array.from({ length: 6 }, (_, weekIndex) => {
    return Array.from({ length: 7 }, (_, dayIndex) => {
      const dayOffset = weekIndex * 7 + dayIndex;
      return offsetDate(firstVisibleDay, dayOffset);
    });
  });
  const weekHeight = (gridHeight - weekGap * (weeks.length - 1)) / weeks.length;
  const visibleLaneCount = getVisibleLaneCount(weekHeight, fontScale, metrics);
  const visibleEventLanes = Array.from({ length: visibleLaneCount }, (_, lane) => lane);
  // Day View shows your calendar plus the friends selected above who still share theirs.
  const openDay = (date: Date) => navigation.navigate('DayView', {
    date: formatDateKey(date),
    memberIds: sharedOwners.filter((owner) => selectedFriends.has(owner.uid)).map((owner) => owner.uid),
  });
  return (
    <LinearGradient
      colors={gradients.background}
      {...gradientDirection.vertical}
      style={[styles.container, compact && styles.compactContainer, { paddingTop: top }]}
    >
      <SharedCalendarBar
        owners={sharedOwners}
        selected={selectedFriends}
        onToggle={toggleFriend}
        loading={sharedLoading}
        compact={compact}
      />
      <View style={styles.swipeArea} {...swipeResponder.panHandlers}>
        <View style={[styles.monthRow, compact && styles.compactMonthRow]}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Previous month"
            style={styles.monthArrow}
            hitSlop={6}
            onPress={() => shiftMonth(-1)}
          >
            <Text style={{ color: colors.white }}>‹</Text>
          </Pressable>

          <View style={styles.monthSelectors}>
            <Dropdown
              accessibilityLabel="Calendar month"
              displayText={monthOptions[monthIndex].label}
              options={monthOptions}
              value={monthIndex}
              onChange={(month) => setVisibleMonth(new Date(year, month, 1))}
              variant="heading"
              style={styles.monthDropdown}
            />
            <Dropdown
              accessibilityLabel="Calendar year"
              displayText={String(year)}
              options={yearOptions}
              value={year}
              onChange={(selectedYear) => setVisibleMonth(new Date(selectedYear, monthIndex, 1))}
              variant="heading"
              style={styles.monthDropdown}
            />
          </View>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Next month"
            style={styles.monthArrow}
            hitSlop={6}
            onPress={() => shiftMonth(1)}
          >
            <Text style={{ color: colors.white }}>›</Text>
          </Pressable>
        </View>
        <View style={styles.weekdayRow}>
          {['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'].map((label) => (
            <View key={label} style={{ flex: 1 }}>
              <Text style={[styles.weekdayLabel, compact && styles.compactWeekdayLabel]}>{label}</Text>
            </View>
          ))}
        </View>
        {googleFailed && (
          <Text accessibilityRole="alert" style={styles.overflowText}>Couldn’t load Google Calendar events.</Text>
        )}
        <View style={styles.calendarGrid} onLayout={({ nativeEvent }) => setGridHeight(nativeEvent.layout.height)}>
          {weeks.map((week) => {
            const segments = getWeekEventLanes(week, events);
            const hiddenCounts = countHiddenEvents(week, segments, visibleLaneCount);

            return (
              <View key={formatDateKey(week[0])} style={[styles.calendarWeek, { paddingBottom: metrics.verticalInset }]}>
                <View style={{ flexDirection: 'row' }}>
                  {week.map((date) => {
                    const dateKey = formatDateKey(date);
                    const isToday = dateKey === today;
                    const isInVisibleMonth = isDateInVisibleMonth(date);

                    return (
                      <View
                        key={dateKey}
                        style={[styles.dayCell, {
                          marginHorizontal: metrics.inset,
                          opacity: isInVisibleMonth ? 1 : outsideMonthOpacity,
                          backgroundColor: isToday || (compact && !isInVisibleMonth) ? 'transparent' : colors.cardLighter,
                        }]}
                      >
                        {isToday && (
                          <LinearGradient
                            colors={gradients.purpleAccent}
                            {...gradientDirection.horizontal}
                            pointerEvents="none"
                            style={styles.todayHighlight}
                          />
                        )}
                        <Text style={[styles.dayNumber, compact && styles.compactDayNumber]}>{date.getDate()}</Text>
                      </View>
                    );
                  })}
                </View>
                <View style={{ marginTop: dateToEventGap, gap: metrics.laneGap }}>
                  {visibleEventLanes.map((lane) => (
                    <View key={lane} style={{ height: metrics.laneHeight * fontScale }}>
                      {segments.filter((segment) => segment.lane === lane).map((segment) => (
                        <View
                          key={segment.id}
                          style={[styles.eventBarSlot, {
                            paddingHorizontal: metrics.inset,
                            left: `${segment.startColumn * 100 / 7}%`,
                            width: `${segment.span * 100 / 7}%`,
                          }]}
                        >
                          <View style={[styles.eventBar, compact && styles.compactEventBar, {
                            backgroundColor: segment.color,
                            height: metrics.laneHeight * fontScale,
                            opacity: segment.end < visibleMonth || segment.start >= nextMonth ? outsideMonthOpacity : 1,
                          }]}>
                            <LinearGradient
                              colors={[getDeepEventColor(segment.color), segment.color]}
                              locations={[0.15, 1]}
                              start={{ x: 0, y: 0.5 }}
                              end={{ x: 1, y: 0.5 }}
                              pointerEvents="none"
                              style={styles.eventFade}
                            />
                            <LinearGradient
                              colors={getEventLeadColors(segment.color)}
                              locations={[0.66, 1]}
                              {...gradientDirection.horizontal}
                              pointerEvents="none"
                              style={styles.eventLeadFade}
                            />
                            {segment.source === 'friend' && segment.owner && (
                              <CalendarOwnerMark owner={segment.owner} size={compact ? 7 : 9} />
                            )}
                            {segment.source === 'meetagain' && (
                              <LogoMark size={compact ? 6 : 8} />
                            )}
                            <Text
                              accessibilityLabel={`${segment.title}, ${segment.source === 'meetagain' ? 'MeetAgain' : segment.source === 'friend' ? `${segment.owner?.name ?? 'Friend'}'s calendar` : 'Google Calendar'}`}
                              numberOfLines={1}
                              style={[styles.eventTitle, compact && styles.compactEventTitle]}
                            >
                              {segment.title}
                            </Text>
                          </View>
                        </View>
                      ))}
                    </View>
                  ))}
                </View>
                <View style={[styles.overflowRow, { height: metrics.overflowHeight * fontScale }]}>
                  {hiddenCounts.map((count, column) => (
                    <View
                      key={formatDateKey(week[column])}
                      style={[styles.overflowCell, !isDateInVisibleMonth(week[column]) && styles.outsideMonth]}
                    >
                      {count > 0 && (
                        <Text numberOfLines={1} style={[styles.overflowText, compact && styles.compactOverflowText]}>
                          +{count} more
                        </Text>
                      )}
                    </View>
                  ))}
                </View>
                {/* Drawn last so a tap anywhere in a day's column, bars and "+N more" included, opens that day. */}
                <View style={styles.dayPressLayer}>
                  {week.map((date) => (
                    <Pressable
                      key={formatDateKey(date)}
                      accessibilityRole="button"
                      accessibilityLabel={`Open ${formatDayTitle(date)}`}
                      onPress={() => openDay(date)}
                      style={({ pressed }) => [styles.dayPressTarget, pressed && styles.dayPressTargetPressed]}
                    />
                  ))}
                </View>
              </View>
            );
          })}
        </View>
      </View>
    </LinearGradient>
  );
}

const styles = StyleSheet.create({
  monthRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  compactMonthRow: { marginBottom: spacing.md },
  monthSelectors: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, flexShrink: 1 },
  monthDropdown: { height: 32, paddingHorizontal: spacing.sm, backgroundColor: colors.cardDarker, flexShrink: 1 },
  monthArrow: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.cardDarker },
  weekdayRow: { flexDirection: 'row', width: '100%', marginBottom: spacing.sm },
  weekdayLabel: { color: colors.white, fontFamily: fontFamily.semibold, textAlign: 'center' },
  compactWeekdayLabel: { fontSize: 12 },
  calendarGrid: { flex: 1, minHeight: 0, gap: weekGap },
  calendarWeek: { flex: 1, minHeight: 0, width: '100%', overflow: 'hidden' },
  eventBarSlot: { position: 'absolute', top: 0 },
  eventBar: { flexDirection: 'row', alignItems: 'center', gap: 3, borderRadius: dayCellRadius, paddingHorizontal: spacing.xs, overflow: 'hidden' },
  compactEventBar: { gap: 2, paddingHorizontal: 2 },
  dayCell: { flex: 1, borderRadius: dayCellRadius, overflow: 'hidden' },
  dayPressLayer: { ...StyleSheet.absoluteFill, flexDirection: 'row' },
  dayPressTarget: { flex: 1, borderRadius: dayCellRadius },
  dayPressTargetPressed: { backgroundColor: 'rgba(244, 241, 247, 0.08)' },
  todayHighlight: { ...StyleSheet.absoluteFill },
  dayNumber: { color: colors.white, fontFamily: fontFamily.semibold, textAlign: 'center', lineHeight: dayLineHeight, includeFontPadding: false },
  compactDayNumber: { fontSize: 11, lineHeight: compactCalendar.dayHeight },
  eventFade: { position: 'absolute', left: 0, top: 0, bottom: 0, width: '50%' },
  eventLeadFade: { position: 'absolute', left: 0, top: 0, bottom: 0, width: '15%' },
  eventTitle: { color: colors.white, flexShrink: 1, minWidth: 0, fontSize: 12, lineHeight: eventLaneHeight, includeFontPadding: false },
  compactEventTitle: { fontSize: 8, lineHeight: compactLaneHeight },
  overflowRow: { flexDirection: 'row', alignItems: 'center' },
  overflowCell: { flex: 1, minWidth: 0 },
  outsideMonth: { opacity: outsideMonthOpacity },
  overflowText: { color: colors.white, fontSize: 11, lineHeight: overflowLineHeight, textAlign: 'center', includeFontPadding: false },
  compactOverflowText: { fontSize: 10, lineHeight: compactOverflowLineHeight },
  container: { flex: 1, paddingVertical: spacing.lg, paddingHorizontal: spacing.md },
  compactContainer: { paddingHorizontal: spacing.sm, paddingBottom: spacing.md },
  swipeArea: { flex: 1, minHeight: 0 },
});
