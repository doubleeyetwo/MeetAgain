import { doc, getDoc } from 'firebase/firestore';
import { db } from '@/config/firebase';
import { collections } from '@/data/firestorePaths';
import { buildMemberBusyBlocks, type MemberBusyBlock } from '@/features/calendar/calendarPrivacy';
import { getGoogleCalendarSnapshot, getSharedCalendarDetails } from '@/features/calendar/googleCalendar';

export type MemberCalendarStatus =
  | 'details' // The member turned "Make Calendar Private" off and saved event details.
  | 'busy-only' // The member's calendar is private, or no details are saved: plain "Busy" blocks.
  | 'not-shared' // No readable calendar: sharing is off, not an accepted friend, or nothing imported.
  | 'out-of-range'; // The saved calendar does not cover the chosen dates.

export type MemberCalendar = {
  uid: string;
  name: string;
  status: MemberCalendarStatus;
  blocks: MemberBusyBlock[];
};

async function loadDisplayName(uid: string): Promise<string | null> {
  try {
    const profile = await getDoc(doc(db, collections.publicProfiles, uid));
    const name = profile.exists() ? profile.data().displayName : null;
    return typeof name === 'string' && name.trim() ? name : null;
  } catch {
    return null;
  }
}

// Loads what the signed-in viewer may see of another member's calendar for [rangeStart, rangeEnd).
// The Firestore rules decide what is readable: event details come back only when the member's
// users/{uid}.calendarPrivacy is 'details'; otherwise every block is an unlabeled "Busy" block.
export async function loadMemberCalendar(
  uid: string,
  rangeStart: Date,
  rangeEnd: Date,
  fallbackName = 'Group member',
): Promise<MemberCalendar> {
  const [snapshot, details, displayName] = await Promise.all([
    // Server reads, so a member who stops sharing or goes private is respected right away.
    getGoogleCalendarSnapshot(uid, 'server').catch(() => null),
    getSharedCalendarDetails(uid),
    loadDisplayName(uid),
  ]);
  const name = displayName ?? fallbackName;
  if (!snapshot) return { uid, name, status: 'not-shared', blocks: [] };
  if (snapshot.rangeStart > rangeStart || snapshot.rangeEnd < rangeEnd) {
    return { uid, name, status: 'out-of-range', blocks: [] };
  }
  const events = details && details.rangeStart <= rangeStart && details.rangeEnd >= rangeEnd ? details.events : null;
  return {
    uid,
    name,
    status: events ? 'details' : 'busy-only',
    blocks: buildMemberBusyBlocks(snapshot.busy, events, rangeStart.getTime(), rangeEnd.getTime()),
  };
}
