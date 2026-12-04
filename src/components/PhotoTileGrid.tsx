import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { Image, Pressable, StyleProp, StyleSheet, Text, View, ViewStyle } from 'react-native';

import { colors, spacing, text } from '@/theme';

// If you want to modify, keep the ratio and let each row divide the width.
const TILE_ASPECT = 104 / 93;
const TILE_RADIUS = 10;
const GRID_GAP = 10;
const COLUMNS = 3;

export type PhotoTile = {
  id: string;
  // Read by screen readers, and shown on the tile when it has no photo.
  label: string;
  photoUri?: string | null;
  title?: string;
  dateText?: string;
};

type PhotoTileGridProps = {
  tiles: PhotoTile[];
  onPressTile: (id: string) => void;
  selectedId?: string | null;
  style?: StyleProp<ViewStyle>;
};

// Three-column photo tiles used by profile past events and event memories.
export function PhotoTileGrid({ tiles, onPressTile, selectedId, style }: PhotoTileGridProps) {
  // Pad the final row so three tiles per row keep their width.
  const rows: (PhotoTile | null)[][] = [];
  for (let index = 0; index < tiles.length; index += COLUMNS) {
    const row: (PhotoTile | null)[] = tiles.slice(index, index + COLUMNS);
    while (row.length < COLUMNS) row.push(null);
    rows.push(row);
  }

  return (
    <View style={[styles.grid, style]}>
      {rows.map((row, rowIndex) => (
        <View key={rowIndex} style={styles.row}>
          {row.map((tile, cellIndex) => {
            if (!tile) return <View key={`empty-${cellIndex}`} style={styles.spacer} />;
            const selected = tile.id === selectedId;
            const hasOverlay = Boolean(tile.title || tile.dateText);
            return (
              <Pressable
                key={tile.id}
                accessibilityRole="button"
                accessibilityLabel={tile.label}
                accessibilityState={{ selected }}
                onPress={() => onPressTile(tile.id)}
                style={({ pressed }) => [styles.tile, selected && styles.selected, pressed && styles.pressed]}
              >
                {tile.photoUri ? (
                  <Image source={{ uri: tile.photoUri }} style={styles.image} resizeMode="cover" />
                ) : null}
                {hasOverlay ? (
                  <LinearGradient
                    colors={
                      tile.photoUri
                        ? ['transparent', 'rgba(13, 10, 18, 0.12)', 'rgba(13, 10, 18, 0.88)']
                        : ['rgba(16, 10, 27, 0.08)', 'rgba(13, 10, 18, 0.42)']
                    }
                    locations={tile.photoUri ? [0, 0.45, 1] : [0, 1]}
                    style={[styles.eventOverlay, tile.photoUri ? styles.eventOverlayAbsolute : undefined]}
                  >
                    {tile.title ? (
                      <Text style={styles.eventTitle} numberOfLines={1}>
                        {tile.title}
                      </Text>
                    ) : null}
                    {tile.dateText ? (
                      <View style={styles.eventDateRow}>
                        <Ionicons name="calendar-outline" size={9} color="rgba(244, 241, 247, 0.82)" />
                        <Text
                          style={styles.eventDateText}
                          numberOfLines={1}
                          adjustsFontSizeToFit
                          minimumFontScale={0.8}
                        >
                          {tile.dateText}
                        </Text>
                      </View>
                    ) : null}
                  </LinearGradient>
                ) : !tile.photoUri ? (
                  <View style={styles.fallback}>
                    <Text style={styles.fallbackText} numberOfLines={3}>{tile.label}</Text>
                  </View>
                ) : null}
              </Pressable>
            );
          })}
        </View>
      ))}
    </View>
  );
}

// The centered icon and message shown where a grid has nothing to show yet.
export function TileGridMessage({ message }: { message: string }) {
  return (
    <View style={styles.message}>
      <Ionicons name="images-outline" size={32} color={colors.white} />
      <Text style={styles.messageText}>{message}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  grid: {
    width: '100%',
    paddingHorizontal: spacing.md,
    marginTop: spacing.lg,
    gap: GRID_GAP,
  },
  row: { flexDirection: 'row', gap: GRID_GAP },
  tile: {
    flex: 1,
    aspectRatio: TILE_ASPECT,
    borderRadius: TILE_RADIUS,
    overflow: 'hidden',
    backgroundColor: colors.cardDarker,
  },
  selected: { borderWidth: 2, borderColor: colors.purpleAccentGradientStart },
  pressed: { opacity: 0.85 },
  image: { width: '100%', height: '100%' },
  eventOverlay: {
    flex: 1,
    justifyContent: 'flex-end',
    paddingHorizontal: 7,
    paddingBottom: 6,
    paddingTop: 12,
    gap: 2,
  },
  eventOverlayAbsolute: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
  },
  eventTitle: {
    ...text.body,
    fontSize: 11,
    lineHeight: 14,
    fontWeight: '700',
    color: colors.white,
  },
  eventDateRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
  },
  eventDateText: {
    ...text.body,
    fontSize: 9.5,
    lineHeight: 12,
    color: 'rgba(244, 241, 247, 0.82)',
    flexShrink: 1,
  },
  fallback: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: spacing.sm,
  },
  fallbackText: {
    ...text.body,
    color: colors.white,
    fontSize: 13,
    textAlign: 'center',
  },
  spacer: { flex: 1 },
  message: {
    alignItems: 'center',
    gap: spacing.sm,
    marginTop: spacing.xxl,
    paddingHorizontal: spacing.lg,
  },
  messageText: { ...text.body, color: colors.white, opacity: 0.6, textAlign: 'center' },
});
