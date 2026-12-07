import { useEffect, useRef } from 'react';
import type { PointerEvent } from 'react';
import { Animated, PanResponder, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import type { ViewProps } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { fontFamily, radius, spacing } from '@/theme';
import type { Notification, NotificationCategory } from '../notificationHistory';

const categoryStyle = {
  invitation: { icon: 'mail-outline', background: '#9000DC', foreground: '#EAD0FF' },
  scheduleChange: { icon: 'calendar-outline', background: '#403294', foreground: '#C4B9FF' },
  event_cancellation: { icon: 'close-circle-outline', background: '#751F35', foreground: '#FFD1DA' },
  event_assignment: { icon: 'checkbox-outline', background: '#65421D', foreground: '#FFD68B' },
  direct_message: { icon: 'chatbubble-outline', background: '#1E486D', foreground: '#B9E0FF' },
  group_message: { icon: 'chatbubbles-outline', background: '#1B545A', foreground: '#A6F2F0' },
  group_poll: { icon: 'stats-chart-outline', background: '#62355C', foreground: '#FAC6F1' },
  group_poll_vote: { icon: 'stats-chart-outline', background: '#62355C', foreground: '#FAC6F1' },
  friend_request: { icon: 'person-add-outline', background: '#3A5630', foreground: '#D3EAA8' },
  friend_accepted: { icon: 'people-outline', background: '#28644E', foreground: '#80E5B0' },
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
  grouped?: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onDismiss: () => Promise<boolean>;
  onOpen?: () => void;
  onTouchChange?: (active: boolean) => void;
};

export function NotificationRow({ notification, grouped, open, onOpenChange, onDismiss, onOpen, onTouchChange }: Props) {
  const offset = useRef(new Animated.Value(0)).current;
  const width = useRef(0);
  const dismissing = useRef(false);
  const dragged = useRef(false);
  const mounted = useRef(false);
  const touching = useRef(false);
  const dismissAtTouch = useRef<Props['onDismiss'] | undefined>(undefined);
  const pointer = useRef<{ id: number; x: number; y: number; horizontal?: boolean } | null>(null);
  const category = categoryStyle[notification.category];

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      offset.stopAnimation();
    };
  }, [offset]);

  useEffect(() => () => {
    if (touching.current) onTouchChange?.(false);
  }, [onTouchChange]);

  function endTouch() {
    if (!touching.current) return;
    touching.current = false;
    onTouchChange?.(false);
  }

  function startTouch() {
    dragged.current = false;
    touching.current = true;
    // Keep the records shown when the swipe began, even if a new one arrives mid-gesture.
    dismissAtTouch.current = onDismiss;
    onTouchChange?.(true);
  }

  useEffect(() => {
    if (!dismissing.current) springTo(offset, open);
  }, [offset, open]);

  function dismiss(dismissRecords: Props['onDismiss']) {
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
      const deleted = await dismissRecords();
      dismissing.current = false;
      // A grouped row can survive a successful delete when a new record arrives.
      if (mounted.current && (!deleted || grouped)) springTo(offset, false);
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
  function moveSwipe(dx: number) {
    offset.setValue(Math.min(0, Math.max(-width.current, start + dx)));
  }

  function finishSwipe(dx: number) {
    const distance = -(start + dx);
    const dismissRecords = dismissAtTouch.current ?? onDismiss;
    dismissAtTouch.current = undefined;
    if (distance >= Math.max(actionWidth + 24, width.current * 0.48)) dismiss(dismissRecords);
    else settle(distance >= actionWidth / 2);
  }

  const swipe = PanResponder.create({
    onStartShouldSetPanResponderCapture: () => {
      dragged.current = false;
      return false;
    },
    onMoveShouldSetPanResponderCapture: (_, { dx, dy }) => {
      if (Math.hypot(dx, dy) > 10) dragged.current = true;
      // Claim horizontal movement over rows in either direction. The pager
      // remains available from the heading, background, and pagination dots.
      return !dismissing.current && Math.abs(dx) > Math.max(10, Math.abs(dy) * 1.4);
    },
    onPanResponderMove: (_, { dx }) => moveSwipe(dx),
    onPanResponderRelease: (_, { dx }) => {
      endTouch();
      finishSwipe(dx);
    },
    onPanResponderTerminate: () => { dismissAtTouch.current = undefined; endTouch(); settle(open); },
  });

  // React Native Web forwards DOM pointer events. Keep the initial press on
  // the button, then capture only horizontal drags so vertical scrolling wins.
  function cancelPointer(event: PointerEvent<HTMLElement>) {
    if (pointer.current?.id !== event.pointerId) return;
    if (pointer.current.horizontal) settle(open);
    dragged.current = true;
    pointer.current = null;
    dismissAtTouch.current = undefined;
    endTouch();
  }

  const webEvents = {
    onPointerDown(event: PointerEvent<HTMLElement>) {
      if (event.button !== 0 || !event.isPrimary || dismissing.current) return;
      pointer.current = { id: event.pointerId, x: event.clientX, y: event.clientY };
      startTouch();
    },
    onPointerMove(event: PointerEvent<HTMLElement>) {
      const tracking = pointer.current;
      if (!tracking || tracking.id !== event.pointerId) return;
      const dx = event.clientX - tracking.x;
      const dy = event.clientY - tracking.y;
      if (tracking.horizontal === undefined && Math.hypot(dx, dy) > 10) {
        dragged.current = true;
        tracking.horizontal = Math.abs(dx) > Math.abs(dy) * 1.4;
        if (tracking.horizontal) event.currentTarget.setPointerCapture(event.pointerId);
      }
      if (tracking.horizontal) moveSwipe(dx);
    },
    onPointerUp(event: PointerEvent<HTMLElement>) {
      const tracking = pointer.current;
      if (!tracking || tracking.id !== event.pointerId) return;
      pointer.current = null;
      endTouch();
      if (tracking.horizontal) finishSwipe(event.clientX - tracking.x);
      else dismissAtTouch.current = undefined;
    },
    onPointerCancel: cancelPointer,
    onLostPointerCapture(event: PointerEvent<HTMLElement>) {
      // Moving implicit touch capture off the nested button also emits this
      // event. Only cancel if the gesture surface itself lost capture.
      if (event.target === event.currentTarget) cancelPointer(event);
    },
    onPointerLeave(event: PointerEvent<HTMLElement>) {
      if (event.pointerType === 'mouse' && !pointer.current?.horizontal) cancelPointer(event);
    },
  };
  const gestureEvents = Platform.OS === 'web' ? webEvents as unknown as ViewProps : {
    onTouchStart: startTouch, onTouchEnd: endTouch, onTouchCancel: endTouch, ...swipe.panHandlers,
  };

  return (
    <View style={styles.row} onLayout={event => { width.current = event.nativeEvent.layout.width; }}>
      {/* The colored strip grows with the drag and stays completely offscreen at rest. */}
      <Animated.View
        style={[styles.action, { transform: [{ translateX: offset }] }]}
        pointerEvents={open ? 'auto' : 'none'}
        aria-hidden={!open}
      >
        <Pressable accessibilityRole="button" accessibilityLabel={`Dismiss ${notification.description}`} onPress={() => dismiss(onDismiss)} style={styles.deleteButton}>
          <Ionicons name="trash-outline" size={24} color={categoryStyle.event_cancellation.foreground} />
        </Pressable>
      </Animated.View>
      <Animated.View
        style={[styles.gestureSurface, { transform: [{ translateX: offset }] }]}
        {...gestureEvents}
      >
        <Pressable
          accessibilityRole={onOpen ? 'button' : undefined}
          disabled={!open && !onOpen}
          onPress={event => {
            // Keyboard clicks have no preceding pointer gesture.
            const keyboardClick = Platform.OS === 'web' && 'detail' in event.nativeEvent && event.nativeEvent.detail === 0;
            if (dismissing.current || (dragged.current && !keyboardClick)) return;
            if (open) onOpenChange(false);
            else onOpen?.();
          }}
          style={styles.content}
        >
          <View style={[styles.icon, { backgroundColor: category.background }]}>
            <Ionicons name={category.icon} size={24} color={category.foreground} />
          </View>
          <View style={styles.copy}>
            <Text style={styles.description}>{notification.description}</Text>
            <Text style={styles.timestamp}>{notification.timestamp}</Text>
          </View>
          {notification.category === 'event_cancellation'
            ? <View style={{ width: 16 }} />
            : <Ionicons name="chevron-forward" size={16} color={notificationText} />}
        </Pressable>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { overflow: 'hidden', borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: '#6734A2' },
  gestureSurface: Platform.select({ web: { touchAction: 'pan-y', flexShrink: 0 }, default: {} }),
  content: { minHeight: 112, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 10, paddingVertical: spacing.md },
  icon: { width: 40, height: 40, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center' },
  copy: { flex: 1, marginLeft: spacing.xl, marginRight: spacing.lg },
  description: { color: notificationText, fontFamily: fontFamily.regular, fontSize: 16, lineHeight: 22 },
  timestamp: { color: notificationText, fontFamily: fontFamily.semibold, fontSize: 14, marginTop: 2 },
  action: { position: 'absolute', top: 0, bottom: 0, left: '100%', width: '100%', backgroundColor: categoryStyle.event_cancellation.background },
  deleteButton: { width: actionWidth, flex: 1, alignItems: 'center', justifyContent: 'center' },
});
