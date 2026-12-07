import { useState } from 'react';
import { Image, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

import { colors, fontFamily, spacing, text } from '@/theme';

export type SharedCalendarOwner = {
  uid: string;
  name: string;
  photoURI: string | null;
  // The friend's bars on the month calendar use this color, and so does their ring here.
  color: string;
  // False when the friend's calendar is private: their bars read "Busy", with no event titles.
  showsDetails: boolean;
};

type Props = {
  owners: SharedCalendarOwner[];
  selected: ReadonlySet<string>;
  onToggle: (uid: string) => void;
  loading: boolean;
  compact: boolean;
};

function initialOf(name: string) {
  return name.trim().charAt(0).toLocaleUpperCase() || '?';
}

function OwnerPhoto({ owner, size }: { owner: SharedCalendarOwner; size: number }) {
  // Track the failed URI so a new profile photo gets a chance to load.
  const [failedPhoto, setFailedPhoto] = useState<string | null>(null);
  const dimensions = { width: size, height: size, borderRadius: size / 2 };
  if (owner.photoURI && owner.photoURI !== failedPhoto) {
    const uri = owner.photoURI;
    return <Image source={{ uri }} onError={() => setFailedPhoto(uri)} style={[styles.photo, dimensions]} />;
  }
  return (
    <View style={[styles.photo, styles.photoFallback, dimensions]}>
      <Text style={[styles.initial, { fontSize: Math.max(6, size * 0.42) }]}>{initialOf(owner.name)}</Text>
    </View>
  );
}

// Tiny avatar at the start of a friend's bar on the month calendar, so you can tell whose it is.
export function CalendarOwnerMark({ owner, size }: { owner: SharedCalendarOwner; size: number }) {
  return <OwnerPhoto owner={owner} size={size} />;
}

// "Calendar Shared With:" row of friends who share their calendar with you. Tapping a friend adds
// their calendar to the month view; tapping again removes it. Several can be shown at once.
export function SharedCalendarBar({ owners, selected, onToggle, loading, compact }: Props) {
  const avatarSize = compact ? 44 : 56;
  return (
    <View style={styles.bar}>
      <Text style={styles.title}>Calendar Shared With:</Text>
      {loading ? (
        <Text style={styles.emptyText}>Checking shared calendars...</Text>
      ) : owners.length === 0 ? (
        <Text style={styles.emptyText}>No friends are sharing their calendar with you yet.</Text>
      ) : (
        <ScrollView
          horizontal
          nestedScrollEnabled
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.carousel}
        >
          {owners.map((owner) => {
            const isSelected = selected.has(owner.uid);
            return (
              <Pressable
                key={owner.uid}
                accessibilityRole="button"
                accessibilityState={{ selected: isSelected }}
                accessibilityLabel={`${owner.name}'s calendar${owner.showsDetails ? '' : ', busy times only'}. ${isSelected ? 'Shown' : 'Hidden'} on the calendar`}
                onPress={() => onToggle(owner.uid)}
                style={[styles.item, { width: avatarSize + 16 }]}
              >
                <View style={[styles.ring, { borderColor: isSelected ? owner.color : 'transparent' }]}>
                  <OwnerPhoto owner={owner} size={avatarSize} />
                  {!owner.showsDetails ? (
                    <View style={[styles.badge, isSelected && { backgroundColor: owner.color }]}>
                      <Ionicons name="lock-closed" size={9} color={colors.white} />
                    </View>
                  ) : null}
                </View>
                <Text style={[styles.name, isSelected && styles.nameSelected]} numberOfLines={2}>
                  {owner.name}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>
      )}
    </View>
  );
}

const BADGE_SIZE = 16;

const styles = StyleSheet.create({
  bar: { marginBottom: spacing.sm },
  title: { ...text.header, color: colors.white, textAlign: 'center' },
  carousel: { paddingHorizontal: spacing.xs, paddingTop: spacing.sm, gap: spacing.sm },
  item: { alignItems: 'center', gap: 4 },
  ring: { borderWidth: 2, borderRadius: 999, padding: 2 },
  photo: { backgroundColor: colors.cardLighter },
  photoFallback: { alignItems: 'center', justifyContent: 'center' },
  initial: { fontFamily: fontFamily.semibold, color: colors.white },
  badge: {
    position: 'absolute',
    right: 0,
    bottom: 0,
    width: BADGE_SIZE,
    height: BADGE_SIZE,
    borderRadius: BADGE_SIZE / 2,
    backgroundColor: colors.trackMuted,
    alignItems: 'center',
    justifyContent: 'center',
  },
  name: { fontFamily: fontFamily.regular, fontSize: 10, lineHeight: 12, color: colors.white, textAlign: 'center', opacity: 0.8 },
  nameSelected: { fontFamily: fontFamily.semibold, opacity: 1 },
  emptyText: { color: colors.linkAccent, fontSize: 13, textAlign: 'center', paddingVertical: spacing.sm },
});
