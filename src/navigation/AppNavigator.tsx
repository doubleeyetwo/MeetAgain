
import { Pressable, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  BottomTabBarProps,
  createBottomTabNavigator,
} from '@react-navigation/bottom-tabs';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { getFocusedRouteNameFromRoute } from '@react-navigation/native';
import { AppStackParamList, MainTabParamList } from './types';
import { TabBarIcon } from './TabBarIcon';

import { HomePager } from '@/features/home/screens/HomePager';
import { MessagesNavigator } from '@/features/messages/navigation/MessagesNavigator';
import { EventCreationNavigator } from '@/features/events/navigation/EventCreationNavigator';
import { CalendarNavigator } from '@/features/calendar/navigation/CalendarNavigator';
import { ProfileNavigator } from '@/features/profile/navigation/ProfileNavigator';
import { UpcomingEventScreen } from '@/features/events/screens/UpcomingEventScreen';
import { EditEventDetailsScreen } from '@/features/events/screens/CreateEventScreen';
import { EditEventLocationScreen } from '@/features/events/screens/PickLocationScreen';
import { EditEventTimeScreen } from '@/features/events/screens/PickTimeScreen';

import { colors, gradientDirection, gradients } from '@/theme';

const Tabs = createBottomTabNavigator<MainTabParamList>();
const Stack = createNativeStackNavigator<AppStackParamList>();

function BottomTabBar({
  state,
  navigation,
}: BottomTabBarProps) {
  const insets = useSafeAreaInsets();
  const activeTab = state.routes[state.index];
  const activeScreen = getFocusedRouteNameFromRoute(activeTab);
  const isCreateSelected = activeTab.name === 'CreateEvent';

  // Hide the bottom bar inside conversations.
  if (
    activeTab.name === 'Messages' &&
    activeScreen === 'Conversation'
  ) {
    return null;
  }

  const renderTab = (
    routeName: Exclude<keyof MainTabParamList, 'CreateEvent'>,
  ) => {
    const route = state.routes.find(
      (item) => item.name === routeName
    );

    if (!route) {
      return null;
    }

    const routeIndex = state.routes.indexOf(route);
    const isFocused = state.index === routeIndex;

    return (
      <Pressable
        key={routeName}
        onPress={() => navigation.navigate(routeName)}
        accessibilityRole="tab"
        accessibilityLabel={routeName}
        accessibilityState={{ selected: isFocused }}
        style={{
          flex: 1,
          height: 60,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <TabBarIcon tab={routeName} selected={isFocused} />
      </Pressable>
    );
  };

  return (
    <View
      style={{
        backgroundColor: colors.footer,
        paddingBottom: Math.max(insets.bottom, 8),
      }}
    >
      <View
        style={{
          height: 60,
          flexDirection: 'row',
          alignItems: 'center',
        }}
      >
        {renderTab('Home')}

        {renderTab('Messages')}

        <View
          style={{
            flex: 1,
            height: 60,
            alignItems: 'center',
          }}
        >
          <View
            style={{
              width: 72,
              height: 72,
              borderRadius: 36,
              backgroundColor: colors.footer,
              alignItems: 'center',
              justifyContent: 'center',
              transform: [{ translateY: -16 }],
            }}
          >
          <Pressable
            onPress={() => {
              navigation.navigate('CreateEvent');
            }}
            accessibilityRole="tab"
            accessibilityLabel="CreateEvent"
            accessibilityState={{ selected: isCreateSelected }}
            style={
              isCreateSelected
                ? {
                    width: 55,
                    height: 55,
                    borderRadius: 28,
                    backgroundColor: '#feffeb',
                    alignItems: 'center',
                    justifyContent: 'center',
                    shadowColor: '#ffffff',
                    shadowOffset: { width: 0, height: 4 },
                    shadowOpacity: 0.15,
                    shadowRadius: 6,
                    elevation: 4,
                  }
                : {
                    width: 55,
                    height: 55,
                    borderRadius: 28,
                    backgroundColor: colors.purpleAccentGradientEnd,
                    alignItems: 'center',
                    justifyContent: 'center',
                    shadowColor: '#613EEA',
                    shadowOffset: { width: 0, height: 4 },
                    shadowOpacity: 0.5,
                    shadowRadius: 12,
                    elevation: 8,
                  }
            }
          >
            {isCreateSelected ? (
              <TabBarIcon tab="CreateEvent" selected />
            ) : (
              <LinearGradient
                colors={gradients.purpleAccent}
                {...gradientDirection.horizontal}
                style={{
                  width: '100%',
                  height: '100%',
                  borderRadius: 28,
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <TabBarIcon tab="CreateEvent" selected={false} />
              </LinearGradient>
            )}
          </Pressable>
        </View>
      </View>

        {renderTab('Calendar')}

        {renderTab('Profile')}
      </View>
    </View>
  );
}

function MainTabs() {
  return (
    <Tabs.Navigator
      tabBar={(props) => <BottomTabBar {...props} />}
      screenOptions={{
        headerShown: false,
        sceneStyle: {
          backgroundColor: colors.bgEnd,
        },
      }}
    >
      <Tabs.Screen
        name="Home"
        component={HomePager}
      />

      <Tabs.Screen
        name="Messages"
        component={MessagesNavigator}
      />

      <Tabs.Screen
        name="CreateEvent"
        component={EventCreationNavigator}
      />

      <Tabs.Screen
        name="Calendar"
        component={CalendarNavigator}
      />

      <Tabs.Screen
        name="Profile"
        component={ProfileNavigator}
      />
    </Tabs.Navigator>
  );
}

export function AppNavigator() {
  return (
    <Stack.Navigator
      screenOptions={{
        headerShown: false,
        fullScreenGestureEnabled: false,
        contentStyle: {
          backgroundColor: colors.bg,
        },
      }}
    >
      <Stack.Screen
        name="MainTabs"
        component={MainTabs}
      />

      <Stack.Screen
        name="EventDetails"
        component={UpcomingEventScreen}
      />

      <Stack.Screen
        name="EditEventDetails"
        component={EditEventDetailsScreen}
      />

      <Stack.Screen
        name="EditEventLocation"
        component={EditEventLocationScreen}
      />

      <Stack.Screen
        options={{ gestureEnabled: true, fullScreenGestureEnabled: false }}
        name="EditEventTime"
        component={EditEventTimeScreen}
      />

    </Stack.Navigator>
  );
}
