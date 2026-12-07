import assert from 'node:assert/strict';
import test from 'node:test';
import { getDayAvailability } from '../src/features/events/dayAvailability.ts';

const day = new Date(2026, 10, 16);
const at = (hour, minute = 0) => new Date(2026, 10, 16, hour, minute);
const calendar = (...blocks) => ({
  rangeStart: at(7),
  rangeEnd: at(24),
  lastUpdated: null,
  busy: blocks.map(([start, end]) => ({ start: start.toISOString(), end: end.toISOString() })),
});

test('identical and nested appointments count once across calendars', () => {
  const result = getDayAvailability(day, [
    calendar([at(14), at(14, 15)]),
    calendar([at(14), at(14, 15)], [at(14, 5), at(14, 10)]),
  ]);
  assert.equal(result.freePercentage, 1005 / 1020 * 100);
  assert.equal(result.shade, 'high');
});

test('overlapping blocks only add new busy time and are clipped to the window', () => {
  const result = getDayAvailability(day, [
    calendar([at(6), at(7)], [at(6, 45), at(7, 15)]),
    calendar([at(7, 10), at(7, 30)], [at(23, 59), at(24, 30)]),
  ]);
  assert.equal(result.freePercentage, 989 / 1020 * 100);
});

test('longer busy periods produce darker shades, and a fully busy day stays unshaded', () => {
  assert.equal(getDayAvailability(day, [calendar([at(13), at(15)])]).shade, 'high');
  assert.equal(getDayAvailability(day, [calendar([at(13), at(18)])]).shade, 'medium');
  assert.equal(getDayAvailability(day, [calendar([at(13), at(21)])]).shade, 'low');
  assert.equal(getDayAvailability(day, [calendar([at(7), at(20)])]).shade, 'low');
  assert.deepEqual(getDayAvailability(day, [calendar([at(7), at(24)])]), {
    freePercentage: 0, unknown: 0, shade: null, iconWindows: [],
  });
});

test('partial coverage is unknown and a day with no known calendars has no score', () => {
  const partial = { ...calendar(), rangeEnd: at(23) };
  assert.deepEqual(getDayAvailability(day, [calendar(), partial, null]), {
    freePercentage: 100, unknown: 2, shade: 'high', iconWindows: ['Morning', 'Afternoon', 'Evening'],
  });
  assert.deepEqual(getDayAvailability(day, [null, partial]), {
    freePercentage: null, unknown: 2, shade: null, iconWindows: [],
  });
});

// A one-minute block every hour leaves high overall availability but no full hour together.
const hourlyBlocks = (startHour, endHour) => Array.from(
  { length: endHour - startHour },
  (_, index) => [at(startHour + index, 30), at(startHour + index, 31)],
);

test('only a window with at least one uninterrupted hour can win', () => {
  const result = getDayAvailability(day, [
    calendar(...hourlyBlocks(7, 12), ...hourlyBlocks(17, 24)),
    calendar([at(13), at(13, 1)], [at(14), at(14, 1)], [at(15), at(15, 1)], [at(16), at(16, 1)]),
  ]);
  assert.equal(result.shade, 'high');
  assert.deepEqual(result.iconWindows, ['Afternoon']);
});

test('equal best windows show both icons in calendar order', () => {
  const result = getDayAvailability(day, [calendar(
    [at(9, 30), at(9, 31)], [at(14, 30), at(14, 31)], ...hourlyBlocks(17, 24),
  )]);
  assert.deepEqual(result.iconWindows, ['Morning', 'Afternoon']);
});

test('a non-winning window shows its icon at exactly three uninterrupted hours', () => {
  assert.deepEqual(getDayAvailability(day, [calendar(
    ...hourlyBlocks(12, 17), [at(20), at(20, 15)], ...hourlyBlocks(20, 24),
  )]).iconWindows, ['Morning', 'Evening']);
});

test('high-green days can have no qualifying window', () => {
  const fragmented = getDayAvailability(day, [calendar(...hourlyBlocks(7, 24))]);
  assert.equal(fragmented.shade, 'high');
  assert.deepEqual(fragmented.iconWindows, []);
});

test('a dark-green day with four shared free hours shows an icon', () => {
  const result = getDayAvailability(day, [calendar([at(11), at(24)])]);
  assert.equal(result.shade, 'low');
  assert.deepEqual(result.iconWindows, ['Morning']);
});

test('icons start at 20 percent shared daily availability', () => {
  assert.deepEqual(getDayAvailability(day, [calendar([at(10, 23), at(24)])]).iconWindows, []);
  assert.deepEqual(getDayAvailability(day, [calendar([at(10, 24), at(24)])]).iconWindows, ['Morning']);
});

test('green requires a continuous 30-minute gap, including at the edges of the window', () => {
  assert.equal(getDayAvailability(day, [calendar([at(7), at(23, 55)])]).shade, null);
  assert.equal(getDayAvailability(day, [
    calendar([at(7, 15), at(8)], [at(8, 15), at(24)]),
  ]).shade, null);
  assert.equal(getDayAvailability(day, [calendar([at(7), at(23, 30)])]).shade, 'low');
  assert.equal(getDayAvailability(day, [calendar([at(7, 30), at(24)])]).shade, 'low');
});
