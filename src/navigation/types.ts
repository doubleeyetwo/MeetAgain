
import type { NavigatorScreenParams } from '@react-navigation/native';
import type { EventCreationStackParamList } from '@/features/events/navigation/EventCreationNavigator';

// Route params are deliberately limited to non-secret navigation state;
// signup credentials stay in AuthContext.
export type AuthStackParamList = {
  SignIn: undefined;
  Register: undefined;
  Password: { email: string };
  CreateProfile: undefined;
  ForgotPassword: undefined;
  ResetPassword: undefined;
};

export type ProfileStackParamList = {
  ProfileHome: undefined;
  Friends: { section: 'incoming' } | undefined;
  EditProfile: undefined;
  Settings: undefined;
  NotificationSettings: undefined;
  PrivacySettings: undefined;
  ChangePassword: undefined;
  OtherProfile: { uid: string };
  // Read-only view of an event that has ended, opened from a profile's past-event tiles.
  PastEvent: { eventId: string };
};

export type MainTabParamList = {
  Home: undefined;
  Messages: NavigatorScreenParams<MessagesStackParamList> | undefined;
  CreateEvent:
    | NavigatorScreenParams<EventCreationStackParamList>
    | undefined;
  Calendar: NavigatorScreenParams<CalendarStackParamList> | undefined;
  Profile: NavigatorScreenParams<ProfileStackParamList> | undefined;
};

export type CalendarStackParamList = {
  CalendarHome: { memberIds?: string[] } | undefined;
  // date is a local calendar date (YYYY-MM-DD). memberIds are the friends selected in the
  // "Calendar Shared With" row; your own calendar is always included.
  DayView: { date: string; memberIds: string[] };
  PastEvent: { eventId: string };
};

export type MessagesStackParamList = {
  MessageList: undefined;
  AddMembers: { groupId: string } | undefined;
  GroupOverview: { groupId: string };
  GroupMembers: { groupId: string };
  GroupSettings: { groupId: string };
  MemberProfile: { uid: string };
  // A past event opened from a member's profile tiles; Back returns to that profile.
  PastEvent: { eventId: string };
  Conversation:
    | {
        kind: 'friend';
        title: string;
        memberIds: string[];
        directConversationId: string;
      }
    | {
        kind: 'group';
        title: string;
        memberIds: string[];
        groupId: string;
      };
};

// Parameters for editing an existing event.
// These routes reuse the original creation screen components.
export type SavedEventEditParams = {
  editingEventId: string;
  eventName: string;
  category: string;
  eventPhoto?: string | null;
  location?: string;
  startAt?: string;
  endAt?: string;
  participantIds?: string[];
};

export type AppStackParamList = {
  MainTabs: NavigatorScreenParams<MainTabParamList>;
  EventDetails: { eventId: string };
  EditEventDetails: SavedEventEditParams;
  EditEventLocation: SavedEventEditParams;
  EditEventTime: SavedEventEditParams;
};
