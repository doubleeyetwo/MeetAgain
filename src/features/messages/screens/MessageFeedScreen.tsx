import { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Alert, FlatList, Image, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { SafeAreaView } from 'react-native-safe-area-context';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useNavigation } from '@react-navigation/native';
import { colors, gradientDirection, gradients, spacing, text } from '@/theme';
import { MessagesStackParamList } from '@/navigation/types';
import { useAcceptedMessageFriends, MessageFriend } from '@/features/messages/useAcceptedMessageFriends';
import { useAuth } from '@/features/auth/AuthContext';
import { Group, watchGroups } from '@/features/messages/groups';
import {
  getOrCreateDirectConversation,
  watchDirectConversations,
  type DirectConversation,
} from '@/features/messages/directConversations';
import { FriendAvatar, friendDisplayName, friendSearchText } from '@/features/messages/FriendDisplay';
import { doc, getDoc } from 'firebase/firestore';
import { db } from '@/config/firebase';
import { collections } from '@/data/firestorePaths';
import type { PublicProfile } from '@/types/models';

type Navigation = NativeStackNavigationProp<MessagesStackParamList, 'MessageList'>;
type Entry =
  | { type: 'group'; value: Group; latestSenderName?: string }
  | {
      type: 'friend';
      value: MessageFriend;
      // Existing threads retain their ID even after the friendship ends.
      directConversationId?: string;
      lastMessage?: DirectConversation['lastMessage'];
    };

