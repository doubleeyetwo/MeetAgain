const test = require('node:test');
const assert = require('node:assert/strict');

const {
  findByProp,
  findByType,
  host,
  loadModule,
  loadScreen,
  provideContext,
  reactNative,
  render,
  resetHooks,
  visibleText,
  walk,
} = require('../events/screenHarness.cjs');

// Day View (opened from a date on the Calendar tab): the date and the active friend filter go in,
// each plan shows once at its time, and Back finds the month and filter as they were left.

const dayView = loadModule('src/features/calendar/dayView.ts');
// The month screen file also holds the Calendar tab's colors and data provider, which Day View imports.
const { getEventColor } = loadScreen('src/features/calendar/screens/CalendarViewScreen.tsx');
const SharedCalendarBar = host('SharedCalendarBar');
const CalendarOwnerMark = host('CalendarOwnerMark');

// The modules run in their own vm realm; rebuild values here before a deep comparison.
const plain = (value) => JSON.parse(JSON.stringify(value));
const at = (date, hours, minutes = 0) => new Date(2026, 3, date, hours, minutes);
const range = (start, end) => ({ start: start.getTime(), end: end.getTime() });

const ryan = { uid: 'ryan', name: 'Ryan Carrasco', photoURI: null, color: '#74c0fc', showsDetails: true };
const lisa = { uid: 'lisa', name: 'Lisa', photoURI: null, color: '#ff6b6b', showsDetails: false };
const blake = { uid: 'blake', name: 'Blake Garcia', photoURI: null, color: '#ffd43b', showsDetails: true };

function calendarData(overrides = {}) {
  return {
    uid: 'me',
    googleEvents: [],
    googleFailed: false,
    meetAgainEvents: [
      { id: 'potluck', title: "Ryan's Potluck", start: at(10, 12), end: at(10, 13, 45), locationName: 'Heartwell Park', participantIds: ['me', 'ryan', 'lisa', 'x', 'y'] },
    ],
    meetAgainFailed: false,
    sharedOwners: [
      { ...blake, blocks: [{ ...range(at(10, 15), at(10, 16)), title: 'Secret plan' }] },
      {
        ...lisa,
        // Private: one busy block, no title.
        blocks: [{ ...range(at(10, 9), at(10, 10, 45)), title: null }],
      },
      {
        ...ryan,
        blocks: [
          // Ryan's copy of the same potluck must not show twice.
          { ...range(at(10, 12), at(10, 13, 45)), title: "Ryan's Potluck", location: 'Heartwell Park' },
          { ...range(at(10, 9), at(10, 10, 30)), title: 'Study date with Lisa', location: 'Chai Master', attendees: ['Lisa'] },
          { ...range(at(10, 9, 30), at(10, 10)), title: 'Gym' },
          { ...range(at(9, 23), at(10, 1)), title: 'Late show' },
        ],
      },
    ],
    sharedLoading: false,
    friends: [
      { uid: 'ryan', username: 'ryan', profile: { displayName: 'Ryan Carrasco', photoURL: 'https://example.test/ryan.png' } },
      { uid: 'lisa', username: 'lisa', profile: null },
    ],
    ...overrides,
  };
}

const sharedModules = (getData = calendarData) => ({
  'react-native': {
    ...reactNative,
    PanResponder: { create: () => ({ panHandlers: {} }) },
    useWindowDimensions: () => ({ fontScale: 1, width: 390 }),
  },
  'react-native-safe-area-context': { useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) },
  // What Day View imports from the month screen file.
  '@/features/calendar/screens/CalendarViewScreen': { getEventColor, useCalendarData: () => getData() },
  '@/features/calendar/dayView': dayView,
  '@/features/calendar/components/SharedCalendarBar': { SharedCalendarBar, CalendarOwnerMark },
  '@/features/messages/FriendDisplay': { friendDisplayName: (friend) => friend.profile?.displayName || friend.username },
  // A time outside April 10, so no "now" line is drawn.
  '@/features/messages/useNow': { useNow: () => new Date(2026, 11, 6, 12).getTime() },
});

