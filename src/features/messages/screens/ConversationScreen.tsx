import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Animated, Easing, FlatList, Image, Keyboard, Modal, Platform, Pressable, StyleSheet, Text, View, TextInput } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import type { BottomTabNavigationProp } from '@react-navigation/bottom-tabs';
import { NativeStackScreenProps, type NativeStackNavigationProp } from '@react-navigation/native-stack';
import { doc, getDoc, collection, onSnapshot, query, where, } from 'firebase/firestore';
import { db } from '@/config/firebase';
import { collections } from '@/data/firestorePaths';
import { useAuth } from '@/features/auth/AuthContext';
import { pickChatPhotoFromLibrary } from '@/features/auth/profilePhoto';
import { colors, gradientDirection, gradients, spacing, text } from '@/theme';
import { MessagesStackParamList, type AppStackParamList, type MainTabParamList } from '@/navigation/types';
import { PublicProfile } from '@/types/models';
import {
  sendGroupMessage,
  sendGroupPhoto,
  watchGroupMessages,
  type GroupMessage,
  type GroupPollMessage,
} from '../messages';
import { sendGroupPoll } from '../polls';
import { PollCreationModal } from '../PollCreationModal';
import { PollMessageCard } from '../PollMessageCard';
import { PollVotingModal } from '../PollVotingModal';
import { sendDirectMessage, watchDirectMessages } from '../directMessages';
import { watchGroup } from '../groups';
import {
  watchDirectFriendship,
} from '@/features/messages/directConversations';
import { EventChatCard } from '../EventChatCard';


type Props = NativeStackScreenProps<MessagesStackParamList, 'Conversation'>;
type Attachment = { uri: string; dataUrl: string };