export function MessageFeedScreen() {
  const navigation = useNavigation<Navigation>();
  const { user } = useAuth();
  const { friends, loading: friendsLoading, error: friendsError, retry: retryFriends, uid: friendsUid } = useAcceptedMessageFriends();
  const [groups, setGroups] = useState<Group[]>([]);
  const [groupsLoading, setGroupsLoading] = useState(true);
  const [groupsError, setGroupsError] = useState(false);
  const [groupsRetry, setGroupsRetry] = useState(0);
  // The feed tracks all durable threads, including conversations with former friends.
  const [directConversations, setDirectConversations] = useState<DirectConversation[]>([]);
  const [directLoading, setDirectLoading] = useState(true);
  const [directError, setDirectError] = useState(false);
  const [directRetry, setDirectRetry] = useState(0);
  // Index profiles by UID so conversation rows can look them up directly.
  const [conversationProfiles, setConversationProfiles] = useState<Record<string, PublicProfile | null>>({});
  const [query, setQuery] = useState('');
  const openRequest = useRef<object | null>(null);

  useEffect(() => {
    // Invalidate pending opens when the account changes or this screen unmounts.
    return () => { openRequest.current = null; };
  }, [user?.uid]);

  useEffect(() => {
    let active = true;
    if (!user) {
      setGroups([]);
      setGroupsLoading(false);
      setGroupsError(false);
      return;
    }
    setGroups([]);
    setGroupsLoading(true);
    setGroupsError(false);
    const unsubscribe = watchGroups(user.uid, (items) => {
      if (!active) return;
      setGroups(items);
      setGroupsLoading(false);
      setGroupsError(false);
    }, () => {
      if (!active) return;
      setGroupsLoading(false);
      setGroupsError(true);
    });
    return () => { active = false; unsubscribe(); };
  }, [user?.uid, groupsRetry]);

  useEffect(() => {
    let active = true;

    // Clear the previous account's conversations before subscribing.
    setDirectConversations([]);
    setDirectError(false);
    setDirectLoading(!!user);

    if (!user) return;

    const unsubscribe = watchDirectConversations(
      user.uid,
      (items) => {
        if (!active) return;
        setDirectConversations(items);
        setDirectLoading(false);
        setDirectError(false);
      },
      () => {
        if (!active) return;
        setDirectError(true);
        setDirectLoading(false);
      },
    );

    // Stop listening and ignore late callbacks after cleanup.
    return () => {
      active = false;
      unsubscribe();
    };
  }, [user?.uid, directRetry]);

  useEffect(() => {
    let active = true;
    setConversationProfiles({});

    if (!user) return;

    // Deduplicate profile reads across DMs and group previews.
    const otherUids = new Set(
      directConversations
        .filter((conversation) => conversation.memberIds.includes(user.uid))
        .flatMap((conversation) =>
          conversation.memberIds.filter((uid) => uid !== user.uid),
        ),
    );
    for (const group of groups) {
      const senderId = group.lastMessage?.senderId;
      if (group.memberIds.includes(user.uid) && senderId && senderId !== user.uid) {
        otherUids.add(senderId);
      }
    }

    void Promise.all(
      [...otherUids].map(async (uid) => {
        try {
          const profileRef = doc(db, collections.publicProfiles, uid);
          const snapshot = await getDoc(profileRef);

          if (!snapshot.exists()) {
            return [uid, null] as const;
          }

          // Extract profile fields and include doc
          const profile = {
            ...snapshot.data(),
            id: snapshot.id,
          } as PublicProfile;

          return [uid, profile] as const;
        } catch {
          // A failed profile read should not prevent access to chat history.
          return [uid, null] as const;
        }
      }),
    ).then((entries) => {
      if (!active) return;

      // Turn [UID, profile] pairs into an object indexed by UID.
      setConversationProfiles(Object.fromEntries(entries));
    });

    return () => {
      active = false;
    };
  }, [directConversations, groups, user?.uid]);

  const entries = useMemo<Entry[]>(() => {
    if (!user || friendsUid !== user.uid) return [];
    // Track people who already have a thread so they appear only once.
    const conversationMemberUids = new Set<string>();
    const threads: { id: string; activity: number; entry: Entry }[] = [];

    for (const conversation of directConversations) {
      // Ignore conversations that do not include the current account.
      if (!conversation.memberIds.includes(user.uid)) continue;

      const otherUid = conversation.memberIds.find((uid) => uid !== user.uid);
      if (!otherUid) continue;

      // Remember this person so we can exclude their duplicate friend row.
      conversationMemberUids.add(otherUid);

      const profile = conversationProfiles[otherUid] ?? null;

      // Reuse the friend row UI while retaining the existing conversation ID.
      threads.push({
        id: conversation.id,
        activity: conversation.lastMessage?.createdAt?.toMillis() ?? conversation.createdAt?.toMillis() ?? 0,
        entry: {
          type: 'friend',
          directConversationId: conversation.id,
          lastMessage: conversation.lastMessage,
          value: {
            uid: otherUid,
            username: profile?.username || 'Unavailable user',
            profile,
          },
        },
      });
    }

    for (const group of groups) {
      const senderId = group.lastMessage?.senderId;
      const profile = senderId ? conversationProfiles[senderId] : null;
      threads.push({
        id: group.id,
        activity: group.lastMessage?.createdAt?.toMillis() ?? group.createdAt?.toMillis() ?? 0,
        entry: {
          type: 'group',
          value: group,
          latestSenderName: profile?.displayName?.trim() || profile?.username,
        },
      });
    }

    threads.sort((left, right) =>
      right.activity - left.activity || left.id.localeCompare(right.id),
    );

    // Only offer a new conversation when this person has no existing thread.
    const friendsWithoutConversations = friends.filter(
      (friend) => !conversationMemberUids.has(friend.uid),
    );

    const friendEntries: Entry[] = friendsWithoutConversations.map(
      (value) => ({ type: 'friend', value }),
    );

    const term = query.trim().toLocaleLowerCase();
    return [...threads.map(({ entry }) => entry), ...friendEntries].filter((entry) => {
      const searchText = entry.type === 'group' ? entry.value.name : friendSearchText(entry.value);
      return !term || searchText.toLocaleLowerCase().includes(term);
    });
  }, [friends, friendsUid, groups, query, user, directConversations, conversationProfiles]);

  const openEntry = async (entry: Entry) => {
    if (!user || openRequest.current) return;
    if (entry.type === 'group') {
      navigation.navigate('Conversation', { kind: 'group', title: entry.value.name, memberIds: entry.value.memberIds, groupId: entry.value.id });
    } else {
      // Saved threads can open directly, including after unfriending.
      if (entry.directConversationId) {
        navigation.navigate('Conversation', {
          kind: 'friend',
          title: friendDisplayName(entry.value),
          memberIds: [user.uid, entry.value.uid],
          directConversationId: entry.directConversationId,
        });
        return;
      }
      const request = {};
      openRequest.current = request;
      try {
        const conversation = await getOrCreateDirectConversation(user.uid, entry.value.uid);
        if (openRequest.current !== request) return;
        navigation.navigate('Conversation', {
          kind: 'friend',
          title: friendDisplayName(entry.value),
          memberIds: conversation.memberIds,
          directConversationId: conversation.id,
        });
      } catch (error) {
        if (openRequest.current !== request) return;
        Alert.alert('Could not open conversation', error instanceof Error ? error.message : 'Please try again.');
      } finally {
        if (openRequest.current === request) openRequest.current = null;
      }
    }
  };
  const loading = groupsLoading || friendsLoading || directLoading || (!!user && friendsUid !== user.uid);
  const errorMessage = 'Some messages or friends could not be loaded.';
  const retryFailedLoads = () => {
    if (groupsError) setGroupsRetry((value) => value + 1);
    if (friendsError) retryFriends();
    // Restart the direct-conversation listener when its previous attempt failed.
    if (directError) setDirectRetry((value) => value + 1);
  };

  return (
    <LinearGradient colors={gradients.background} {...gradientDirection.vertical} style={styles.root}>
      <SafeAreaView style={styles.root} edges={['top', 'left', 'right']}>
        <View style={styles.topRow}>
          <View style={styles.searchField}>
            <Ionicons name="search" size={18} color={colors.white} />
            <TextInput accessibilityLabel="Search messages and friends" autoCapitalize="none" autoCorrect={false} onChangeText={setQuery}
              placeholder="Search..." placeholderTextColor="rgba(244, 241, 247, 0.62)" returnKeyType="search" style={styles.searchInput} value={query} />
          </View>
          <Pressable accessibilityRole="button" accessibilityLabel="Add members to a new group" hitSlop={10} onPress={() => navigation.navigate('AddMembers')} style={styles.addButton}>
            <Ionicons name="add" size={29} color={colors.white} />
          </Pressable>
        </View>

        {groupsError || friendsError || directError ? (
          <View style={styles.errorBanner}>
            <Text accessibilityRole="alert" style={styles.errorText}>{errorMessage}</Text>
            <Pressable accessibilityRole="button" onPress={retryFailedLoads} style={styles.retryButton}>
              <Text style={styles.retryText}>Retry</Text>
            </Pressable>
          </View>
        ) : null}
        {loading ? (
          <View style={styles.state}><ActivityIndicator color={colors.white} /><Text style={styles.stateText}>Loading messages...</Text></View>
        ) : (
          <FlatList
            data={entries}
            keyExtractor={(item) => item.type === 'group' ? `group-${item.value.id}` : `friend-${item.value.uid}`}
            contentContainerStyle={entries.length ? styles.list : styles.emptyList}
            keyboardShouldPersistTaps="handled"
            renderItem={({ item }) => (
              <MessageEntryRow entry={item} onOpen={openEntry} currentUid={user?.uid} />
            )}
            ListEmptyComponent={<MessageFeedEmptyMessage hasError={groupsError || friendsError || directError} query={query} />}
            showsVerticalScrollIndicator={false}
          />
        )}
      </SafeAreaView>
    </LinearGradient>
  );
}

