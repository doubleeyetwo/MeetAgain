import { createNativeStackNavigator } from '@react-navigation/native-stack';
import type { CalendarStackParamList } from '@/navigation/types';
import { colors } from '@/theme';
import { CalendarDataProvider, CalendarViewScreen } from '@/features/calendar/screens/CalendarViewScreen';
import { DayViewScreen } from '@/features/calendar/screens/DayViewScreen';
import { PastEventScreen } from '@/features/events/screens/PastEventScreen';

const Stack = createNativeStackNavigator<CalendarStackParamList>();

// Nested inside the Calendar tab so the bottom bar stays visible in Day View. Day View is pushed
// over the month calendar, which stays mounted underneath, so Back returns to the same month and
// the same friends selected.
export function CalendarNavigator() {
  return (
    <CalendarDataProvider>
      <Stack.Navigator
        initialRouteName="CalendarHome"
        screenOptions={{ headerShown: false, fullScreenGestureEnabled: false, contentStyle: { backgroundColor: colors.bg } }}
      >
        <Stack.Screen name="CalendarHome" component={CalendarViewScreen} />
        <Stack.Screen name="DayView" component={DayViewScreen} />
        <Stack.Screen name="PastEvent" component={PastEventScreen} />
      </Stack.Navigator>
    </CalendarDataProvider>
  );
}
