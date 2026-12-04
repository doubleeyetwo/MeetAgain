import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { ImageBackground, StyleSheet, Text, View } from 'react-native';
import { getEventBackground } from '@/features/home/eventBackgrounds';
import { colors, spacing, text } from '@/theme';

type Props = {
  eventId: string;
  category?: string;
  title: string;
  date: string;
  time: string;
  location?: string;
  photoURL?: string | null;
};

export function EventChatCard({
  eventId,
  category,
  title,
  date,
  time,
  location,
  photoURL,
}: Props) {
  const background = getEventBackground(category ?? 'Other', eventId, photoURL);

  return (
    <ImageBackground
      source={background}
      style={styles.card}
      imageStyle={styles.backgroundImage}
      resizeMode="cover"
    >
      <LinearGradient
        colors={['rgba(16, 10, 27, 0.55)', 'rgba(16, 10, 27, 0.72)', 'rgba(13, 10, 18, 0.88)']}
        style={styles.overlay}
      >
        {/* Card heading */}
        <Text style={styles.eyebrow}>EVENT DETAILS</Text>

        {/* Event title */}
        <Text style={styles.eventTitle} numberOfLines={2}>{title}</Text>

        <View style={styles.divider} />

        {/* Date */}
        <View style={styles.detail}>
          <Ionicons
            name="calendar-outline"
            size={17}
            color={colors.white}
          />
          <Text style={styles.detailText}>{date}</Text>
        </View>

        {/* Time */}
        <View style={styles.detail}>
          <Ionicons
            name="time-outline"
            size={17}
            color={colors.white}
          />
          <Text style={styles.detailText}>{time}</Text>
        </View>

        {/* Location */}
        <View style={styles.detail}>
          <Ionicons
            name="location-outline"
            size={17}
            color={colors.white}
          />
          <Text style={styles.detailText}>
            {location || 'Location not selected'}
          </Text>
        </View>
      </LinearGradient>
    </ImageBackground>
  );
}

const styles = StyleSheet.create({
  card: {
    width: 240,
    borderRadius: 12,
    overflow: 'hidden',
    backgroundColor: colors.cardDarker,
  },

  backgroundImage: {
    borderRadius: 12,
  },

  overlay: {
    padding: spacing.md,
    gap: spacing.sm,
  },

  eyebrow: {
    ...text.body,
    fontSize: 11,
    letterSpacing: 1,
    color: 'rgba(244, 241, 247, 0.72)',
    textAlign: 'center',
    fontWeight: '600',
  },

  eventTitle: {
    ...text.header,
    color: colors.white,
    textAlign: 'center',
    fontWeight: '700',
  },

  divider: {
    height: 2,
    backgroundColor: colors.primaryAccent,
  },

  detail: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingVertical: 4,
  },

  detailText: {
    ...text.body,
    color: colors.white,
    flex: 1,
  },
});