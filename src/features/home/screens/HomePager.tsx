import { type ComponentRef, useCallback, useRef, useState } from 'react';
import {
  NativeScrollEvent,
  NativeSyntheticEvent,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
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
  const [openRow, setOpenRow] = useState<string | null>(null);
  const [meetNowTouched, setMeetNowTouched] = useState(false);
  const [notificationTouched, setNotificationTouched] = useState(false);
  const focused = useIsFocused();
  const scrollViewRef = useRef<ComponentRef<typeof ScrollView>>(null);

  // Clear a revealed action if the tab loses focus and the history screen unmounts.
  useFocusEffect(useCallback(() => () => {
    setOpenRow(null);
    setMeetNowTouched(false);
    setNotificationTouched(false);
  }, []));

  function selectPage(next: Page) {
    if (next === page) return;

    setOpenRow(null);
    setPage(next);
    if (width > 0) {
      scrollViewRef.current?.scrollTo({ x: next * width, animated: true });
    }
  }

  function handleMomentumScrollEnd(event: NativeSyntheticEvent<NativeScrollEvent>) {
    if (width <= 0) return;
    const next: Page = Math.round(event.nativeEvent.contentOffset.x / width) >= 1 ? 1 : 0;
    if (next !== page) {
      setOpenRow(null);
      setPage(next);
    }
  }

  return (
    <View style={[styles.container, page === 1 && styles.notificationsBackground]}>
      <ScrollView
        ref={scrollViewRef}
        horizontal
        pagingEnabled
        bounces={false}
        directionalLockEnabled
        showsHorizontalScrollIndicator={false}
        scrollEnabled={!openRow && !meetNowTouched && !notificationTouched}
        onScrollBeginDrag={() => {
          if (openRow) setOpenRow(null);
        }}
        onMomentumScrollEnd={handleMomentumScrollEnd}
        onScroll={Platform.OS === 'web' ? handleMomentumScrollEnd : undefined}
        scrollEventThrottle={16}
        style={styles.viewport}
        onLayout={event => setWidth(event.nativeEvent.layout.width)}
      >
        <View
          style={width ? { width, flex: 1 } : styles.container}
          pointerEvents={page === 0 ? 'auto' : 'none'}
          aria-hidden={page !== 0}
        >
          <HomeScreen onMeetNowTouchChange={setMeetNowTouched} />
        </View>
        {width > 0 && focused && (
          <View
            style={{ width, flex: 1 }}
            pointerEvents={page === 1 ? 'auto' : 'none'}
            aria-hidden={page !== 1}
          >
            <NotificationsScreen
              active={page === 1}
              openRow={openRow}
              onOpenRowChange={setOpenRow}
              onRowTouchChange={setNotificationTouched}
            />
          </View>
        )}
      </ScrollView>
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
  viewport: { flex: 1 },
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
