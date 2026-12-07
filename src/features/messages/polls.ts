import {
  collection,
  doc,
  getDoc,
  onSnapshot,
  serverTimestamp,
  updateDoc,
  writeBatch,
  type Timestamp,
} from 'firebase/firestore';
import { db } from '@/config/firebase';
import { getGroupHistoryRecipients, saveMessageWithHistory } from '@/features/notifications/notificationDispatcher';

// Firestore rules check each option by index, so these limits must match firestore.rules.
export const MIN_POLL_OPTIONS = 2;
export const MAX_POLL_OPTIONS = 6;
export const MAX_POLL_QUESTION_LENGTH = 200;
export const MAX_POLL_OPTION_LENGTH = 80;

// The Poll Timer choices. Firestore rules accept only these hour values.
export const POLL_DURATIONS = [
  { hours: 1, label: '1 hour' },
  { hours: 6, label: '6 hours' },
  { hours: 12, label: '12 hours' },
  { hours: 24, label: '24 hours' },
  { hours: 72, label: '3 days' },
  { hours: 168, label: '1 week' },
];
export const DEFAULT_POLL_DURATION_HOURS = 24;

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;

export type PollDraft = {
  question: string;
  options: string[];
  // Explains why Post is disabled, or null once the draft can be posted.
  problem: string | null;
};

// Stored at groups/{groupId}/polls/{pollId}; the chat message that shows it has the same ID.
export type GroupPoll = {
  id: string;
  createdBy: string;
  question: string;
  options: string[];
  // Each member's chosen option index, keyed by user ID.
  votes: Record<string, number>;
  // How long the poll runs from createdAt. Polls posted before timers existed have none.
  durationHours?: number;
  // Set when the creator ends the poll early; null while that write is still pending.
  endedAt?: Timestamp | null;
  createdAt: Timestamp | null;
};

export type PollTally = {
  counts: number[];
  percentages: number[];
  total: number;
  // Indexes of the options with the most votes; empty until someone votes.
  winners: number[];
};

// Trim the draft and drop blank answer fields so the same rules apply to the UI and the write.
export function normalizePollDraft(question: string, options: string[]): PollDraft {
  const trimmedQuestion = question.trim();
  const filledOptions = options.map((option) => option.trim()).filter((option) => option.length > 0);
  const uniqueOptions = new Set(filledOptions.map((option) => option.toLocaleLowerCase()));

  let problem: string | null = null;
  if (trimmedQuestion.length === 0) {
    problem = 'Add a question.';
  } else if (filledOptions.length < MIN_POLL_OPTIONS) {
    problem = `Add at least ${MIN_POLL_OPTIONS} answers.`;
  } else if (filledOptions.length > MAX_POLL_OPTIONS) {
    problem = `Polls can have up to ${MAX_POLL_OPTIONS} answers.`;
  } else if (uniqueOptions.size !== filledOptions.length) {
    problem = 'Each answer must be different.';
  } else if (trimmedQuestion.length > MAX_POLL_QUESTION_LENGTH) {
    problem = `Questions must be ${MAX_POLL_QUESTION_LENGTH} characters or fewer.`;
  } else if (filledOptions.some((option) => option.length > MAX_POLL_OPTION_LENGTH)) {
    problem = `Answers must be ${MAX_POLL_OPTION_LENGTH} characters or fewer.`;
  }

  return { question: trimmedQuestion, options: filledOptions, problem };
}

export async function sendGroupPoll(
  groupId: string,
  senderId: string,
  question: string,
  options: string[],
  durationHours: number,
): Promise<void> {
  const draft = normalizePollDraft(question, options);
  if (draft.problem) {
    throw new Error(draft.problem);
  }
  if (!POLL_DURATIONS.some((option) => option.hours === durationHours)) {
    throw new Error('Choose how long the poll runs.');
  }

  // The poll holds the votes; a message with the same ID places it in the chat timeline.
  // Firestore rules require both documents, so they are written together.
  const pollRef = doc(collection(db, 'groups', groupId, 'polls'));
  const messageRef = doc(db, 'groups', groupId, 'messages', pollRef.id);
  const createdAt = serverTimestamp();
  const poll = {
    createdBy: senderId,
    question: draft.question,
    options: draft.options,
    votes: {},
    durationHours,
    createdAt,
  };
  await saveMessageWithHistory({
    message: messageRef,
    data: { senderId, type: 'poll', question: draft.question, options: draft.options, createdAt },
    poll: { ref: pollRef, data: poll },
    type: 'group_poll', conversationId: groupId,
    recipients: await getGroupHistoryRecipients(groupId, senderId),
    conversationUpdate: {
      ref: doc(db, 'groups', groupId),
      data: {
        lastMessage: {
          messageId: messageRef.id,
          senderId,
          kind: 'poll',
          text: draft.question,
          createdAt,
        },
      },
    },
  });
}

export function watchPoll(
  groupId: string,
  pollId: string,
  onChange: (poll: GroupPoll | null) => void,
  onError: (error: Error) => void,
): () => void {
  return onSnapshot(doc(db, 'groups', groupId, 'polls', pollId), (snapshot) => {
    // Polls posted before voting existed have a chat message but no poll document.
    onChange(snapshot.exists() ? ({ ...snapshot.data(), id: snapshot.id } as GroupPoll) : null);
  }, onError);
}

