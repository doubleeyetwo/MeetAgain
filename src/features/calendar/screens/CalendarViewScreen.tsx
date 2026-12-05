import { useCallback, useMemo, useState } from 'react';
import { PanResponder, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { colors, spacing, text } from '@/theme';

const visibleEventLanes = [0, 1];

const sampleEvents = [
  { title: 'Sample event', start: new Date(2026, 11, 4), end: new Date(2026, 11, 8), color: colors.primaryAccent },
  { title: 'Saturday event', start: new Date(2026, 11, 5), end: new Date(2026, 11, 5), color: colors.linkAccent },
  { title: 'Saturday lunch', start: new Date(2026, 11, 5), end: new Date(2026, 11, 5), color: colors.linkAccent },
  { title: 'Weekend trip', start: new Date(2026, 11, 5), end: new Date(2026, 11, 6), color: colors.primaryAccent },
];

function getWeekEventLanes(week: Date[]) {
  const segments = sampleEvents.flatMap((event) => {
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

function countHiddenEvents(week: Date[], segments: ReturnType<typeof getWeekEventLanes>) {
  const hiddenSegments = segments.filter((segment) => segment.lane >= visibleEventLanes.length);
  return week.map((_, column) => hiddenSegments.filter(({ startColumn, span }) => (
    column >= startColumn && column < startColumn + span
  )).length);
}

function offsetDate(date: Date, days: number) {
  const result = new Date(date);
  result.setDate(result.getDate() + days);
  return result;
}

function formatDateInput(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

export function CalendarViewScreen() {
  const { top } = useSafeAreaInsets();
  const today = formatDateInput(new Date());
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
  const leadingDays = (visibleMonth.getDay() + 6) % 7; // Calendar day offset
  const firstVisibleDay = offsetDate(visibleMonth, -leadingDays);
  // Keep the grid height consistent across months.
  const weeks = Array.from({ length: 6 }, (_, weekIndex) => {
    return Array.from({ length: 7 }, (_, dayIndex) => {
      const dayOffset = weekIndex * 7 + dayIndex;
      return offsetDate(firstVisibleDay, dayOffset);
    });
  });
  return (
    <View style={[styles.container, { paddingTop: top + spacing.lg }]} {...swipeResponder.panHandlers}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Previous month"
          onPress={() => shiftMonth(-1)}
        >
          <Text style={{ color: colors.white }}>‹</Text>
        </Pressable>

        <Text style={styles.title}>
          {visibleMonth.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}
        </Text>

        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Next month"
          onPress={() => shiftMonth(1)}
        >
          <Text style={{ color: colors.white }}>›</Text>
        </Pressable>
      </View>
      <View style={styles.weekdayRow}>
        {['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'].map((label) => (
          <View key={label} style={{ flex: 1 }}>
            <Text style={{ color: colors.white, textAlign: 'center' }}>{label}</Text>
          </View>
        ))}
      </View>
      {weeks.map((week) => {
        const segments = getWeekEventLanes(week);
        const hiddenCounts = countHiddenEvents(week, segments);

        return (
          <View key={formatDateInput(week[0])} style={styles.calendarWeek}>
            <View style={{ flexDirection: 'row' }}>
              {week.map((date) => {
            const isToday = formatDateInput(date) === today;
            const isInVisibleMonth = date.getMonth() === visibleMonth.getMonth();

            return (
              <View key={formatDateInput(date)} style={{ flex: 1 }}>
                <Text
                  style={{
                    color: colors.white,
                    textAlign: 'center',
                    opacity: isInVisibleMonth ? 1 : 0.4,
                    backgroundColor: isToday ? colors.primaryAccent : null,
                    borderRadius: 8
                  }}
                >
                  {date.getDate()}
                </Text>
              </View>
            );
          })}
            </View>
            <View style={styles.eventRows}>
              {visibleEventLanes.map((lane) => (
                <View key={lane} style={styles.eventRow}>
                  {segments.filter((segment) => segment.lane === lane).map((segment) => (
                    <View
                      key={segment.title}
                      style={[styles.eventBar, {
                        left: `${segment.startColumn * 100 / 7}%`,
                        width: `${segment.span * 100 / 7}%`,
                        backgroundColor: segment.color,
                      }]}
                    >
                      <Text numberOfLines={1} style={{ color: colors.white }}>
                        {segment.title}
                      </Text>
                    </View>
                  ))}
                </View>
              ))}
            </View>
            {hiddenCounts.some((count) => count > 0) && (
              <View style={styles.overflowRow}>
                {hiddenCounts.map((count, column) => (
                  <View key={formatDateInput(week[column])} style={styles.overflowCell}>
                    {count > 0 && <Text style={styles.overflowText}>+{count} more</Text>}
                  </View>
                ))}
              </View>
            )}
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  weekdayRow: { flexDirection: 'row', width: '100%', marginBottom: spacing.sm },
  // Share the remaining screen height across all six weeks.
  calendarWeek: { flexGrow: 1, width: '100%', paddingBottom: spacing.sm },
  eventRows: { marginTop: spacing.xs },
  // Reserve both sample lanes in every week to keep the date rows aligned.
  eventRow: { height: spacing.lg },
  eventBar: { position: 'absolute', borderRadius: 8, paddingHorizontal: spacing.xs },
  overflowRow: { flexDirection: 'row' },
  overflowCell: { flex: 1 },
  overflowText: { color: colors.white, fontSize: 11, textAlign: 'center' },
  container: { flex: 1, backgroundColor: colors.bg, padding: spacing.lg },
  title: { ...text.title, color: colors.white, marginBottom: spacing.xs },
});
