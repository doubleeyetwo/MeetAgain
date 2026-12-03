import { useEffect, useState } from 'react';
import { Platform, View } from 'react-native';
import { Asset } from 'expo-asset';
import { File } from 'expo-file-system';
import { SvgXml } from 'react-native-svg';
import type { availabilityWindows } from '../dayAvailability';

type AvailabilityWindow = typeof availabilityWindows[number]['label'];

const artwork: Record<AvailabilityWindow, { asset: number; width: number; height: number }> = {
  Morning: { asset: require('../assets/availability-sunrise.svg'), width: 26, height: 20 },
  Afternoon: { asset: require('../assets/availability-sun.svg'), width: 20, height: 20 },
  Evening: { asset: require('../assets/availability-moon.svg'), width: 15.8, height: 15.8 },
};

// Calendar cells and the legend share one read of each bundled SVG.
const artworkLoads = new Map<number, Promise<string>>();

function loadArtwork(moduleId: number): Promise<string> {
  const cached = artworkLoads.get(moduleId);
  if (cached) return cached;

  const asset = Asset.fromModule(moduleId);
  const load = (async () => {
    if (Platform.OS === 'web') {
      const response = await fetch(asset.uri);
      if (!response.ok) throw new Error(`Could not load availability icon: ${response.status}`);
      return response.text();
    }

    await asset.downloadAsync();
    if (!asset.localUri) throw new Error('Availability icon has no local file');
    return new File(asset.localUri).text();
  })().catch((error) => {
    artworkLoads.delete(moduleId);
    throw error;
  });
  artworkLoads.set(moduleId, load);
  return load;
}

export function AvailabilityIcon({ window, size }: { window: AvailabilityWindow; size: number }) {
  const { asset, width, height } = artwork[window];
  const [loaded, setLoaded] = useState<{ asset: number; xml: string }>();
  const scale = size / Math.max(width, height);

  useEffect(() => {
    let active = true;
    void loadArtwork(asset).then((xml) => {
      if (active) setLoaded({ asset, xml });
    }, (error) => {
      if (active) console.warn('Could not render calendar availability icon', error);
    });
    return () => { active = false; };
  }, [asset]);

  return (
    <View pointerEvents="none" accessible={false} style={{ width: size, height: size }}>
      {loaded?.asset === asset && (
        <View style={{
          position: 'absolute',
          left: (size - width) / 2,
          top: (size - height) / 2,
          width,
          height,
          transform: [{ scale }],
        }}>
          <SvgXml xml={loaded.xml} />
        </View>
      )}
    </View>
  );
}