function findAll(tree, predicate) {
  const found = [];
  walk(tree, (node) => {
    if (predicate(node)) found.push(node);
  });
  return found;
}

function monthLabel(date) {
  return date.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
}

test('tapping a date opens Day View with that date and the active filter, and Back keeps the month and filter', () => {
  resetHooks();
  // Stands in for CalendarDataProvider, which wraps the month screen in the app.
  provideContext(calendarData());
  const { CalendarViewScreen } = loadScreen('src/features/calendar/screens/CalendarViewScreen.tsx', sharedModules());
  const navigations = [];
  const navigation = { navigate: (...args) => navigations.push(plain(args)) };

  let tree = render(CalendarViewScreen, { navigation });
  findByProp(tree, 'accessibilityLabel', 'Next month').props.onPress();
  tree = render(CalendarViewScreen, { navigation });
  findByType(tree, SharedCalendarBar).props.onToggle('ryan');
  tree = render(CalendarViewScreen, { navigation });

  const now = new Date();
  const shownMonth = new Date(now.getFullYear(), now.getMonth() + 1, 1);
  const tapped = new Date(shownMonth.getFullYear(), shownMonth.getMonth(), 10);
  assert.ok(visibleText(tree).includes(monthLabel(shownMonth)));

  findByProp(tree, 'accessibilityLabel', `Open ${dayView.formatDayTitle(tapped)}`).props.onPress();
  assert.deepEqual(navigations, [['DayView', { date: dayView.formatDateKey(tapped), memberIds: ['ryan'] }]]);

  // Back: the month screen was never unmounted. It renders again, here with refreshed data.
  provideContext(calendarData());
  tree = render(CalendarViewScreen, { navigation });
  assert.ok(visibleText(tree).includes(monthLabel(shownMonth)));
  const bar = findByType(tree, SharedCalendarBar);
  assert.deepEqual([...bar.props.selected], ['ryan']);
});

test('a friend who stopped sharing is left out of the filter passed to Day View', () => {
  resetHooks();
  provideContext(calendarData());
  const { CalendarViewScreen } = loadScreen('src/features/calendar/screens/CalendarViewScreen.tsx', sharedModules());
  const navigations = [];
  const navigation = { navigate: (...args) => navigations.push(plain(args)) };

  let tree = render(CalendarViewScreen, { navigation });
  findByType(tree, SharedCalendarBar).props.onToggle('ryan');
  findByType(tree, SharedCalendarBar).props.onToggle('lisa');
  provideContext(calendarData({ sharedOwners: calendarData().sharedOwners.filter((owner) => owner.uid !== 'ryan') }));
  tree = render(CalendarViewScreen, { navigation });
  const today = new Date();
  findByProp(tree, 'accessibilityLabel', `Open ${dayView.formatDayTitle(today)}`).props.onPress();
  assert.deepEqual(navigations[0][1].memberIds, ['lisa']);
});

test('Day View is pushed over the month calendar in the Calendar tab stack', () => {
  resetHooks();
  const Navigator = host('Navigator');
  const Screen = host('Screen');
  const CalendarDataProvider = host('CalendarDataProvider');
  const { CalendarNavigator } = loadScreen('src/features/calendar/navigation/CalendarNavigator.tsx', {
    '@react-navigation/native-stack': { createNativeStackNavigator: () => ({ Navigator, Screen }) },
    '@/features/calendar/screens/CalendarViewScreen': { CalendarDataProvider, CalendarViewScreen: host('CalendarViewScreen') },
  });
  const tree = render(CalendarNavigator, {});
  // The provider sits above both screens, so they share one load of the data.
  assert.equal(tree.type, CalendarDataProvider);
  const navigator = findByType(tree, Navigator);
  assert.equal(navigator.props.initialRouteName, 'CalendarHome');
  assert.deepEqual(findAll(tree, (node) => node.type === Screen).map((node) => node.props.name), ['CalendarHome', 'DayView']);
});