export async function castPollVote(
  groupId: string,
  pollId: string,
  voterId: string,
  optionIndex: number,
): Promise<void> {
  if (!Number.isInteger(optionIndex) || optionIndex < 0 || optionIndex >= MAX_POLL_OPTIONS) {
    throw new Error('Choose one of the answers.');
  }
  const pollRef = doc(db, 'groups', groupId, 'polls', pollId);
  const groupRef = doc(db, 'groups', groupId);
  const vote = { [`votes.${voterId}`]: optionIndex };
  let pollSnapshot;
  try {
    // A lightweight read lets repeat votes and creator votes use the original
    // update path, which can queue locally while a device is offline.
    pollSnapshot = await getDoc(pollRef);
  } catch (error) {
    // If a server read is unavailable, keep the prior offline vote behavior;
    // the queued update will still be checked against the authoritative rules.
    const code = (error as { code?: string })?.code;
    if (code !== 'unavailable') throw error;
    await updateDoc(pollRef, vote);
    return;
  }

  const poll = pollSnapshot.data();
  const votes = poll?.votes && typeof poll.votes === 'object' ? poll.votes as Record<string, unknown> : {};
  const alreadyVoted = Object.hasOwn(votes, voterId);
  if (alreadyVoted || poll?.createdBy === voterId) {
    await updateDoc(pollRef, vote);
    return;
  }

  let groupSnapshot;
  try {
    groupSnapshot = await getDoc(groupRef);
  } catch (error) {
    const code = (error as { code?: string })?.code;
    if (code !== 'unavailable') throw error;
    await updateDoc(pollRef, vote);
    return;
  }
  const members = groupSnapshot.data()?.memberIds;
  const recipientId = poll?.createdBy;
  if (!groupSnapshot.exists() || typeof recipientId !== 'string' || !Array.isArray(members)
    || !members.includes(voterId) || !members.includes(recipientId)) {
    await updateDoc(pollRef, vote);
    return;
  }

  // Length prefixes make this deterministic ID unambiguous even when any
  // component itself contains underscores.
  const historyId = `groupPollVote_${groupId.length}_${groupId}_${pollId.length}_${pollId}_${voterId.length}_${voterId}`;
  const batch = writeBatch(db);
  batch.update(pollRef, vote);
  batch.set(doc(db, 'notifications', historyId), {
    type: 'group_poll_vote',
    senderId: voterId,
    recipientId,
    conversationId: groupId,
    pollId,
    title: 'Poll vote',
    body: 'A member voted in a poll.',
    createdAt: serverTimestamp(),
  });
  try {
    await batch.commit();
  } catch (error) {
    // Older deployed rules can reject the history write while still allowing
    // the vote. Retrying vote-only preserves that existing behavior.
    const code = (error as { code?: string })?.code;
    if (!['permission-denied', 'invalid-argument', 'failed-precondition', 'resource-exhausted'].includes(code ?? '')) {
      throw error;
    }
    await updateDoc(pollRef, vote);
  }
}

export async function endPoll(groupId: string, pollId: string): Promise<void> {
  // Firestore rules let only the poll's creator end it, and only while it is open.
  await updateDoc(doc(db, 'groups', groupId, 'polls', pollId), { endedAt: serverTimestamp() });
}

// When the poll's timer runs out, or null for a poll without a timer.
export function pollEndsAt(poll: GroupPoll, now: number): number | null {
  if (!poll.durationHours) return null;
  // A poll that was just posted has no server time yet, so its timer starts now.
  const startedAt = poll.createdAt ? poll.createdAt.toMillis() : now;
  return startedAt + poll.durationHours * HOUR_MS;
}

export function isPollOpen(poll: GroupPoll, now: number): boolean {
  if (poll.endedAt !== undefined) return false;
  const endsAt = pollEndsAt(poll, now);
  return endsAt === null || now < endsAt;
}

function formatTimeRemaining(ms: number): string {
  const minutes = Math.floor(ms / MINUTE_MS);
  if (minutes < 1) return 'Less than a minute remaining';
  if (minutes < 60) return `${minutes} ${minutes === 1 ? 'minute' : 'minutes'} remaining`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours} ${hours === 1 ? 'hour' : 'hours'} remaining`;
  return `${Math.floor(hours / 24)} days remaining`;
}

// The countdown members see, or null for an open poll without a timer.
export function pollTimeLabel(poll: GroupPoll, now: number): string | null {
  if (!isPollOpen(poll, now)) return 'Poll ended';
  const endsAt = pollEndsAt(poll, now);
  return endsAt === null ? null : formatTimeRemaining(endsAt - now);
}

export function tallyPoll(options: string[], votes: Record<string, number>): PollTally {
  const counts = options.map(() => 0);
  for (const choice of Object.values(votes)) {
    // Skip anything that doesn't point at a current option.
    if (Number.isInteger(choice) && choice >= 0 && choice < counts.length) counts[choice]++;
  }
  const total = counts.reduce((sum, count) => sum + count, 0);
  const percentages = counts.map((count) => (total === 0 ? 0 : Math.round((count / total) * 100)));
  const top = Math.max(0, ...counts);
  const winners = top === 0 ? [] : counts.flatMap((count, index) => (count === top ? [index] : []));
  return { counts, percentages, total, winners };
}
