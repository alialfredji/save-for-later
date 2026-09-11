import type { CanonicalPayload } from '../contracts/saved-item.js';

export type MediaRole = 'image' | 'thumbnail' | 'avatar';
export type MediaCandidate = { fieldPath: string; mediaId: string | null; role: MediaRole; sourceUrl: string };

export function collectMediaCandidates(payload: CanonicalPayload): MediaCandidate[] {
  const candidates: MediaCandidate[] = [];
  if (payload.author?.avatar?.sourceUrl && !payload.author.avatar.storagePath) {
    candidates.push({ fieldPath: 'author.avatar.storagePath', mediaId: null, role: 'avatar', sourceUrl: payload.author.avatar.sourceUrl });
  }
  for (const [index, media] of (payload.media ?? []).entries()) {
    if ((media.type === 'image' || media.type === 'thumbnail') && media.sourceUrl && !media.storagePath) {
      candidates.push({ fieldPath: `media.${index}.storagePath`, mediaId: media.id, role: media.type, sourceUrl: media.sourceUrl });
    }
    if (media.thumbnailSourceUrl && !media.thumbnailStoragePath) {
      candidates.push({ fieldPath: `media.${index}.thumbnailStoragePath`, mediaId: media.id, role: 'thumbnail', sourceUrl: media.thumbnailSourceUrl });
    }
  }
  return candidates;
}