function MessageFeedEmptyMessage({ hasError, query }: { hasError: boolean; query: string }) {
  let message = 'Your friends and groups will appear here.';
  if (hasError) message = 'Some messages could not be loaded. Try again.';
  else if (query.trim()) message = 'No messages or friends match your search.';
  return <Text style={styles.stateText}>{message}</Text>;
}

function MessageEntryRow({ entry, onOpen, currentUid }: { entry: Entry; onOpen: (entry: Entry) => void; currentUid?: string }) {
  const isGroup = entry.type === 'group';
  const groupPhotoUri: string | undefined = isGroup ? entry.value.photoDataUrl : undefined;
  const title = isGroup ? entry.value.name : friendDisplayName(entry.value);
  let preview: string | undefined;
  if (!isGroup && entry.lastMessage) {
    const { senderId, text: messageText } = entry.lastMessage;
    preview = messageText.replace(/\s+/g, ' ').trim() || 'Photo';
    if (senderId) {
      const senderName = senderId === currentUid ? 'You' : title;
      preview = `${senderName}: ${preview}`;
    }
  }

  if (entry.type === 'group' && entry.value.lastMessage) {
    const { senderId, kind, text } = entry.value.lastMessage;
    const messageText = kind === 'poll'
      ? 'Poll'
      : text.replace(/\s+/g, ' ').trim() || 'Photo';
    const senderName = senderId === currentUid ? 'You' : entry.latestSenderName;

    preview = senderName ? `${senderName}: ${messageText}` : messageText;
  }

  const accessibilityLabel = isGroup ? `Open ${title}` : `Open conversation with ${title}`;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={preview ? `${accessibilityLabel}. Latest message: ${preview}` : accessibilityLabel}
      onPress={() => onOpen(entry)}
      style={({ pressed }) => [styles.row, pressed && styles.pressed]}
    >
      {isGroup ? (
        groupPhotoUri ? (
          <Image source={{ uri: groupPhotoUri }} style={styles.avatar} resizeMode="cover" />
        ) : (
          <View style={[styles.avatar, styles.groupAvatar]}>
            <Ionicons name="people" size={23} color={colors.white} />
          </View>
        )
      ) : (
        <FriendAvatar friend={entry.value} />
      )}
      <View style={styles.rowText}>
        <Text numberOfLines={1} style={styles.name}>{title}</Text>
        {preview && <Text numberOfLines={1} style={styles.preview}>{preview}</Text>}
      </View>
      <Ionicons name="chevron-forward" size={20} color={colors.white} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  topRow: { flexDirection: 'row', alignItems: 'center', marginHorizontal: spacing.md, marginTop: spacing.sm, gap: spacing.sm },
  searchField: { flex: 1, height: 48, paddingHorizontal: spacing.md, borderRadius: 24, backgroundColor: colors.cardDarker, flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  searchInput: { flex: 1, color: colors.white, fontSize: 16, paddingVertical: 0 },
  addButton: { width: 46, height: 46, borderRadius: 23, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.primaryAccent },
  list: { paddingTop: spacing.md, paddingBottom: spacing.lg },
  emptyList: { flexGrow: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: spacing.xl },
  row: { minHeight: 79, marginHorizontal: spacing.md, paddingHorizontal: spacing.sm, flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  avatar: { width: 54, height: 54, borderRadius: 27, backgroundColor: colors.cardLighter },
  groupAvatar: { alignItems: 'center', justifyContent: 'center', backgroundColor: colors.primaryAccent },
  rowText: { flex: 1, minWidth: 0 },
  name: { ...text.header, color: colors.white },
  preview: { ...text.body, color: colors.white, opacity: 0.72, marginTop: spacing.xs },
  state: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: spacing.sm },
  stateText: { ...text.body, color: colors.white, textAlign: 'center', lineHeight: 21 },
  errorBanner: { marginHorizontal: spacing.md, marginTop: spacing.sm, paddingHorizontal: spacing.md, paddingVertical: spacing.xs, borderRadius: 10, backgroundColor: 'rgba(237,28,28,0.14)', flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  errorText: { ...text.body, color: colors.white, flex: 1 },
  retryButton: { paddingHorizontal: spacing.md, paddingVertical: spacing.xs },
  retryText: { color: colors.linkAccent, fontFamily: 'Moderustic_600SemiBold' },
  pressed: { opacity: 0.72 },
});
