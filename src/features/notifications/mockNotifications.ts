export type NotificationCategory = 'invitation' | 'rsvp' | 'friend' | 'reminder';

export type Notification = {
  id: string;
  category: NotificationCategory;
  description: string;
  timestamp: string;
};

// Temporary examples from the design brief. They have no account or event IDs.
export const mockNotifications: readonly Notification[] = [
  { id: '1', category: 'invitation', description: 'Spencer invited you to Camping Trip', timestamp: '1 hour ago' },
  { id: '2', category: 'rsvp', description: 'Blake RSVP’d to Cafe Study Session', timestamp: 'Today' },
  { id: '3', category: 'friend', description: 'Blake added you as a friend', timestamp: '2 days ago' },
  { id: '4', category: 'reminder', description: 'Breakfast starts in 2 hours', timestamp: '3 days ago' },
  { id: '5', category: 'invitation', description: 'Andrew invited you to Shopping', timestamp: '1 month ago' },
];
