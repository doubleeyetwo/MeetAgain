import { createNavigationContainerRef, NavigationContainer } from '@react-navigation/native';
import * as Notifications from 'expo-notifications';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, AppState, Platform, View } from 'react-native';
import { auth } from '@/config/firebase';
import { getGoogleCalendarSnapshot, importGoogleCalendar } from '@/features/calendar/googleCalendar';
import { getGoogleCalendarToken } from '@/features/calendar/googleCalendarTokenCache';
import { AuthProvider, useAuth } from '@/features/auth/AuthContext';
import {
  extractNotificationRoute,
  type NotificationRoute,
} from '@/features/notifications/eventChangeNotification';
import {
  configureNotificationHandler,
  registerPushTokenForUser,
} from '@/features/notifications/pushRegistration';
import { AppNavigator } from '@/navigation/AppNavigator';
import { AuthNavigator } from '@/navigation/AuthNavigator';
import type { AppStackParamList } from '@/navigation/types';
import {
  useFonts,
  Moderustic_400Regular,
  Moderustic_600SemiBold,
} from '@expo-google-fonts/moderustic';

const navigationRef = createNavigationContainerRef<AppStackParamList>();

function RootNavigator({ navReady }: { navReady: boolean }) {
  const { user, loading } = useAuth();
  const calendarImportsInFlight = useRef(new Set<string>());
  const pushUid = user?.uid;
  const [pendingRoute, setPendingRoute] = useState<NotificationRoute | null>(null);

  useEffect(() => {
    if (Platform.OS === 'web') return;
    let active = true;

    const handleResponse = (response: Notifications.NotificationResponse | null) => {
      if (!response) return;
      const route = extractNotificationRoute(
        response.notification.request.content.data,
      );
      if (route && active) {
        setPendingRoute(route);
      }
    };

    void Notifications.getLastNotificationResponseAsync()
      .then(handleResponse)
      .catch(() => {});

    const subscription = Notifications.addNotificationResponseReceivedListener(handleResponse);
    return () => {
      active = false;
      subscription.remove();
    };
  }, []);

  useEffect(() => {
    if (loading || !user || !navReady || !pendingRoute || !navigationRef.isReady()) return;
    const target = pendingRoute;
    setPendingRoute(null);

    if (target.kind === 'event') {
      navigationRef.navigate('EventDetails', { eventId: target.eventId });
      return;
    }

    if (target.kind === 'direct_message') {
      navigationRef.navigate('MainTabs', {
        screen: 'Messages',
        params: {
          screen: 'Conversation',
          initial: false,
          params: {
            kind: 'friend',
            directConversationId: target.directConversationId,
            title: target.title,
            memberIds: target.memberIds,
          },
        },
      });
      return;
    }

    navigationRef.navigate('MainTabs', {
      screen: 'Messages',
      params: {
        screen: 'Conversation',
        initial: false,
        params: {
          kind: 'group',
          groupId: target.groupId,
          title: target.title,
          memberIds: target.memberIds,
        },
      },
    });
  }, [loading, user, navReady, pendingRoute]);

  useEffect(() => {
    if (loading || !pushUid) return;
    let settled = false;
    let inFlight = false;

    const register = async () => {
      if (settled || inFlight || auth.currentUser?.uid !== pushUid) return;
      inFlight = true;
      try {
        await registerPushTokenForUser(pushUid);
        settled = true;
      } catch {
        // Retry a failed attempt the next time the app comes to the foreground.
      } finally {
        inFlight = false;
      }
    };

    void register();
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') void register();
    });
    return () => subscription.remove();
  }, [loading, pushUid]);

  useEffect(() => {
    if (loading || !user) return;
    let active = true;
    let previousAppState = AppState.currentState;

    const refreshCalendar = async () => {
      if (!active || calendarImportsInFlight.current.has(user.uid)) return;
      calendarImportsInFlight.current.add(user.uid);
      try {
        const token = getGoogleCalendarToken(user.uid);
        if (!token || auth.currentUser?.uid !== user.uid) return;
        const snapshot = await getGoogleCalendarSnapshot(user.uid);
        if (!snapshot || !active || auth.currentUser?.uid !== user.uid
          || getGoogleCalendarToken(user.uid) !== token) return;
        await importGoogleCalendar(user.uid, token);
      } catch {
        // Keep the saved snapshot available when a background refresh fails.
      } finally {
        calendarImportsInFlight.current.delete(user.uid);
      }
    };

    void refreshCalendar();
    const subscription = AppState.addEventListener('change', (state) => {
      const resumed = previousAppState !== 'active' && state === 'active';
      previousAppState = state;
      if (resumed) void refreshCalendar();
    });
    return () => {
      active = false;
      subscription.remove();
    };
  }, [loading, user?.uid]);

  // Wait for Firebase and the profile check before choosing which navigator to show.
  if (loading) {
    return (
      <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center' }}>
        <ActivityIndicator />
      </View>
    );
  }

  return user ? <AppNavigator /> : <AuthNavigator />;
}

configureNotificationHandler();

// Load the app font before mounting navigation and provide auth state to every screen.
export default function App() {
  const [fontsLoaded] = useFonts({ Moderustic_400Regular, Moderustic_600SemiBold });
  const [navReady, setNavReady] = useState(false);

  if (!fontsLoaded) {
    return null;
  }

  return (
    <AuthProvider>
      <NavigationContainer ref={navigationRef} onReady={() => setNavReady(true)}>
        <RootNavigator navReady={navReady} />
      </NavigationContainer>
      <StatusBar style="auto" />
    </AuthProvider>
  );
}
