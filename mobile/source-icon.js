import { FontAwesome6 } from '@expo/vector-icons';
import { Image } from 'react-native';
import { adaptiveColor } from './lib/theme';

const BRAND_ICONS = {
  substack: require('./assets/platform-icons/substack.png'),
  reddit: require('./assets/platform-icons/reddit.png'),
  threads: require('./assets/platform-icons/threads.png'),
  linkedin: require('./assets/platform-icons/linkedin.png'),
  instagram: require('./assets/platform-icons/instagram.png'),
  youtube: require('./assets/platform-icons/youtube.png'),
  tiktok: require('./assets/platform-icons/tiktok.png'),
  twitter: require('./assets/platform-icons/x.png'),
  x: require('./assets/platform-icons/x.png'),
};

export function SourceIcon({ itemType, platform, size = 16 }) {
  if (itemType === 'note') {
    return (
      <FontAwesome6
        name="pen"
        size={size - 2}
        color={adaptiveColor('#52524f')}
      />
    );
  }

  const icon = BRAND_ICONS[platform?.toLowerCase()];
  if (icon) {
    return (
      <Image
        source={icon}
        resizeMode="contain"
        style={{
          width: size,
          height: size,
          tintColor: adaptiveColor('#52524f'),
        }}
      />
    );
  }

  return (
    <FontAwesome6 name="globe" size={size} color={adaptiveColor('#52524f')} />
  );
}
