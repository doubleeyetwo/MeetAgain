import { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { doc, getDoc, getDocFromServer } from 'firebase/firestore';
import { auth, db } from '@/config/firebase';
import { collections } from '@/data/firestorePaths';
import { useAuth } from '@/features/auth/AuthContext';
import type { AppStackParamList } from '@/navigation/types';
import { colors, spacing, text } from '@/theme';
import { NotificationRow, notificationText } from '../components/NotificationRow';
import { formatEventChangeNotification, formatFriendRequestBody } from '../eventChangeNotification';
import { deleteNotificationsFromHistory, describeGroupedNotification, groupNotificationHistory, subscribeToNotificationHistory } from '../notificationHistory';
import type { HistoryTarget, Notification } from '../notificationHistory';
import { openNotificationRoute } from '../notificationNavigation';

type Props = {
  active: boolean;
  openRow: string | null;
  onOpenRowChange: (id: string | null) => void;
  onRowTouchChange: (active: boolean) => void;
};

type History =
  | { status: 'loading' | 'error' }
  | { status: 'ready'; notifications: Notification[] };

const emptyHistory: Notification[] = [];

export function NotificationsScreen(props: Props) {
  const { user, loading } = useAuth();
  const uid = loading ? undefined : user?.uid;

  // Remount the history on account changes so the previous account's rows are
  // gone on the first render, before any listener cleanup or new snapshot.
  return <NotificationHistoryView key={uid ?? ''} uid={uid} authLoading={loading} {...props} />;
}

function NotificationHistoryView({ uid, authLoading, active, openRow, onOpenRowChange, onRowTouchChange }: Props & {
  uid?: string;
  authLoading: boolean;
}) {
  const [history, setHistory] = useState<History>({ status: 'loading' });
  const [dismissError, setDismissError] = useState(false);
  const [openError, setOpenError] = useState(false);
  const [senderNames, setSenderNames] = useState<Record<string, string>>({});
  const [groupLabels, setGroupLabels] = useState<Record<string, string>>({});
  const [assignmentEvents, setAssignmentEvents] = useState<Record<string, { title?: string; creatorId?: string }>>({});
  const lookedUp = useRef(new Set<string>());
  const lookedUpEvents = useRef(new Set<string>());
  const lookedUpGroups = useRef(new Set<string>());
  const openAttempt = useRef(0);
  const navigation = useNavigation<NativeStackNavigationProp<AppStackParamList>>();
  const notifications = history.status === 'ready' ? history.notifications : emptyHistory;
  const rows = useMemo(() => groupNotificationHistory(notifications), [notifications]);

  useEffect(() => {
    for (const { senderId: recordedSender, target, assignmentType } of notifications) {
      // The assignment write rule requires the event creator to be the assigner.
      const creatorId = assignmentType && target?.kind === 'event' ? assignmentEvents[target.eventId]?.creatorId : undefined;
      const senderId = recordedSender ?? creatorId;
      if (!senderId || lookedUp.current.has(senderId)) continue;
      lookedUp.current.add(senderId);
      void getDoc(doc(db, collections.publicProfiles, senderId)).then(snapshot => {
        const profile = snapshot.data();
        const name = [profile?.displayName, profile?.username].find(value => typeof value === 'string' && value.trim());
        if (typeof name === 'string') setSenderNames(previous => ({ ...previous, [senderId]: name.trim() }));
      }).catch(() => { lookedUp.current.delete(senderId); });
    }
  }, [notifications, assignmentEvents]);

  useEffect(() => {
    if (!active) openAttempt.current++;
  }, [active]);

  useEffect(() => {
    if (!uid) return;
    const unsubscribe = subscribeToNotificationHistory(
      db,
      uid,
      notifications => setHistory({ status: 'ready', notifications }),
      () => setHistory({ status: 'error' }),
    );
    return () => {
      unsubscribe();
      openAttempt.current++;
      onOpenRowChange(null);
    };
  }, [uid, onOpenRowChange]);

  useEffect(() => {
    if (!uid) return;
    for (const { assignmentType, target } of notifications) {
      if (!assignmentType || target?.kind !== 'event' || lookedUpEvents.current.has(target.eventId)) continue;
      const { eventId } = target;
      lookedUpEvents.current.add(eventId);
      // Use a server read so cached event details cannot bypass the current read permissions.
      void getDocFromServer(doc(db, collections.events, eventId)).then(snapshot => {
        if (auth.currentUser?.uid !== uid) return;
        const event = snapshot.data();
        if (!event) return;
        const title = typeof event.title === 'string' ? event.title.trim() : undefined;
        const creatorId = typeof event.creatorId === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(event.creatorId)
          ? event.creatorId : undefined;
        setAssignmentEvents(previous => ({ ...previous, [eventId]: { title, creatorId } }));
      }).catch(() => { lookedUpEvents.current.delete(eventId); });
    }
  }, [notifications, uid]);

  useEffect(() => {
    if (!uid) return;
    for (const { id, target, records, pollId } of rows) {
      if (!records || target?.kind !== 'group_message' || lookedUpGroups.current.has(id)) continue;
      lookedUpGroups.current.add(id);
      const group = doc(db, 'groups', target.conversationId);
      const source = pollId ? doc(group, 'polls', pollId) : group;
      void getDocFromServer(source).then(snapshot => {
        if (auth.currentUser?.uid !== uid) return;
        const data = snapshot.data();
        const label = pollId ? data?.question : data?.name;
        if (typeof label === 'string' && label.trim()) setGroupLabels(previous => ({ ...previous, [id]: label.trim() }));
      }).catch(() => { lookedUpGroups.current.delete(id); });
    }
  }, [rows, uid]);

  async function dismiss(ids: readonly string[]): Promise<boolean> {
    onOpenRowChange(null);
    setDismissError(false);
    try {
      // The snapshot removes the pending deletion and restores it if Firestore rejects it.
      await deleteNotificationsFromHistory(db, ids);
      return true;
    } catch {
      setDismissError(true);
      return false;
    }
  }

  async function openTarget(target: HistoryTarget) {
    if (!active) return;
    const attempt = ++openAttempt.current;
    const stillOpening = () => openAttempt.current === attempt
      && auth.currentUser?.uid === uid && navigation.isFocused();
    setOpenError(false);
    // History lives inside the Home tab. Dispatch through the owning stack so
    // EventDetails and nested sibling-tab destinations use the same route as pushes.
    const navigate = (navigation.getParent<NativeStackNavigationProp<AppStackParamList>>() ?? navigation).navigate;
    if (target.kind === 'event' || target.kind === 'friend_request') {
      openNotificationRoute(navigate, target);
      return;
    }

    try {
      const direct = target.kind === 'direct_message';
      const snapshot = await getDocFromServer(doc(db, direct ? 'directConversations' : 'groups', target.conversationId));
      const data = snapshot.data();
      const memberIds = Array.isArray(data?.memberIds)
        ? data.memberIds.filter((id): id is string => typeof id === 'string')
        : [];
      if (!uid || !memberIds.includes(uid)) throw new Error('Conversation unavailable');
      if (direct) {
        const otherUid = memberIds.find(id => id !== uid);
        const profile = typeof otherUid === 'string'
          ? await getDoc(doc(db, collections.publicProfiles, otherUid)).catch(() => undefined)
          : undefined;
        if (!stillOpening()) return;
        const name = profile?.data();
        const title = [name?.displayName, name?.username].find(value => typeof value === 'string' && value.trim()) ?? 'Chat';
        openNotificationRoute(navigate, {
          kind: 'direct_message', directConversationId: target.conversationId, memberIds,
          title,
        });
      } else {
        if (data?.deleting) throw new Error('Conversation unavailable');
        if (!stillOpening()) return;
        openNotificationRoute(navigate, {
          kind: 'group_message', groupId: target.conversationId, memberIds,
          title: typeof data?.name === 'string' && data.name.trim() ? data.name : 'Group',
        });
      }
    } catch {
      if (stillOpening()) setOpenError(true);
    }
  }

  return (
    <LinearGradient colors={['#15111E', colors.bgEnd]} style={styles.screen}>
      <SafeAreaView edges={['top', 'left', 'right']} style={styles.screen}>
        <Text accessibilityRole="header" style={styles.title}>Notifications</Text>
        {dismissError && (
          <Text accessibilityRole="alert" style={styles.dismissError}>Couldn’t dismiss the notification. Try again.</Text>
        )}
        {openError && (
          <Text accessibilityRole="alert" style={styles.dismissError}>This conversation couldn’t be opened.</Text>
        )}
        {authLoading || (uid && history.status === 'loading') ? (
          <View style={styles.empty}>
            <ActivityIndicator accessibilityLabel="Loading notifications" color={notificationText} />
          </View>
        ) : uid && history.status === 'error' ? (
          <View style={styles.empty}>
            <Text accessibilityRole="alert" style={styles.emptyTitle}>Couldn’t load notifications</Text>
            <Text style={styles.emptySubtitle}>Leave the Home tab and return to try again.</Text>
          </View>
        ) : rows.length ? (
          <ScrollView contentContainerStyle={styles.list}>
            {rows.map(notification => {
              const { target, records } = notification;
              const sender = notification.senderId && senderNames[notification.senderId];
              let description = notification.description;
              if (records) {
                description = describeGroupedNotification(notification, senderNames, groupLabels[notification.id]);
              } else if (notification.assignmentType) {
                const event = target?.kind === 'event' ? assignmentEvents[target.eventId] : undefined;
                const assigner = sender || (event?.creatorId && senderNames[event.creatorId]);
                const entry = notification.assignmentType === 'task' ? 'a task' : 'an item';
                const eventName = event?.title ? ` for ${event.title}` : '';
                description = `${assigner ? `${assigner} assigned you` : 'You were assigned'} ${entry}${eventName}.`;
              } else if (sender && notification.eventChange) {
                description = formatEventChangeNotification({ ...notification.eventChange, editorName: sender }).body;
              } else if (sender && notification.category === 'friend_request') {
                description = formatFriendRequestBody(sender);
              } else if (sender && notification.category === 'group_poll') {
                description = `${sender} started a new poll. Go vote!`;
              } else if (sender && (notification.category === 'direct_message' || notification.category === 'group_message')) {
                description = `${sender} sent you a message.`;
              }
              return <NotificationRow
                key={notification.id}
                notification={description === notification.description ? notification : { ...notification, description }}
                grouped={Boolean(records)}
                open={openRow === notification.id}
                onOpenChange={open => onOpenRowChange(open ? notification.id : null)}
                onDismiss={() => dismiss(records ? records.map(record => record.id) : [notification.id])}
                onOpen={target ? () => void openTarget(target) : undefined}
                onTouchChange={onRowTouchChange}
              />;
            })}
          </ScrollView>
        ) : (
          <View style={styles.empty}>
            <Ionicons name="notifications-outline" size={72} color="#A28ABF" />
            <Text style={styles.emptyTitle}>No notifications</Text>
            <Text style={styles.emptySubtitle}>You're all caught up!</Text>
          </View>
        )}
      </SafeAreaView>
    </LinearGradient>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  title: {
    ...text.title,
    color: notificationText,
    textAlign: 'center',
    marginTop: spacing.lg,
    marginBottom: spacing.sm,
  },
  list: { paddingHorizontal: spacing.lg },
  dismissError: { ...text.body, color: notificationText, textAlign: 'center', marginHorizontal: spacing.lg, marginBottom: spacing.sm },
  empty: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: spacing.lg },
  emptyTitle: { ...text.header, color: notificationText, marginTop: spacing.md },
  emptySubtitle: { ...text.body, color: '#A49BAA', marginTop: spacing.xs },
});