function renderDayView(params, data = calendarData()) {
  resetHooks();
  const { DayViewScreen } = loadScreen('src/features/calendar/screens/DayViewScreen.tsx', sharedModules(() => data));
  const navigation = { canGoBack: () => true, goBack: () => {}, navigate: () => {}, getParent: () => null };
  return render(DayViewScreen, { navigation, route: { key: 'DayView', name: 'DayView', params } });
}

function cardSlots(tree) {
  // Each timed plan is an absolutely placed slot keyed by its plan id.
  return Object.fromEntries(findAll(tree, (node) => node.type === reactNative.View && typeof node.key === 'string' && /^(meetagain|google|friend):/.test(node.key))
    .map((node) => [node.key, Object.assign({}, ...node.props.style.filter(Boolean))]));
}

test('Day View shows the date, plans for the filter only, and each shared plan once', () => {
  const tree = renderDayView({ date: '2026-04-10', memberIds: ['ryan', 'lisa'] });
  const lines = visibleText(tree);
  assert.ok(lines.includes('April 10th, 2026'));
  assert.ok(lines.includes('Friday'));
  assert.ok(lines.includes('You, Lisa, and Ryan Carrasco'));
  assert.equal(lines.filter((line) => line === "Ryan's Potluck").length, 1);
  assert.ok(lines.includes('12:00 – 1:45 PM'));
  assert.ok(lines.includes('Heartwell Park'));
  assert.ok(lines.includes('Study date with Lisa'));
  // Blake's calendar is not in the filter.
  assert.ok(!lines.includes('Secret plan'));
  // Lisa's private calendar: the time and nothing else.
  assert.ok(lines.includes('9:00 – 10:45 AM'));
  const busy = findAll(tree, (node) => node.props.accessibilityLabel?.startsWith('Busy, 9:00 – 10:45 AM'));
  assert.equal(busy.length, 1);
  assert.match(busy[0].props.accessibilityLabel, /Lisa's calendar/);
  // The shared potluck opens its MeetAgain event.
  const potluck = findAll(tree, (node) => node.props.accessibilityLabel?.startsWith("Ryan's Potluck"));
  assert.equal(potluck.length, 1);
  assert.equal(potluck[0].props.disabled, false);
});

test('overlapping plans sit side by side and a plan from the night before starts at the top', () => {
  const tree = renderDayView({ date: '2026-04-10', memberIds: ['ryan', 'lisa'] });
  const slots = cardSlots(tree);
  const study = slots['friend:ryan:1'];
  const gym = slots['friend:ryan:2'];
  const busy = slots['friend:lisa:0'];
  const potluck = slots['meetagain:potluck'];
  // Three plans overlap around 9:30, so each takes a third of the width.
  assert.deepEqual(new Set([study.left, gym.left, busy.left]).size, 3);
  for (const slot of [study, gym, busy]) assert.match(String(slot.width), /^33\.3+\d*%$/);
  assert.deepEqual([potluck.left, potluck.width], ['0%', '100%']);
  assert.ok(potluck.top > study.top);

  // 11 PM Apr 9 to 1 AM Apr 10: drawn from the top of the day for one hour, real times on the card.
  const lateShow = slots['friend:ryan:3'];
  assert.equal(lateShow.top, 10);
  assert.equal(lateShow.height, 64);
  assert.ok(visibleText(tree).includes('Apr 9, 11:00 PM – 1:00 AM'));
});

test('Day View shows an empty state when the filter has no plans that day', () => {
  const lines = visibleText(renderDayView({ date: '2026-04-11', memberIds: ['ryan'] }));
  assert.ok(lines.includes('April 11th, 2026'));
  assert.ok(lines.includes('No plans on this day'));
  assert.ok(lines.includes('Nothing is scheduled on your calendar or the calendars you selected.'));
});

test('Day View waits for the calendars to load before saying a day is empty', () => {
  const lines = visibleText(renderDayView({ date: '2026-04-11', memberIds: [] }, calendarData({ meetAgainEvents: null })));
  assert.ok(lines.includes('Loading plans…'));
  assert.ok(!lines.includes('No plans on this day'));
});
