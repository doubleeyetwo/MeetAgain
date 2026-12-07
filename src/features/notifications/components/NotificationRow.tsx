import { useEffect, useRef } from 'react';
import { Animated, PanResponder, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { fontFamily, radius, spacing } from '@/theme';
import type { Notification, NotificationCategory } from '../notificationHistory';

const categoryStyle = {
  invitation: { icon: 'mail-outline', background: '#9000DC', foreground: '#EAD0FF' },
  scheduleChange: { icon: 'calendar-outline', background: '#403294', foreground: '#C4B9FF' },
} satisfies Record<NotificationCategory, {
  icon: keyof typeof Ionicons.glyphMap;
  background: string;
  foreground: string;
}>;

export const notificationText = '#FFFDEE';
const actionWidth = 72;

function springTo(offset: Animated.Value, open: boolean) {
  Animated.spring(offset, {
    toValue: open ? -actionWidth : 0,
    overshootClamping: true,
    useNativeDriver: Platform.OS !== 'web',
  }).start();
}

type Props = {
  notification: Notification;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onDismiss: () => Promise<boolean>;
};

export function NotificationRow({ notification, open, onOpenChange, onDismiss }: Props) {
  const offset = useRef(new Animated.Value(0)).current;
  const width = useRef(0);
  const dismissing = useRef(false);
  const mounted = useRef(false);
  const category = categoryStyle[notification.category];

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      offset.stopAnimation();
    };
  }, [offset]);

  useEffect(() => {
    if (!dismissing.current) springTo(offset, open);
  }, [offset, open]);

  function dismiss() {
    if (dismissing.current) return;
    dismissing.current = true;
    Animated.timing(offset, {
      toValue: -Math.max(width.current, actionWidth),
      duration: 180,
      useNativeDriver: Platform.OS !== 'web',
    }).start(async ({ finished }) => {
      if (!finished || !mounted.current) {
        dismissing.current = false;
        return;
      }
      const deleted = await onDismiss();
      dismissing.current = false;
      // If the snapshot did not unmount the row, return it to its closed position.
      if (!deleted && mounted.current) springTo(offset, false);
    });
  }

  function settle(nextOpen: boolean) {
    if (nextOpen !== open) {
      onOpenChange(nextOpen);
      return;
    }
    springTo(offset, open);
  }

  const start = open ? -actionWidth : 0;
  const swipe = PanResponder.create({
    onMoveShouldSetPanResponder: (_, { dx, dy }) => {
      // Closed rows leave right swipes to the pager. Open rows use them to close.
      const distance = open ? Math.abs(dx) : -dx;
      return !dismissing.current && distance > Math.max(10, Math.abs(dy) * 1.4);
    },
    onPanResponderMove: (_, { dx }) => {
      offset.setValue(Math.min(0, Math.max(-width.current, start + dx)));
    },
    onPanResponderRelease: (_, { dx }) => {
      const distance = -(start + dx);
      if (distance >= Math.max(actionWidth + 24, width.current * 0.48)) {
        dismiss();
        return;
      }
      settle(distance >= actionWidth / 2);
    },
    onPanResponderTerminate: () => settle(open),
  });

  return (
    <View style={styles.row} onLayout={event => { width.current = event.nativeEvent.layout.width; }}>
      {/* The colored strip grows with the drag and stays completely offscreen at rest. */}
      <Animated.View
        style={[styles.action, { transform: [{ translateX: offset }] }]}
        pointerEvents={open ? 'auto' : 'none'}
        aria-hidden={!open}
      >
        <Pressable accessibilityRole="button" accessibilityLabel={`Dismiss ${notification.description}`} onPress={dismiss} style={styles.deleteButton}>
          <Ionicons name="trash-outline" size={24} color="#E0C9F5" />
        </Pressable>
      </Animated.View>
      <Animated.View style={[styles.content, { transform: [{ translateX: offset }] }]} {...swipe.panHandlers}>
        <View style={[styles.icon, { backgroundColor: category.background }]}>
          <Ionicons name={category.icon} size={24} color={category.foreground} />
        </View>
        <View style={styles.copy}>
          <Text style={styles.description}>{notification.description}</Text>
          <Text style={styles.timestamp}>{notification.timestamp}</Text>
        </View>
        <Ionicons name="chevron-forward" size={16} color={notificationText} />
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { overflow: 'hidden', borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: '#6734A2' },
  content: { minHeight: 112, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 10, paddingVertical: spacing.md },
  icon: { width: 40, height: 40, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center' },
  copy: { flex: 1, marginLeft: spacing.xl, marginRight: spacing.lg },
  description: { color: notificationText, fontFamily: fontFamily.regular, fontSize: 16, lineHeight: 22 },
  timestamp: { color: notificationText, fontFamily: fontFamily.semibold, fontSize: 14, marginTop: 2 },
  action: { position: 'absolute', top: 0, bottom: 0, left: '100%', width: '100%', backgroundColor: '#49305F' },
  deleteButton: { width: actionWidth, flex: 1, alignItems: 'center', justifyContent: 'center' },
});
