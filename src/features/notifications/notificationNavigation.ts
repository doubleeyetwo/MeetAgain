import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { AppStackParamList } from '@/navigation/types';
import type { NotificationRoute } from './eventChangeNotification';

export function openNotificationRoute(
  navigate: NativeStackNavigationProp<AppStackParamList>['navigate'],
  target: NotificationRoute | { kind: 'friend_request'; accepted?: true },
) {
  if (target.kind === 'event') {
    navigate('EventDetails', { eventId: target.eventId });
  } else if (target.kind === 'friend_request') {
    navigate('MainTabs', { screen: 'Profile', params: {
      screen: 'Friends', initial: false, params: target.accepted ? undefined : { section: 'incoming' },
    } });
  } else {
    navigate('MainTabs', { screen: 'Messages', params: {
      screen: 'Conversation', initial: false,
      params: target.kind === 'direct_message'
        ? { kind: 'friend', directConversationId: target.directConversationId, title: target.title, memberIds: target.memberIds }
        : { kind: 'group', groupId: target.groupId, title: target.title, memberIds: target.memberIds },
    } });
  }
}