export function ConversationScreen({ navigation, route }: Props) {
  const { user } = useAuth();
  const { kind, title, memberIds } = route.params;
  // Check whether we have a group chat for direct message
  const groupId = route.params.kind === 'group' ? route.params.groupId : undefined;
  const directConversationId = route.params.kind === 'friend' ? route.params.directConversationId : undefined;
  // Find the participant whose UID differs from the signed-in user's
  const otherUid = memberIds.find((uid) => uid !== user?.uid);
  const [profiles, setProfiles] = useState<Record<string, PublicProfile>>({});
  const [sendError, setSendError] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [picking, setPicking] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [attachment, setAttachment] = useState<Attachment | null>(null);
  const [fullscreenPhoto, setFullscreenPhoto] = useState<string | null>(null);
  const insets = useSafeAreaInsets();
  const keyboardTranslateY = useRef(new Animated.Value(0)).current;
  const sendLock = useRef(false);
  const pickLock = useRef(false);
  const groupRedirecting = useRef(false);
  const active = useRef(true);
  const conversationKey = `${kind}:${groupId ?? directConversationId ?? ''}:${user?.uid ?? ''}`;
  const currentConversation = useRef(conversationKey);
  currentConversation.current = conversationKey;
  const [messages, setMessages] = useState<GroupMessage[]>([]);
  const [messagesLoading, setMessagesLoading] = useState(false);
  const [messagesError, setMessagesError] = useState<string | null>(null);
  const [pollOpen, setPollOpen] = useState(false);
  const [votingPoll, setVotingPoll] = useState<GroupPollMessage | null>(null);
  const canPostToGroup = kind === 'group' && !!groupId;
  const [groupAccess, setGroupAccess] = useState<
    | { key: string; state: 'checking' | 'cleanup' | 'unavailable' }
    | { key: string; state: 'ready'; memberIds: string[]; photoUri?: string }
  >({ key: conversationKey, state: 'checking' });
  const groupReady = kind !== 'group' || (groupAccess.key === conversationKey && groupAccess.state === 'ready');

  useEffect(() => {
    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const keyboardEasing = Easing.bezier(0.38, 0.7, 0.125, 1);

    const showSub = Keyboard.addListener(showEvent, (event) => {
      const offset = Math.max(0, event.endCoordinates.height - insets.bottom);
      Animated.timing(keyboardTranslateY, {
        toValue: -offset,
        duration: event.duration && event.duration > 0 ? event.duration : 250,
        easing: keyboardEasing,
        useNativeDriver: Platform.OS !== 'web',
      }).start();
    });

    const hideSub = Keyboard.addListener(hideEvent, (event) => {
      Animated.timing(keyboardTranslateY, {
        toValue: 0,
        duration: event.duration && event.duration > 0 ? event.duration : 250,
        easing: keyboardEasing,
        useNativeDriver: Platform.OS !== 'web',
      }).start();
    });

    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, [insets.bottom, keyboardTranslateY]);
  const [groupEvents, setGroupEvents] = useState<
  {
    creatorId: string;
    id: string;
    title: string;
    category?: string;
    startAt: Date;
    endAt: Date;
    location?: string;
    photoURL?: string | null;
    createdAtMs: number | null
  }[]
>([]);

useEffect(() => {
  const eventConversationId = kind === 'group' ? groupId : directConversationId;
  const conversationField = kind === 'group' ? 'groupId' : 'directConversationId';
  if (!eventConversationId || !user) {
    setGroupEvents([]);
    return;
  }

  const eventsQuery = query(
    collection(db, 'events'),
    where(conversationField, '==', eventConversationId),
    where('participantIds', 'array-contains', user.uid)
  );

  return onSnapshot(
    eventsQuery,
    (snapshot) => {
      setGroupEvents(
        snapshot.docs.map((eventDoc) => {
          const data = eventDoc.data();

          return {
            creatorId: data.creatorId,
            id: eventDoc.id,
            title: data.title,
            category: typeof data.category === 'string' ? data.category : 'Other',
            startAt: data.startAt.toDate(),
            endAt: data.endAt.toDate(),
            createdAtMs: data.createdAt?.toMillis() ?? null,
            location: data.location,
            photoURL: data.photoURL,
          };
        })
      );
    },
    (error) => {
      console.error('Unable to load group events:', error);
      setGroupEvents([]);
    }
  );
}, [kind, groupId, directConversationId, user?.uid]);

  useEffect(() => {
    if (kind !== 'group' || !groupId || !user) return;
    const key = conversationKey;
    let subscribed = true;
    groupRedirecting.current = false;
    setGroupAccess({ key, state: 'checking' });
    const redirect = (state: 'cleanup' | 'unavailable') => {
      if (!subscribed) return;
      setGroupAccess({ key, state });
      setPollOpen(false);
      setVotingPoll(null);
      setMenuOpen(false);
      if (navigation.isFocused() && !groupRedirecting.current) {
        groupRedirecting.current = true;
        if (state === 'cleanup') navigation.replace('GroupSettings', { groupId });
        else navigation.popToTop();
      }
    };
    const unsubscribe = watchGroup(groupId, (nextGroup) => {
      if (!subscribed) return;
      if (!nextGroup || !nextGroup.memberIds.includes(user.uid)) redirect('unavailable');
      else if (nextGroup.deleting) redirect(nextGroup.createdBy === user.uid ? 'cleanup' : 'unavailable');
      else {
        setGroupAccess({
          key,
          state: 'ready',
          memberIds: nextGroup.memberIds,
          photoUri: nextGroup.photoDataUrl,
        });
      }
    }, () => redirect('unavailable'));
    return () => { subscribed = false; unsubscribe(); };
  }, [kind, groupId, user?.uid, conversationKey, navigation]);

  useEffect(() => navigation.addListener('focus', () => {
    if (kind === 'group' && groupId && groupAccess.key === conversationKey
      && (groupAccess.state === 'cleanup' || groupAccess.state === 'unavailable')
      && !groupRedirecting.current) {
      groupRedirecting.current = true;
      if (groupAccess.state === 'cleanup') navigation.replace('GroupSettings', { groupId });
      else navigation.popToTop();
    }
  }), [kind, groupId, groupAccess, conversationKey, navigation]);

  useEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);

  useEffect(() => {
    setDraft('');
    setAttachment(null);
    setMenuOpen(false);
    setFullscreenPhoto(null);
    setVotingPoll(null);
    setSendError(null);
  }, [conversationKey]);
  const [friendshipAccepted, setFriendshipAccepted] = useState(false);
  const [friendshipLoading, setFriendshipLoading] = useState(true);
  const [friendshipError, setFriendshipError] = useState<string | null>(null);

  // Block direct-message composition until friendship is confirmed without errors.
  const directComposerDisabled =
    kind === 'friend' &&
    (friendshipLoading || friendshipError !== null || !friendshipAccepted);

  // Also block composition while signed out or while a message write is pending.
  const composerDisabled = !user || sending || directComposerDisabled || !groupReady;

  // Sort and deduplicate sender IDs so new messages from the same senders reuse the profiles.
  const profileIdsKey = JSON.stringify([...new Set([
  ...messages.map((message) => message.senderId),
  ...groupEvents.map((event) => event.creatorId),
])].sort());
  useEffect(() => {
    let active = true;
    if (!user) { setProfiles({}); return; }
    const senderIds: string[] = JSON.parse(profileIdsKey);
    void Promise.all(senderIds.map(async (uid) => {
      try {
        const snapshot = await getDoc(doc(db, collections.publicProfiles, uid));
        return snapshot.exists() ? [uid, { id: snapshot.id, ...snapshot.data() } as PublicProfile] as const : null;
      } catch {
        return null;
      }
    })).then((entries) => {
      // A profile request from a previous conversation may finish after navigation.
      if (!active) return;
      setProfiles(Object.fromEntries(entries.filter((entry): entry is readonly [string, PublicProfile] => entry !== null)));
    });
    return () => { active = false; };
  }, [profileIdsKey, conversationKey, user?.uid]);

  useEffect(() => {
    setMessages([]);
    setMessagesError(null);
    setMessagesLoading(false);

    // Check if user
    if (!user) return;

    // Select the conversation ID and listener based on the route kind.
    let conversationId: string;
    let watchMessages: typeof watchGroupMessages;

    if (kind === 'friend') {
      if (!directConversationId) return;
      conversationId = directConversationId;
      watchMessages = watchDirectMessages;
    } else {
      if (!groupId) return;
      conversationId = groupId;
      watchMessages = watchGroupMessages;
    }

    setMessagesLoading(true);

    let active = true;

    const unsubscribe = watchMessages(
      conversationId,
      (nextMessages) => {
        if (!active) return;
        setMessages(nextMessages);
        setMessagesLoading(false);
      },
      (error) => {
        if (!active) return;

        setMessagesError(error.message);
        setMessagesLoading(false);
      },
    );

    return () => {
      active = false;
      unsubscribe();
    };
  }, [groupId, directConversationId, kind, user?.uid]);

  useEffect(() => {
    setFriendshipAccepted(false);
    setFriendshipLoading(true);
    setFriendshipError(null);

    if (kind !== 'friend' || !user || !otherUid) {
      setFriendshipLoading(false);
      return;
    }

    let active = true;

    const unsubscribe = watchDirectFriendship(
      user.uid,
      otherUid,
      (accepted) => {
        if (!active) return;
        // Store acceptance and finish loading
        setFriendshipAccepted(accepted);
        setFriendshipLoading(false);
      },
      (error) => {
        if (!active) return;
        setFriendshipAccepted(false);
        setFriendshipError(error.message);
        setFriendshipLoading(false);
      },
    );
    // Stop this listener and ignore late callbacks when the pair changes.
    return () => {
      active = false;
      unsubscribe();
    };
  }, [kind, user?.uid, otherUid]);

  async function handlePickPhoto() {
    if (composerDisabled || pickLock.current || sendLock.current) return;
    pickLock.current = true;
    const startedIn = currentConversation.current;
    setMenuOpen(false);
    setPicking(true);
    setSendError(null);
    try {
      const result = await pickChatPhotoFromLibrary();
      // Do not attach a late picker result to a different conversation.
      if (active.current && currentConversation.current === startedIn) {
        if (result.error) setSendError(result.error);
        else if (result.photo) setAttachment({ uri: result.photo.uri, dataUrl: result.photo.dataUrl });
      }
    } finally {
      pickLock.current = false;
      if (active.current) setPicking(false);
    }
  }

  async function handleSend() {
    // Ignore another send while the current write is pending.
    if (sendLock.current || pickLock.current) return;

    setSendError(null);

    if (!user) {
      setSendError('Sign in before sending a message.');
      return;
    }

    if (directComposerDisabled) {
      setSendError(
        friendshipLoading
          ? 'Checking friendship status...'
          : friendshipError !== null
            ? 'Could not verify friendship. Please reopen the conversation.'
            : 'You must be friends to send messages.',
      );
      return;
    }
    if (!groupReady) {
      setSendError('This group is unavailable.');
      return;
    }

    sendLock.current = true;
    const startedIn = currentConversation.current;
    setSending(true);

    try {
      // Select the sending service while sharing draft and error handling.
      if (kind === 'friend') {
        if (!directConversationId) {
          throw new Error('The direct conversation could not be found.');
        }

        await sendDirectMessage(directConversationId, user.uid, draft, attachment?.dataUrl);
      } else {
        if (!groupId) {
          throw new Error('The group could not be found.');
        }

        if (attachment) await sendGroupPhoto(groupId, user.uid, attachment.dataUrl, draft);
        else await sendGroupMessage(groupId, user.uid, draft);
      }

      // Clear the draft only after the write succeeds.
      if (active.current && currentConversation.current === startedIn) {
        setDraft('');
        setAttachment(null);
        setMenuOpen(false);
      }
    }
    catch (error) {
      // Preserve the draft so the user can correct it or retry.
      if (active.current && currentConversation.current === startedIn) setSendError(
        error instanceof Error ? error.message : 'Could not send your message.',
      );
    }
    finally {
      // Restore the input and button after either success or failure.
      sendLock.current = false;
      if (active.current) setSending(false);
    }
  }

  function openPollCreation() {
    setMenuOpen(false);
    setPollOpen(true);
  }

  async function handlePostPoll(question: string, options: string[], durationHours: number) {
    // PollCreationModal shows a thrown error and keeps the entered text.
    if (!user) throw new Error('Sign in before posting a poll.');
    if (!canPostToGroup) throw new Error('Polls are only available in group chats.');
    if (!groupReady) throw new Error('This group is unavailable.');
    await sendGroupPoll(groupId!, user.uid, question, options, durationHours);
  }

  const activeGroup = groupReady && groupAccess.state === 'ready' ? groupAccess : null;
  const groupPhotoUri = activeGroup?.photoUri;
  const openGroupCalendar = () => {
    if (!user || !activeGroup) return;
    navigation.getParent<BottomTabNavigationProp<MainTabParamList>>()?.navigate('Calendar', {
      screen: 'CalendarHome',
      pop: true,
      params: { memberIds: activeGroup.memberIds.filter((uid) => uid !== user.uid) },
    });
  };
  const timeline = [
    ...messages.map((message) => ({
      kind: 'message' as const,
      key: `message:${message.id}`,
      createdAtMs: message.createdAt?.toMillis() ?? null,
      message,
    })),
    ...groupEvents.map((event) => ({
      kind: 'event' as const,
      key: `event:${event.id}`,
      createdAtMs: event.createdAtMs,
      event,
    })),
  ].sort((left, right) => {
    const leftTime = left.createdAtMs ?? Number.POSITIVE_INFINITY;
    const rightTime = right.createdAtMs ?? Number.POSITIVE_INFINITY;

    if (leftTime === rightTime) return 0;
    return leftTime > rightTime ? -1 : 1;
  });

  // Sort newest first. Decide where rows with a null timestamp should go.
  return (
    <LinearGradient colors={gradients.background} {...gradientDirection.vertical} style={styles.root}>
      <SafeAreaView style={styles.root} edges={['top', 'left', 'right', 'bottom']}>
        <View style={styles.header}>
          <Pressable accessibilityRole="button" accessibilityLabel="Go back to messages" hitSlop={12}
          onPress={() => (navigation.canGoBack() ? navigation.popToTop() : navigation.navigate('MessageList'))}
          style={styles.side}>
            <Ionicons name="chevron-back" size={25} color={colors.white} />
          </Pressable>
          {groupId ? (
            <Pressable
              style={styles.groupHeaderButton}
              accessibilityRole="button"
              accessibilityLabel="Open group overview"
              disabled={!groupReady}
              onPress={() => navigation.navigate('GroupOverview', { groupId })}
            >
              {groupPhotoUri ? (
                <Image source={{ uri: groupPhotoUri }} style={styles.groupHeaderAvatar} />
              ) : (
                <View style={[styles.groupHeaderAvatar, styles.avatarFallback]}>
                  <Ionicons name="people" size={16} color={colors.white} />
                </View>
              )}
              <Text numberOfLines={1} style={styles.groupTitle}>{title}</Text>
              <Ionicons name="chevron-forward" size={16} color={colors.white} />
            </Pressable>
          ) : (
            <Text numberOfLines={1} style={styles.title}>{title}</Text>
          )}
          {groupId ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Open group calendar"
              accessibilityState={{ disabled: !activeGroup }}
              disabled={!activeGroup}
              onPress={openGroupCalendar}
              style={styles.side}
            >
              <Ionicons name="calendar-outline" size={23} color={activeGroup ? colors.white : colors.cardLighter} />
            </Pressable>
          ) : <View style={styles.side} />}
        </View>
        {/* LOAD MESSAGES HERE */}
        <View style={styles.chatBody}>
          <Animated.View style={[styles.root, { transform: [{ translateY: keyboardTranslateY }] }]}>
          <View style={{ flex: 1 }}>
            {messagesLoading ? (
              <ActivityIndicator color={colors.white} />
            ) : messagesError ? (
              <Text accessibilityRole="alert" style={{ color: '#FFB4AB', padding: 16 }}>
                {messagesError}
              </Text>
            ) : timeline.length === 0 ? (
              <View style={styles.emptyState}>
                <Text style={styles.emptyText}>
                  No messages yet. Start the conversation!
                </Text>
              </View>
            ) : (
              <FlatList
                key={conversationKey}
                inverted
                keyboardDismissMode="interactive"
                keyboardShouldPersistTaps="handled"
                data={timeline}
              // Offset zero is the newest end of the inverted list.
              maintainVisibleContentPosition={{ minIndexForVisible: 0, autoscrollToTopThreshold: 24 }}
              keyExtractor={(row) => row.key}
              contentContainerStyle={{ padding: 16, gap: 12 }}
              renderItem={({ item }) => {
                const senderId = item.kind === 'event' ? item.event.creatorId : item.message.senderId;
                const isOwnMessage = senderId === user?.uid;
                let content: React.ReactNode;

                // Events and messages choose their content before sharing the sender layout.
                if (item.kind === 'event') {
                  const event = item.event;
                  content = (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`Open event: ${event.title}`}
                      onPress={() => {
                        const eventId = event.id;
                        if (event.endAt.getTime() <= Date.now()) {
                          navigation.navigate('PastEvent', { eventId });
                          return;
                        }
                        navigation.getParent<NativeStackNavigationProp<AppStackParamList>>()
                          ?.navigate('EventDetails', { eventId });
                      }}
                    >
                      <EventChatCard
                        eventId={event.id}
                        category={event.category}
                        title={event.title}
                        photoURL={event.photoURL}
                        date={event.startAt.toLocaleDateString()}
                        time={`${event.startAt.toLocaleTimeString([], {
                          hour: 'numeric',
                          minute: '2-digit',
                        })} – ${event.endAt.toLocaleTimeString([], {
                          hour: 'numeric',
                          minute: '2-digit',
                        })}`}
                        location={event.location}
                      />
                    </Pressable>
                  );
                } else {
                  const message = item.message;
                  // Poll votes are only stored for group conversations.
                  if (message.type === 'poll' && !groupId) return null;

                  content = message.type === 'poll' ? (
                    <PollMessageCard
                      poll={message}
                      groupId={groupId!}
                      voterId={user?.uid}
                      onPress={() => { if (groupReady) setVotingPoll(message); }}
                    />
                  ) : (
                    <LinearGradient
                      colors={isOwnMessage ? gradients.purpleAccent : [colors.cardDarker, colors.cardDarker]}
                      {...gradientDirection.horizontal}
                      style={[
                        styles.messageBubble,
                        message.imageDataUrl && styles.mediaBubble,
                        isOwnMessage && styles.ownMessageBubble,
                      ]}
                    >
                      {message.imageDataUrl ? (
                        <Pressable accessibilityRole="button" accessibilityLabel="View photo full screen" onPress={() => setFullscreenPhoto(message.imageDataUrl!)}>
                          <Image source={{ uri: message.imageDataUrl }} style={styles.messageImage} resizeMode="cover" />
                        </Pressable>
                      ) : null}
                      {message.text ? (
                        <Text style={[styles.messageText, message.imageDataUrl && styles.mediaCaption]}>
                          {message.text}
                        </Text>
                      ) : null}
                    </LinearGradient>
                  );
                }

                const sender = profiles[senderId];
                const senderName = sender?.displayName || (isOwnMessage ? 'You' : 'Unknown sender');
                const senderPhoto = sender?.photoDataUrl || sender?.photoURL;
                return (
                  <View style={[styles.messageRow, isOwnMessage && styles.ownMessageRow]}>
                    {senderPhoto ? (
                      <Image source={{ uri: senderPhoto }} style={styles.messageAvatar} />
                    ) : (
                      <View style={[styles.messageAvatar, styles.avatarFallback]}>
                        <Ionicons name="person" size={16} color={colors.white} />
                      </View>
                    )}
                    <View style={styles.messageContent}>
                      <Text
                        numberOfLines={1}
                        style={[styles.senderName, isOwnMessage && styles.ownSenderName]}
                      >
                        {senderName}
                      </Text>
                      {content}
                    </View>
                  </View>
                );
              }}
            />
          )}
        </View>
        {sendError !== null ? (
          <Text accessibilityRole="alert" style={{ color: '#FFB4AB', padding: 16 }}>
            {sendError}
          </Text>
        ) : null}
        {menuOpen ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Close attachment menu"
            onPress={() => setMenuOpen(false)}
            style={styles.menuBackdrop}
          />
        ) : null}
        {menuOpen ? (
          <View style={styles.attachmentMenu}>
            {/* Polls are stored with group messages, so direct chats only offer photos. */}
            {canPostToGroup ? (
              <Pressable accessibilityRole="button" accessibilityLabel="Create a poll" onPress={openPollCreation} disabled={composerDisabled || picking} style={styles.menuRow}>
                <Text style={styles.menuText}>Create a Poll</Text>
                <Ionicons name="bar-chart-outline" size={22} color={colors.white} />
              </Pressable>
            ) : null}
            <Pressable accessibilityRole="button" accessibilityLabel="Upload photo" onPress={() => { void handlePickPhoto(); }} disabled={composerDisabled || picking} style={styles.menuRow}>
              <Text style={styles.menuText}>Upload Photo</Text>
              <Ionicons name="camera-outline" size={22} color={colors.white} />
            </Pressable>
          </View>
        ) : null}
        {attachment ? (
          <View style={styles.attachmentPreview}>
            <Image source={{ uri: attachment.uri }} style={styles.previewImage} />
            <Text style={styles.previewLabel} numberOfLines={1}>Photo ready to send</Text>
            <Pressable accessibilityRole="button" accessibilityLabel="Remove attachment" onPress={() => setAttachment(null)} disabled={composerDisabled || picking} hitSlop={10}>
              <Ionicons name="close-circle" size={24} color={colors.white} />
            </Pressable>
          </View>
        ) : null}
        {/* Explain direct-message restrictions while keeping history visible. */}
        {kind === 'friend' && directComposerDisabled ? (
          <Text
            accessibilityRole="alert"
            style={friendshipError !== null ? styles.errorText : styles.stateText}
          >
            {friendshipLoading
              ? 'Checking friendship status...'
              : friendshipError !== null
                ? 'Could not verify friendship. Please reopen the conversation.'
                : 'You must be friends to send messages.'}
          </Text>
        ) : null}
        <View style={styles.composer}>
          <Pressable accessibilityRole="button" accessibilityLabel={menuOpen ? 'Close attachment menu' : 'Add attachment'} onPress={() => setMenuOpen(!menuOpen)} disabled={composerDisabled || picking} style={styles.addButton}>
            <Ionicons name={menuOpen ? 'close' : 'add'} size={25} color={colors.white} />
          </Pressable>
          <TextInput
            style={styles.messageInput}
            value={draft}
            onChangeText={setDraft}
            onFocus={() => setMenuOpen(false)}
            placeholder="Message..."
            placeholderTextColor="rgba(244,241,247,0.65)"
            accessibilityLabel="Message"
            editable={!composerDisabled && !picking}
          />

          <Pressable
            style={[
              styles.sendButton,
              (composerDisabled || picking || (!draft.trim() && !attachment)) && styles.sendButtonDisabled,
            ]}
            accessibilityRole="button"
            accessibilityLabel="Send message"
            disabled={composerDisabled || picking || (!draft.trim() && !attachment)}
            onPress={handleSend}
          >
            {sending ? (
              <ActivityIndicator color={colors.white} />
            ) : (
              <Ionicons name="arrow-up" size={22} color={colors.white} />
            )}
          </Pressable>
        </View>
          </Animated.View>
        </View>
        <PollCreationModal visible={pollOpen} onClose={() => setPollOpen(false)} onPost={handlePostPoll} />
        {/* Mounting per poll starts each opening on the voting view with no leftover choice. */}
        {votingPoll && groupId && user ? (
          <PollVotingModal
            key={votingPoll.id}
            groupId={groupId}
            poll={votingPoll}
            voterId={user.uid}
            onClose={() => setVotingPoll(null)}
          />
        ) : null}
      </SafeAreaView>
      <Modal visible={fullscreenPhoto !== null} transparent onRequestClose={() => setFullscreenPhoto(null)} animationType="fade">
        <Pressable style={styles.photoModal} onPress={() => setFullscreenPhoto(null)}>
          <Pressable accessibilityRole="button" accessibilityLabel="Close photo" onPress={() => setFullscreenPhoto(null)} style={styles.closePhoto}>
            <Ionicons name="close" size={30} color={colors.white} />
          </Pressable>
          {fullscreenPhoto ? (
            <Pressable onPress={(event) => event.stopPropagation()} style={styles.fullscreenImageFrame}>
              <Image source={{ uri: fullscreenPhoto }} style={styles.fullscreenImage} resizeMode="contain" />
            </Pressable>
          ) : null}
        </Pressable>
      </Modal>
    </LinearGradient>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  chatBody: { flex: 1, overflow: 'hidden' },
  header: { height: 58, paddingHorizontal: spacing.md, flexDirection: 'row', alignItems: 'center' },
  side: { width: 42, height: 42, alignItems: 'center', justifyContent: 'center' },
  title: { ...text.title, flex: 1, color: colors.white, textAlign: 'center' },
  groupHeaderButton: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  groupHeaderAvatar: { width: 32, height: 32, borderRadius: 16, backgroundColor: colors.cardDarker },
  // Let long titles truncate within the space between the avatar and chevron.
  groupTitle: { ...text.title, flexShrink: 1, color: colors.white },
  avatarFallback: { alignItems: 'center', justifyContent: 'center' },
  emptyState: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: spacing.md, paddingHorizontal: spacing.lg, paddingBottom: 48 },
  emptyIcon: { width: 60, height: 60, borderRadius: 30, backgroundColor: colors.cardDarker, alignItems: 'center', justifyContent: 'center' },
  emptyText: { ...text.body, color: 'rgba(244,241,247,0.8)', fontSize: 16, textAlign: 'center' },
  stateText: { ...text.body, color: colors.white, textAlign: 'center', lineHeight: 21, paddingHorizontal: spacing.lg, paddingBottom: spacing.sm },
  errorText: { ...text.body, color: '#ffb7b7', paddingHorizontal: spacing.lg, paddingBottom: spacing.sm, textAlign: 'center' },
  composer: {
    // A row places the input and send button beside each other.
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: spacing.sm,
    marginHorizontal: spacing.md,
    marginBottom: spacing.md,
    padding: spacing.sm,
    borderRadius: 24,
    backgroundColor: colors.cardDarker,
    zIndex: 20,
    elevation: 20,
  },
  messageInput: {
    // The input fills the space left over beside the fixed-size button.
    flex: 1,
    ...text.body,
    color: colors.white,
    minHeight: 40,
    maxHeight: 120,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.sm,
  },
  sendButton: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: colors.primaryAccent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sendButtonDisabled: {
    opacity: 0.4,
  },
  messageRow: { alignSelf: 'flex-start', flexDirection: 'row', gap: 8, maxWidth: '80%' },
  ownMessageRow: { alignSelf: 'flex-end', flexDirection: 'row-reverse' },
  messageAvatar: { width: 32, height: 32, borderRadius: 16, backgroundColor: colors.cardDarker },
  messageContent: { flexShrink: 1 },
  senderName: { ...text.body, color: colors.white, fontSize: 12, marginBottom: 4 },
  ownSenderName: { textAlign: 'right' },
  messageBubble: {
    // Size the bubble to its content even when the sender label is wider.
    alignSelf: 'flex-start',
    maxWidth: '100%',
    // Padding separates the text from the bubble's rounded edges.
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 18,
  },
  ownMessageBubble: { alignSelf: 'flex-end' },
  mediaBubble: { paddingHorizontal: 2, paddingVertical: 2 },
  messageText: {
    ...text.body,
    color: colors.white,
  },
  mediaCaption: { paddingHorizontal: 9, paddingTop: 6, paddingBottom: 5 },
  messageImage: { width: 200, maxWidth: '100%', height: 200, borderRadius: 16 },
  menuBackdrop: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, zIndex: 10 },
  attachmentMenu: { alignSelf: 'flex-start', width: 240, maxWidth: '90%', marginHorizontal: spacing.md, marginBottom: spacing.sm, padding: spacing.xs, borderRadius: 18, backgroundColor: colors.cardDarker, zIndex: 20, elevation: 20 },
  menuRow: { minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingHorizontal: spacing.md },
  menuText: { ...text.body, color: colors.white, flex: 1 },
  attachmentPreview: { marginHorizontal: spacing.md, marginBottom: spacing.sm, padding: spacing.sm, borderRadius: 14, backgroundColor: colors.cardDarker, flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  previewImage: { width: 42, height: 42, borderRadius: 8 },
  previewLabel: { ...text.body, color: colors.white, flex: 1 },
  addButton: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  photoModal: { flex: 1, backgroundColor: '#100A1B', justifyContent: 'center' },
  closePhoto: { position: 'absolute', top: 48, right: 20, zIndex: 1, padding: 8 },
  fullscreenImageFrame: { width: '100%', height: '70%' },
  fullscreenImage: { width: '100%', height: '100%' },
});
