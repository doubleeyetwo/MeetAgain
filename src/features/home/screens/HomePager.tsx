import { useCallback, useRef, useState } from 'react';
import {
  Animated, PanResponder, Platform, Pressable, StyleSheet, View,
} from 'react-native';
import { useFocusEffect, useIsFocused } from '@react-navigation/native';
import { NotificationsScreen } from '@/features/notifications/screens/NotificationsScreen';
import { colors, spacing } from '@/theme';
import { HomeScreen } from './HomeScreen';

const pages = ['Home', 'Notifications'] as const;
type Page = 0 | 1;

export function HomePager() {
  const [page, setPage] = useState<Page>(0);
  const [width, setWidth] = useState(0);
  const [visit, setVisit] = useState(0);
  const [openRow, setOpenRow] = useState<string | null>(null);
  const focused = useIsFocused();
  const position = useRef(new Animated.Value(0)).current;

  // Clear a revealed action if the tab loses focus and the demo list unmounts.
  useFocusEffect(useCallback(() => () => setOpenRow(null), []));

  function selectPage(next: Page) {
    if (next === page) return;

    // A new visit remounts the demo list. Home stays mounted and keeps its state.
    if (next === 1) setVisit(previous => previous + 1);
    setOpenRow(null);
    setPage(next);
    Animated.timing(position, {
      toValue: next,
      duration: 220,
      useNativeDriver: Platform.OS !== 'web',
    }).start();
  }

  const pager = PanResponder.create({
    onMoveShouldSetPanResponder: (_, { dx, dy }) => {
      // Bubble so a notification row can handle a swipe to close its action.
      // Direction and axis checks leave vertical scrolling with the page content.
      const distance = page === 0 ? -dx : dx;
      return distance > Math.max(12, Math.abs(dy) * 1.4);
    },
    onPanResponderRelease: (_, { dx, vx }) => {
      const direction = page === 0 ? -1 : 1;
      if (dx * direction > 36 || (dx * direction > 12 && vx * direction > 0.4)) {
        if (openRow) setOpenRow(null);
        else selectPage(page === 0 ? 1 : 0);
      }
    },
  });

  return (
    <View style={[styles.container, page === 1 && styles.notificationsBackground]}>
      <View
        style={styles.viewport}
        onLayout={event => setWidth(event.nativeEvent.layout.width)}
        {...pager.panHandlers}
      >
        <Animated.View style={[styles.track, { transform: [{ translateX: Animated.multiply(position, -width) }] }]}>
          <View
            style={width ? { width } : styles.container}
            pointerEvents={page === 0 ? 'auto' : 'none'}
            aria-hidden={page !== 0}
          >
            <HomeScreen />
          </View>
          {width > 0 && focused && (
            <View style={{ width }} pointerEvents={page === 1 ? 'auto' : 'none'} aria-hidden={page !== 1}>
              <NotificationsScreen key={visit} openRow={openRow} onOpenRowChange={setOpenRow} />
            </View>
          )}
        </Animated.View>
      </View>
      {/* Float the dots above the page and pass touches through outside the buttons. */}
      <View pointerEvents="box-none" style={styles.pagination}>
        {pages.map((label, index) => (
          <Pressable
            key={label}
            accessibilityRole="button"
            accessibilityLabel={`Show ${label}`}
            accessibilityState={{ selected: index === page }}
            onPress={() => selectPage(index === 0 ? 0 : 1)}
            style={styles.dotButton}
          >
            <View style={[styles.dot, index === page && styles.activeDot]} />
          </Pressable>
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.bgEnd },
  notificationsBackground: { backgroundColor: '#15111E' },
  viewport: { flex: 1, overflow: 'hidden' },
  track: { flex: 1, flexDirection: 'row' },
  pagination: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: spacing.xl,
    flexDirection: 'row',
    justifyContent: 'center',
  },
  dotButton: { width: spacing.lg, height: spacing.xl, alignItems: 'center', justifyContent: 'center' },
  dot: { width: 7, height: 7, borderRadius: 4, backgroundColor: '#888888' },
  activeDot: { backgroundColor: '#FFFDEE' },
});
