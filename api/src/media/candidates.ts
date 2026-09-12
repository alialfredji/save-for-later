import type { CanonicalPayload } from '../contracts/saved-item.js';

export type MediaRole = 'image' | 'thumbnail' | 'avatar';
export type MediaCandidate = { fieldPath: string; mediaId: string | null; role: MediaRole; sourceUrl: string };

export function collectMediaCandidates(payload: CanonicalPayload): MediaCandidate[] {
  const candidates: MediaCandidate[] = [];
  if (payload.author?.avatar?.sourceUrl && !payload.author.avatar.storagePath) {
    candidates.push({ fieldPath: 'author.avatar.storagePath', mediaId: null, role: 'avatar', sourceUrl: payload.author.avatar.sourceUrl });
  }
  const addMedia = (entries: NonNullable<CanonicalPayload['media']>, path: string) => {
    for (const [index, media] of entries.entries()) {
      if ((media.type === 'image' || media.type === 'thumbnail') && media.sourceUrl && !media.storagePath) {
        candidates.push({ fieldPath: `${path}.${index}.storagePath`, mediaId: media.id, role: media.type, sourceUrl: media.sourceUrl });
      }
      if (media.thumbnailSourceUrl && !media.thumbnailStoragePath) {
        candidates.push({ fieldPath: `${path}.${index}.thumbnailStoragePath`, mediaId: media.id, role: 'thumbnail', sourceUrl: media.thumbnailSourceUrl });
      }
    }
  };
  addMedia(payload.media ?? [], 'media');
  for (const [index, comment] of (payload.comments?.items ?? []).entries())
    addMedia(comment.media ?? [], `comments.items.${index}.media`);
  for (const [index, article] of (payload.articles ?? []).entries())
    addMedia(article.media ?? [], `articles.${index}.media`);
  return candidates;
}
