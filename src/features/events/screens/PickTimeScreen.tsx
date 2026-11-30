import { useCallback, useMemo, useState } from 'react';
import { useFocusEffect } from '@react-navigation/native';
import {
  Pressable,
  Alert,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { LinearGradient } from 'expo-linear-gradient';
import { Timestamp } from 'firebase/firestore';

import { ContinueButton } from '@/components/ContinueButton';
import {
  Dropdown,
  type DropdownOption,
} from '@/components/Dropdown';
import { ScreenHeader } from '@/components/ScreenHeader';
import {
  colors,
  fontFamily,
  spacing,
  gradients,
  gradientDirection,
} from '@/theme';

import { auth } from '@/config/firebase';
import { saveEventDetails } from '@/features/events/eventEditingService';
import { getGoogleCalendarSnapshot, type CalendarSnapshot } from '@/features/calendar/googleCalendar';
import { getDayAvailability } from '@/features/events/dayAvailability';

import type { EventCreationStackParamList } from '@/features/events/navigation/EventCreationNavigator';
import type { AppStackParamList } from '@/navigation/types';

import {
  createDefaultRange,
  createDefaultTimes,
  formatDate,
  formatTime,
  getDateOptions,
  getTimeOptions,
  minutesOfDay,
  toDayKey,
  validateEventTimes,
  withDay,
  withTime,
  type EventTimes,
  type SelectableRange,
} from '@/features/events/eventTimes';

type CreationProps = NativeStackScreenProps<
  EventCreationStackParamList,
  'PickTime'
>;

type EditingProps = NativeStackScreenProps<
  AppStackParamList,
  'EditEventTime'
>;

type ScreenProps =
  | { mode: 'create'; screen: CreationProps }
  | { mode: 'edit'; screen: EditingProps };

export function PickTimeScreen(props: CreationProps) {
  return <TimeForm mode="create" screen={props} />;
}

export function EditEventTimeScreen(props: EditingProps) {
  return <TimeForm mode="edit" screen={props} />;
}

function TimeForm(props: ScreenProps) {
  const isEditing = props.mode === 'edit';
  const params = props.screen.route.params;

  // Keep the available dates stable while this screen is open.
  const [range] = useState(() => createDefaultRange());
  const [times, setTimes] = useState<EventTimes>(() => {
    if (params.startAt && params.endAt) {
      const start = new Date(params.startAt);
      const end = new Date(params.endAt);

      if (
        !Number.isNaN(start.getTime()) &&
        !Number.isNaN(end.getTime())
      ) {
        return { start, end };
      }
    }

    return createDefaultTimes(range);
  });

  const [saving, setSaving] = useState(false);

  const dateOptions = useMemo(
    () => getDateOptions(range),
    [range]
  );
  const selectableDayKeys = useMemo(
    () => new Set(dateOptions.map((option) => option.value)),
    [dateOptions]
  );

  const error = validateEventTimes(times);

  function handleCalendarDayPress(dayKey: string) {
    // Move both endpoints to the tapped day, keeping each field's clock time
    // where the selectable window allows it.
    setTimes((current) => ({
      start: withDay(current.start, dayKey, range),
      end: withDay(current.end, dayKey, range),
    }));
  }

  const handleConfirmTime = async () => {
    if (error || saving) return;

    if (props.mode === 'edit') {
      const actorId = auth.currentUser?.uid;

      if (!actorId) {
        Alert.alert(
          'Sign In Required',
          'Please sign in before editing this event.'
        );
        return;
      }

      setSaving(true);

      try {
        await saveEventDetails(
          props.screen.route.params.editingEventId,
          actorId,
          {
            startAt: Timestamp.fromDate(times.start),
            endAt: Timestamp.fromDate(times.end),
          }
        );

        props.screen.navigation.goBack();
      } catch (error) {
        Alert.alert(
          'Unable to Save',
          error instanceof Error
            ? error.message
            : 'Please try again.'
        );
      } finally {
        setSaving(false);
      }

      return;
    }

    const { navigation, route } = props.screen;

    const { editingFromReview, ...details } = route.params;
    const params = {
      ...details,
      startAt: times.start.toISOString(),
      endAt: times.end.toISOString(),
    };
    if (editingFromReview) {
      navigation.navigate({ name: 'ReviewEvent', params, merge: true, pop: true });
      return;
    }
    navigation.navigate('PickLocation', params);
  };

  return (
    <LinearGradient
      colors={gradients.background}
      {...gradientDirection.vertical}
      style={styles.screen}
    >
      <ScreenHeader
        title={
          isEditing
            ? 'Edit Event Time'
            : 'Pick a Time'
        }
        onBack={() => props.screen.navigation.goBack()}
      />

      <ScrollView
        style={styles.scrollView}
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
      >
        <EventMonthCalendar
          startDate={times.start}
          endDate={times.end}
          selectableDayKeys={selectableDayKeys}
          onDayPress={handleCalendarDayPress}
          memberIds={props.mode === 'create' ? props.screen.route.params.selectedMemberIds : []}
        />

        <View style={styles.timeCard}>
          <TimeRow
            label="Start"
            value={times.start}
            range={range}
            dateOptions={dateOptions}
            onChange={(start) => {
              setTimes((current) => ({
                ...current,
                start,
              }));
            }}
          />

          <TimeRow
            label="End"
            value={times.end}
            range={range}
            dateOptions={dateOptions}
            invalid={error !== null}
            onChange={(end) => {
              setTimes((current) => ({
                ...current,
                end,
              }));
            }}
          />

          {error && (
            <Text
              style={styles.errorText}
              accessibilityRole="alert"
            >
              {error}
            </Text>
          )}
        </View>
      </ScrollView>

      <View style={styles.confirmContainer}>
        <ContinueButton
          title={
            saving
              ? 'Saving...'
              : isEditing
                ? 'Save Changes'
                : 'Confirm Time'
          }
          onPress={() => void handleConfirmTime()}
          disabled={error !== null || saving}
        />
      </View>
    </LinearGradient>
  );
}

const weekdays = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'];
const monthOptions = Array.from({ length: 12 }, (_, value) => ({
  value,
  label: new Date(2024, value, 1).toLocaleDateString('en-US', { month: 'long' }),
}));

function EventMonthCalendar({ startDate, endDate, selectableDayKeys, onDayPress, memberIds }: {
  startDate: Date;
  endDate: Date;
  selectableDayKeys: ReadonlySet<string>;
  onDayPress: (dayKey: string) => void;
  memberIds: string[];
}) {
  const [calendars, setCalendars] = useState<(CalendarSnapshot | null)[] | null>(null);
  useFocusEffect(useCallback(() => {
    let active = true;
    setCalendars(null);
    // Read from the server so returning to this screen respects current sharing permissions.
    void Promise.all([...new Set(memberIds)].map((uid) =>
      getGoogleCalendarSnapshot(uid, 'server').catch(() => null)
    )).then((snapshots) => {
      if (active) setCalendars(snapshots);
    });
    return () => { active = false; };
  }, [memberIds]));
  const [month, setMonth] = useState(() => new Date(startDate.getFullYear(), startDate.getMonth(), 1));
  const year = month.getFullYear();
  const monthIndex = month.getMonth();
  const startDayKey = toDayKey(startDate);
  const endDayKey = toDayKey(endDate);
  const firstYear = Math.min(startDate.getFullYear(), year);
  const lastYear = Math.max(startDate.getFullYear() + 4, year);
  const yearOptions = Array.from({ length: lastYear - firstYear + 1 }, (_, index) => {
    const value = firstYear + index;
    return { value, label: String(value) };
  });
  const leadingDays = (month.getDay() + 6) % 7;
  const daysInMonth = new Date(year, monthIndex + 1, 0).getDate();
  // Calendar coverage is continuous, so checking both ends covers the displayed month.
  const hasUnknownCalendars = calendars !== null && [1, daysInMonth].some((day) =>
    getDayAvailability(new Date(year, monthIndex, day), calendars).unknown > 0
  );
  const weekCount = Math.ceil((leadingDays + daysInMonth) / 7);
  const shiftMonth = (offset: number) => setMonth((current) =>
    new Date(current.getFullYear(), current.getMonth() + offset, 1)
  );

  return (
    <View style={styles.calendarCard}>
      <View style={styles.monthHeader}>
        <Pressable accessibilityRole="button" accessibilityLabel="Previous month" style={styles.monthButton} onPress={() => shiftMonth(-1)}>
          <Ionicons name="chevron-back" size={19} color={colors.white} />
        </Pressable>
        <View style={styles.monthSelectors}>
          <Dropdown
            accessibilityLabel="Calendar month"
            displayText={monthOptions[monthIndex].label}
            options={monthOptions}
            value={monthIndex}
            onChange={(nextMonth) => setMonth(new Date(year, nextMonth, 1))}
            variant="heading"
          />
          <Dropdown
            accessibilityLabel="Calendar year"
            displayText={String(year)}
            options={yearOptions}
            value={year}
            onChange={(nextYear) => setMonth(new Date(nextYear, monthIndex, 1))}
            variant="heading"
          />
        </View>
        <Pressable accessibilityRole="button" accessibilityLabel="Next month" style={styles.monthButton} onPress={() => shiftMonth(1)}>
          <Ionicons name="chevron-forward" size={19} color={colors.white} />
        </Pressable>
      </View>
      <View style={styles.week}>
        {weekdays.map((day) => <Text key={day} style={styles.weekday}>{day}</Text>)}
      </View>
      {Array.from({ length: weekCount }, (_, week) => (
        <View key={week} style={styles.week}>
          {weekdays.map((day, column) => {
            const date = new Date(year, monthIndex, week * 7 + column - leadingDays + 1);
            // Compare local calendar days so clock times do not affect the highlight.
            const dayKey = toDayKey(date);
            const isCurrentMonth = date.getMonth() === monthIndex;
            const isSelectable = isCurrentMonth && selectableDayKeys.has(dayKey);
            const isEndpoint = isCurrentMonth && (dayKey === startDayKey || dayKey === endDayKey);
            const isRangeInterior = isCurrentMonth && startDayKey < dayKey && dayKey < endDayKey;
            const availability = isCurrentMonth && calendars
              ? getDayAvailability(date, calendars)
              : null;
            const shade = availability?.shade;
            const percent = availability?.freePercentage;
            const dateLabel = date.toLocaleDateString();
            const availabilityLabel = availability && percent != null
              ? `${dateLabel}, ${percent.toFixed(1)}% free together, ${availability.unknown} calendars unknown`
              : availability ? `${dateLabel}, availability unknown` : dateLabel;
            return (
              <Pressable
                key={day}
                disabled={!isSelectable}
                onPress={() => onDayPress(dayKey)}
                accessibilityRole={isSelectable ? 'button' : undefined}
                accessibilityLabel={availabilityLabel}
                accessibilityState={isSelectable ? { selected: isEndpoint || isRangeInterior } : undefined}
                style={[
                  styles.dayCell,
                  shade && { backgroundColor: colors.freeDay[shade] },
                  isRangeInterior && styles.rangeInterior,
                ]}
              >
                {/* Draw the endpoint fill over availability and behind the date label. */}
                {isEndpoint && (
                  <LinearGradient
                    colors={gradients.purpleAccent}
                    {...gradientDirection.horizontal}
                    style={[StyleSheet.absoluteFill, styles.rangeEndpoint]}
                  />
                )}
                <Text
                  style={[
                    styles.dayNumber,
                    !isCurrentMonth && styles.outsideMonth,
                    isRangeInterior && styles.rangeInteriorNumber,
                  ]}
                >
                  {date.getDate()}
                </Text>
              </Pressable>
            );
          })}
        </View>
      ))}
      {hasUnknownCalendars && (
        <Text style={styles.availabilityLegend}>Some Calendars are unknown</Text>
      )}
    </View>
  );
}

type TimeRowProps = {
  label: string;
  value: Date;
  range: SelectableRange;
  dateOptions: DropdownOption<string>[];
  onChange: (value: Date) => void;
  invalid?: boolean;
};

function TimeRow({
  label,
  value,
  range,
  dateOptions,
  onChange,
  invalid = false,
}: TimeRowProps) {
  return (
    <View style={styles.row}>
      <Text style={styles.rowLabel}>{label}</Text>

      <Dropdown
        accessibilityLabel={`${label} date`}
        displayText={formatDate(value)}
        options={dateOptions}
        value={toDayKey(value)}
        onChange={(dayKey) =>
          onChange(withDay(value, dayKey, range))
        }
        invalid={invalid}
        style={styles.dateDropdown}
      />

      <Dropdown
        accessibilityLabel={`${label} time`}
        displayText={formatTime(value)}
        options={getTimeOptions(range, toDayKey(value))}
        value={minutesOfDay(value)}
        onChange={(minutes) =>
          onChange(withTime(value, minutes, range))
        }
        invalid={invalid}
        style={styles.timeDropdown}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
  },

  scrollView: {
    flex: 1,
  },

  content: {
    paddingHorizontal: 13,
    paddingTop: spacing.sm,
    paddingBottom: spacing.lg,
  },

  calendarCard: {
    backgroundColor: colors.cardDarker,
    borderRadius: 19,
    paddingHorizontal: 10,
    paddingVertical: 12,
    marginBottom: spacing.md,
    gap: 4,
  },
  monthHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  monthButton: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  monthSelectors: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  week: { flexDirection: 'row', gap: 4 },
  weekday: { flex: 1, textAlign: 'center', paddingVertical: 8, color: colors.white, fontFamily: fontFamily.semibold },
  dayCell: { flex: 1, aspectRatio: 1, borderRadius: 5, alignItems: 'center', justifyContent: 'center' },
  rangeEndpoint: { borderRadius: 5 },
  rangeInterior: { backgroundColor: '#C1AAD6' },
  rangeInteriorNumber: { color: colors.purpleAccentGradientEnd },
  availabilityLegend: { color: colors.white, opacity: 0.75, fontFamily: fontFamily.regular, fontSize: 12, marginTop: spacing.xs },
  dayNumber: { color: colors.white, fontFamily: fontFamily.semibold, fontSize: 15 },
  outsideMonth: { opacity: 0.38 },

  timeCard: {
    borderRadius: 19,
    backgroundColor: colors.cardDarker,
    paddingHorizontal: 14,
    paddingVertical: 18,
    gap: 18,
  },

  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },

  rowLabel: {
    width: 48,
    color: colors.white,
    fontFamily: fontFamily.regular,
    fontSize: 17,
  },

  dateDropdown: {
    flex: 1.25,
  },

  timeDropdown: {
    flex: 1,
  },

  errorText: {
    marginTop: -6,
    marginLeft: 48 + spacing.sm,
    color: colors.red,
    fontFamily: fontFamily.regular,
    fontSize: 13,
  },

  confirmContainer: {
    paddingHorizontal: 13,
    paddingTop: spacing.sm,
    paddingBottom: 40,
    backgroundColor: 'transparent',
  },
});
