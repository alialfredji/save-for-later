import { FontAwesome6 } from '@expo/vector-icons';
import { adaptiveColor } from './lib/theme';

const PLATFORM_ICONS = {
  instagram: 'instagram',
  linkedin: 'linkedin',
  reddit: 'reddit',
  substack: 'newspaper',
  threads: 'threads',
  tiktok: 'tiktok',
  twitter: 'x-twitter',
  x: 'x-twitter',
  youtube: 'youtube',
};

export function SourceIcon({ itemType, platform, size = 16 }) {
  const name =
    itemType === 'note'
      ? 'note-sticky'
      : itemType === 'link'
        ? 'link'
        : PLATFORM_ICONS[platform?.toLowerCase()] || 'link';

  return (
    <FontAwesome6 name={name} size={size} color={adaptiveColor('#52524f')} />
  );
}
