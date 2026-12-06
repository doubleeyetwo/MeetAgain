import { buildCalendarBlocks, type CalendarBlock } from '@/features/calendar/calendarPrivacy';
import { getGoogleCalendarSnapshot, getSharedCalendarDetails } from '@/features/calendar/googleCalendar';

export type SharedCalendar = {
  uid: string;
  // True when the friend turned "Make Calendar Private" off, so their event titles are shown.
  showsDetails: boolean;
  blocks: CalendarBlock[];
};

// Loads what the signed-in user may see of a friend's calendar. The Firestore rules decide:
// - null: the friend does not share it (sharing off, not an accepted friend, or nothing imported).
// - titled blocks: the friend's users/{uid}.calendarPrivacy is 'details'.
// - untitled "Busy" blocks: anything else, including a missing setting.
export async function loadSharedCalendar(uid: string): Promise<SharedCalendar | null> {
  const [snapshot, details] = await Promise.all([
    // Server reads, so a friend who stops sharing or goes private is respected right away.
    getGoogleCalendarSnapshot(uid, 'server').catch(() => null),
    getSharedCalendarDetails(uid),
  ]);
  if (!snapshot) return null;
  const start = snapshot.rangeStart.getTime();
  const end = snapshot.rangeEnd.getTime();
  // Both are written by the same import. Details covering other dates would not match the busy times.
  const events = details && details.rangeStart.getTime() === start && details.rangeEnd.getTime() === end
    ? details.events
    : null;
  return { uid, showsDetails: events !== null, blocks: buildCalendarBlocks(snapshot.busy, events, start, end) };
}
