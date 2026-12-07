import { useEffect, useState } from 'react';
import { Platform, View } from 'react-native';
import { Asset } from 'expo-asset';
import { File } from 'expo-file-system';
import { SvgXml } from 'react-native-svg';
import type { MainTabParamList } from './types';

type IconTab = keyof MainTabParamList;

const tabArtwork: Record<IconTab, { idle: number; selected: number }> = {
  Home: { idle: require('./assets/tab-home.svg'), selected: require('./assets/tab-home-selected.svg') },
  Messages: { idle: require('./assets/tab-messages.svg'), selected: require('./assets/tab-messages-selected.svg') },
  CreateEvent: { idle: require('./assets/tab-create.svg'), selected: require('./assets/tab-create-selected.svg') },
  Calendar: { idle: require('./assets/tab-calendar.svg'), selected: require('./assets/tab-calendar-selected.svg') },
  Profile: { idle: require('./assets/tab-profile.svg'), selected: require('./assets/tab-profile-selected.svg') },
};

async function readArtwork(moduleId: number): Promise<string> {
  const asset = Asset.fromModule(moduleId);
  if (Platform.OS === 'web') {
    const response = await fetch(asset.uri);
    if (!response.ok) throw new Error(`Could not load tab icon: ${response.status}`);
    return response.text();
  }

  await asset.downloadAsync();
  if (!asset.localUri) throw new Error('Tab icon has no local file');
  return new File(asset.localUri).text();
}

export function TabBarIcon({ tab, selected }: { tab: IconTab; selected: boolean }) {
  const [icons, setIcons] = useState<{ idle: string; selected: string }>();

  useEffect(() => {
    let active = true;
    const { idle, selected } = tabArtwork[tab];
    // Load both states up front so selecting a tab only swaps the SVG.
    void Promise.all([readArtwork(idle), readArtwork(selected)]).then(([idleXml, selectedXml]) => {
      if (active) setIcons({ idle: idleXml, selected: selectedXml });
    }, (error) => {
      if (active) console.warn('Could not render bottom tab icon', error);
    });
    return () => { active = false; };
  }, [tab]);

  return (
    <View pointerEvents="none" accessible={false} style={{ width: 24, height: 24, alignItems: 'center', justifyContent: 'center' }}>
      {icons && <SvgXml xml={selected ? icons.selected : icons.idle} />}
    </View>
  );
}
