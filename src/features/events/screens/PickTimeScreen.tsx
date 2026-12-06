import { useCallback, useLayoutEffect, useMemo, useState, useRef, type ComponentRef } from 'react';
import { useFocusEffect } from '@react-navigation/native';
import {
  Animated,
  Easing,
  Platform,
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
import { useSafeAreaInsets } from 'react-native-safe-area-context';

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
import { availabilityWindows, getDayAvailability } from '@/features/events/dayAvailability';
import { AvailabilityIcon } from '@/features/events/components/AvailabilityIcon';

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
  const insets = useSafeAreaInsets();
  const confirmBottomOffset = isEditing ? Math.max(insets.bottom, 24) : 24;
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
  const [isCalendarDragging, setIsCalendarDragging] = useState(false);

  function handleCalendarDragChange(isDragging: boolean) {
    setIsCalendarDragging(isDragging);
  }

  const dateOptions = useMemo(
    () => getDateOptions(range),
    [range]
  );
  const selectableDayKeys = useMemo(
    () => new Set(dateOptions.map((option) => option.value)),
    [dateOptions]
  );

  const error = validateEventTimes(times);

  function applyCalendarDayRange(firstDayKey: string, secondDayKey: string) {
    const [startKey, endKey] = firstDayKey <= secondDayKey
      ? [firstDayKey, secondDayKey]
      : [secondDayKey, firstDayKey];

    setTimes((current) => ({
      start: withDay(current.start, startKey, range),
      end: withDay(current.end, endKey, range),
    }));
  }

  function handleCalendarDayPress(dayKey: string) {
    applyCalendarDayRange(dayKey, dayKey);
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
        contentContainerStyle={[
          styles.content,
          { paddingBottom: confirmBottomOffset + 86 },
        ]}
        showsVerticalScrollIndicator={false}
        scrollEnabled={!isCalendarDragging}
      >
        <EventMonthCalendar
          onRangeCommit={applyCalendarDayRange}
          onDragActiveChange={handleCalendarDragChange}
          startDate={times.start}
          endDate={times.end}
          selectableDayKeys={selectableDayKeys}
          onDayPress={handleCalendarDayPress}
          memberIds={props.mode === 'create' ? props.screen.route.params.selectedMemberIds : (props.screen.route.params.participantIds ?? [])}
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

      <View
        pointerEvents="box-none"
        style={[
          styles.confirmContainer,
          { paddingBottom: confirmBottomOffset },
        ]}
      >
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
const availabilityIconSizes = [11, 19, 14, 11];
const monthOptions = Array.from({ length: 12 }, (_, value) => ({
  value,
  label: new Date(2024, value, 1).toLocaleDateString('en-US', { month: 'long' }),
}));

function EventMonthCalendar({ startDate, endDate, selectableDayKeys, onDayPress, onRangeCommit, onDragActiveChange, memberIds }: {
  onDragActiveChange: (isDragging: boolean) => void;
  startDate: Date;
  endDate: Date;
  selectableDayKeys: ReadonlySet<string>;
  onDayPress: (dayKey: string) => void;
  onRangeCommit: (anchorDayKey: string, hoveredDayKey: string) => void;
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

  function getHoldAnchor(heldDayKey: string): string {
    if (startDayKey >= endDayKey) {
      return heldDayKey;
    }

    if (heldDayKey === startDayKey) {
      return endDayKey;
    }

    if (heldDayKey === endDayKey) {
      return startDayKey;
    }
    return heldDayKey;
  }

  const dateGridRef = useRef<ComponentRef<typeof View>>(null);
  const dateGridBounds = useRef<{
    pageX: number;
    pageY: number;
    width: number;
    height: number;
  } | null>(null);

  const activeDrag = useRef<{
    anchorDayKey: string;
    hoveredDayKey: string;
    hasMoved: boolean;
  } | null>(null);

  const [rangePreview, setRangePreview] = useState<{
    startDayKey: string;
    endDayKey: string;
  } | null>(null);
  const [activeDragDayKey, setActiveDragDayKey] = useState<string | null>(null);
  const [gridWidth, setGridWidth] = useState(0);
  const monthSlideX = useRef(new Animated.Value(0)).current;
  const monthAnimating = useRef(false);
  const swipeStart = useRef<{ x: number; y: number; dx: number; swiping: boolean } | null>(null);

  useLayoutEffect(() => {
    monthSlideX.setValue(0);
    monthAnimating.current = false;
  }, [month, monthSlideX]);

  const displayStartDayKey = rangePreview?.startDayKey ?? startDayKey;
  const displayEndDayKey = rangePreview?.endDayKey ?? endDayKey;

  function measureDateGrid() {
    dateGridRef.current?.measure((_x, _y, width, height, pageX, pageY) => {
      dateGridBounds.current = { pageX, pageY, width, height };
    });
  }

  function updateRangeDrag(dayKey: string) {
    const drag = activeDrag.current;
    if (!drag || !selectableDayKeys.has(dayKey) || dayKey === drag.hoveredDayKey) {
      return;
    }

    activeDrag.current = { ...drag, hoveredDayKey: dayKey, hasMoved: true };
    const [startKey, endKey] = drag.anchorDayKey <= dayKey
      ? [drag.anchorDayKey, dayKey]
      : [dayKey, drag.anchorDayKey];
    setActiveDragDayKey(dayKey);
    setRangePreview({ startDayKey: startKey, endDayKey: endKey });
  }

  function beginRangeDrag(heldDayKey: string) {
    swipeStart.current = null;
    monthSlideX.setValue(0);
    const anchorDayKey = getHoldAnchor(heldDayKey);
    const hoveredDayKey = heldDayKey;
    const [startKey, endKey] = anchorDayKey <= hoveredDayKey
      ? [anchorDayKey, hoveredDayKey]
      : [hoveredDayKey, anchorDayKey];
    activeDrag.current = { anchorDayKey, hoveredDayKey, hasMoved: false };
    setActiveDragDayKey(heldDayKey);
    setRangePreview({ startDayKey: startKey, endDayKey: endKey });
    onDragActiveChange(true);
    measureDateGrid();
  }

  function finishRangeDrag() {
    const drag = activeDrag.current;
    if (!drag) return;

    activeDrag.current = null;
    setActiveDragDayKey(null);
    setRangePreview(null);

    onDragActiveChange(false);

    if (drag.hasMoved === false) return;

    onRangeCommit(drag.anchorDayKey, drag.hoveredDayKey);
  }

  function cancelRangeDrag() {
    if (!activeDrag.current) return;

    activeDrag.current = null;
    setActiveDragDayKey(null);
    setRangePreview(null);
    onDragActiveChange(false);
  }

  const firstYear = Math.min(startDate.getFullYear(), year);
  const lastYear = Math.max(startDate.getFullYear() + 4, year);
  const yearOptions = Array.from({ length: lastYear - firstYear + 1 }, (_, index) => {
    const value = firstYear + index;
    return { value, label: String(value) };
  });
  const leadingDays = (month.getDay() + 6) % 7;
  const daysInMonth = new Date(year, monthIndex + 1, 0).getDate();
  const prevMonth = useMemo(() => new Date(year, monthIndex - 1, 1), [year, monthIndex]);
  const nextMonth = useMemo(() => new Date(year, monthIndex + 1, 1), [year, monthIndex]);

  const computeAvailability = useCallback((targetMonth: Date) => {
    if (!calendars) return [];
    const targetYear = targetMonth.getFullYear();
    const targetMonthIndex = targetMonth.getMonth();
    const count = new Date(targetYear, targetMonthIndex + 1, 0).getDate();
    return Array.from(
      { length: count },
      (_, index) => getDayAvailability(new Date(targetYear, targetMonthIndex, index + 1), calendars),
    );
  }, [calendars]);

  const prevAvailability = useMemo(() => computeAvailability(prevMonth), [computeAvailability, prevMonth]);
  const monthAvailability = useMemo(() => computeAvailability(month), [computeAvailability, month]);
  const nextAvailability = useMemo(() => computeAvailability(nextMonth), [computeAvailability, nextMonth]);
  const hasUnknownCalendars = monthAvailability.some(({ unknown }) => unknown > 0);
  const hasAvailabilityIcons = monthAvailability.some(
    ({ iconWindows }) => iconWindows.length > 0,
  );
  const weekCount = Math.ceil((leadingDays + daysInMonth) / 7);

  function getDayKeyAtPoint(pageX: number, pageY: number): string | null {
    const bounds = dateGridBounds.current;
    if (!bounds) return null;

    const x = pageX - bounds.pageX;
    const y = pageY - bounds.pageY;

    if (x < 0 || y < 0 || x >= bounds.width || y >= bounds.height) {
      return null;
    }

    const gap = 4;
    const cellWidth = (bounds.width - 6 * gap) / 7;
    const cellHeight = (bounds.height - (weekCount - 1) * gap) / weekCount;

    const columnStride = cellWidth + gap;
    const rowStride = cellHeight + gap;
    const column = Math.min(6, Math.max(0, Math.floor(x / columnStride)));
    const week = Math.min(weekCount - 1, Math.max(0, Math.floor(y / rowStride)));

    const dayOfMonth = week * 7 + column - leadingDays + 1;
    if (dayOfMonth < 1 || dayOfMonth > daysInMonth) return null;

    const dayKey = toDayKey(new Date(year, monthIndex, dayOfMonth));
    return selectableDayKeys.has(dayKey) ? dayKey : null;
  }

  const shiftMonth = (offset: number) => {
    if (monthAnimating.current) return;
    const next = new Date(year, monthIndex + offset, 1);
    if (gridWidth <= 0) {
      setMonth(next);
      return;
    }
    monthAnimating.current = true;
    Animated.timing(monthSlideX, {
      toValue: offset > 0 ? -gridWidth : gridWidth,
      duration: 220,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: Platform.OS !== 'web',
    }).start(({ finished }) => {
      if (finished) {
        setMonth(next);
      } else {
        monthAnimating.current = false;
      }
    });
  };

  function renderMonthGrid(
    targetMonth: Date,
    availabilityList: typeof monthAvailability,
    isInteractive: boolean,
  ) {
    const targetYear = targetMonth.getFullYear();
    const targetMonthIndex = targetMonth.getMonth();
    const targetLeadingDays = (targetMonth.getDay() + 6) % 7;
    const targetDaysInMonth = new Date(targetYear, targetMonthIndex + 1, 0).getDate();
    const targetWeekCount = Math.ceil((targetLeadingDays + targetDaysInMonth) / 7);

    return (
      <View
        ref={isInteractive ? dateGridRef : undefined}
        collapsable={false}
        style={styles.dateGrid}
      >
        {Array.from({ length: targetWeekCount }, (_, week) => (
          <View key={week} style={styles.week}>
            {weekdays.map((day, column) => {
              const date = new Date(targetYear, targetMonthIndex, week * 7 + column - targetLeadingDays + 1);
              // Compare local calendar days so clock times do not affect the highlight.
              const dayKey = toDayKey(date);
              const isCurrentMonth = date.getMonth() === targetMonthIndex;
              const isInSelectableRange = isCurrentMonth && selectableDayKeys.has(dayKey);
              const isSelectable = isInteractive && isInSelectableRange;
              const isEndpoint = isCurrentMonth && (dayKey === displayStartDayKey || dayKey === displayEndDayKey);
              const isRangeInterior = isCurrentMonth && displayStartDayKey < dayKey && dayKey < displayEndDayKey;
              const availability = isCurrentMonth ? availabilityList[date.getDate() - 1] : undefined;
              const isHighlighted = isEndpoint || isRangeInterior;
              const iconWindows = isHighlighted ? undefined : availability?.iconWindows;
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
                  // Use onPress for single-day selection, and onLongPress for multi-day selection.
                  delayLongPress={150}
                  onPress={() => onDayPress(dayKey)}
                  onLongPress={() => beginRangeDrag(dayKey)}
                  accessibilityRole={isSelectable ? 'button' : undefined}
                  accessibilityLabel={iconWindows?.length
                    ? `${availabilityLabel}, suggested windows: ${iconWindows.join(', ')}`
                    : availabilityLabel}
                  accessibilityState={isSelectable ? { selected: isHighlighted } : undefined}
                  style={[
                    styles.dayCell,
                    shade && { backgroundColor: colors.freeDay[shade] },
                    isRangeInterior && styles.rangeInterior,
                    isInteractive && activeDragDayKey === dayKey && styles.dayCellDragging,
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
                      !isInSelectableRange && styles.outsideMonth,
                      isRangeInterior && styles.rangeInteriorNumber,
                    ]}
                  >
                    {date.getDate()}
                  </Text>
                  {!!iconWindows?.length && (
                    <View style={styles.availabilityIcons} pointerEvents="none" accessible={false}>
                      {iconWindows.map((window) => (
                        <AvailabilityIcon key={window} window={window} size={availabilityIconSizes[iconWindows.length] ?? 11} />
                      ))}
                    </View>
                  )}
                </Pressable>
              );
            })}
          </View>
        ))}
      </View>
    );
  }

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
      <View
        style={styles.monthViewport}
        onLayout={(event) => setGridWidth(event.nativeEvent.layout.width)}
        onTouchStart={({ nativeEvent }) => {
          swipeStart.current = {
            x: nativeEvent.pageX,
            y: nativeEvent.pageY,
            dx: 0,
            swiping: false,
          };
          onDragActiveChange(true);
          measureDateGrid();
        }}
        onTouchMove={({ nativeEvent }) => {
          if (activeDrag.current) {
            const dayKey = getDayKeyAtPoint(nativeEvent.pageX, nativeEvent.pageY);
            if (dayKey != null) {
              updateRangeDrag(dayKey);
            }
            return;
          }
          const swipe = swipeStart.current;
          if (!swipe || monthAnimating.current || gridWidth <= 0) return;
          const dx = nativeEvent.pageX - swipe.x;
          const dy = nativeEvent.pageY - swipe.y;
          if (swipe.swiping || (Math.abs(dx) > 12 && Math.abs(dx) > Math.abs(dy) * 1.3)) {
            swipe.swiping = true;
            swipe.dx = dx;
            monthSlideX.setValue(Math.max(-gridWidth, Math.min(gridWidth, dx)));
          }
        }}
        onTouchEnd={() => {
          const swipe = swipeStart.current;
          swipeStart.current = null;
          if (activeDrag.current) {
            finishRangeDrag();
          } else if (swipe?.swiping) {
            const threshold = Math.min(60, gridWidth * 0.22);
            if (swipe.dx < -threshold) {
              shiftMonth(1);
            } else if (swipe.dx > threshold) {
              shiftMonth(-1);
            } else {
              Animated.spring(monthSlideX, {
                toValue: 0,
                overshootClamping: true,
                useNativeDriver: Platform.OS !== 'web',
              }).start();
            }
          }
          onDragActiveChange(false);
        }}
        onTouchCancel={() => {
          if (swipeStart.current?.swiping) {
            Animated.spring(monthSlideX, {
              toValue: 0,
              overshootClamping: true,
              useNativeDriver: Platform.OS !== 'web',
            }).start();
          }
          swipeStart.current = null;
          cancelRangeDrag();
          onDragActiveChange(false);
        }}
      >
        <Animated.View
          style={[
            styles.monthTrack,
            gridWidth > 0 && {
              marginLeft: -gridWidth,
              transform: [{ translateX: monthSlideX }],
            },
          ]}
        >
          {gridWidth > 0 ? (
            <>
              <View style={{ width: gridWidth }}>
                {renderMonthGrid(prevMonth, prevAvailability, false)}
              </View>
              <View style={{ width: gridWidth }}>
                {renderMonthGrid(month, monthAvailability, true)}
              </View>
              <View style={{ width: gridWidth }}>
                {renderMonthGrid(nextMonth, nextAvailability, false)}
              </View>
            </>
          ) : (
            <View style={{ flex: 1 }}>
              {renderMonthGrid(month, monthAvailability, true)}
            </View>
          )}
        </Animated.View>
      </View>
      {hasAvailabilityIcons && (
        <View style={styles.iconLegend}>
          {availabilityWindows.map(({ label }) => (
            <View key={label} style={styles.legendEntry}>
              <AvailabilityIcon window={label} size={14} />
              <Text style={styles.legendLabel}>{label}</Text>
            </View>
          ))}
        </View>
      )}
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
  },

  calendarCard: {
    backgroundColor: colors.cardDarker,
    borderRadius: 19,
    paddingHorizontal: 10,
    paddingVertical: 12,
    marginBottom: spacing.md,
    gap: 4,
    overflow: 'hidden',
  },
  monthHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  monthButton: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  monthSelectors: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  monthViewport: { overflow: 'hidden', paddingVertical: 4, marginVertical: -4 },
  monthTrack: { flexDirection: 'row', alignItems: 'flex-start' },
  dateGrid: { gap: 4 },
  week: { flexDirection: 'row', gap: 4 },
  weekday: { flex: 1, textAlign: 'center', paddingVertical: 8, color: colors.white, fontFamily: fontFamily.semibold },
  dayCell: { flex: 1, aspectRatio: 1, borderRadius: 5, alignItems: 'center', justifyContent: 'center' },
  dayCellDragging: {
    transform: [{ scale: 1.14 }],
    zIndex: 10,
    borderWidth: 1.5,
    borderColor: 'rgba(254, 255, 235, 0.9)',
    shadowColor: '#b14cff',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.65,
    shadowRadius: 8,
    elevation: 8,
  },
  availabilityIcons: { flexDirection: 'row', justifyContent: 'center', gap: 1 },
  iconLegend: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', columnGap: spacing.sm, marginTop: spacing.xs },
  legendEntry: { flexDirection: 'row', alignItems: 'center', gap: 3 },
  legendLabel: { color: colors.white, fontFamily: fontFamily.regular, fontSize: 12 },
  rangeEndpoint: { borderRadius: 5 },
  rangeInterior: { backgroundColor: '#C1AAD6' },
  rangeInteriorNumber: { color: colors.purpleAccentGradientEnd },
  availabilityLegend: { color: colors.white, opacity: 0.75, fontFamily: fontFamily.regular, fontSize: 12, marginTop: spacing.xs, textAlign: 'center' },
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
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    paddingHorizontal: 13,
    backgroundColor: 'transparent',
  },
});
