import { noteDetailModel } from './note-detail-model.mjs';

function safeUrl(value) {
  try {
    const url = new URL(value);
    return ['https:', 'http:'].includes(url.protocol) ? url.toString() : null;
  } catch {
    return null;
  }
}

function imageLines(entries, resolveMediaUrl) {
  return entries.flatMap((entry, index) => {
    const url = safeUrl(
      (entry.storagePath && resolveMediaUrl?.(entry.storagePath)) ||
        entry.sourceUrl,
    );
    if (!url) return [];
    const alt = String(entry.altText || `Image ${index + 1}`)
      .replace(/[\[\]\\]/g, '')
      .replace(/\s+/g, ' ');
    return [`![${alt}](${url})`];
  });
}

function addSection(parts, heading, lines) {
  const content = lines.filter(Boolean);
  if (content.length) parts.push(`## ${heading}`, ...content);
}

export function noteDetailMarkdown(item, { resolveMediaUrl } = {}) {
  const model = noteDetailModel(item);
  const parts = [
    `# ${model.title || (model.isPersonal ? 'Note' : model.sourceName)}`,
  ];
  if (model.sourceUrl) parts.push(`[Open original](${model.sourceUrl})`);
  if (model.metrics.length) {
    parts.push(
      model.metrics
        .map(
          (metric) =>
            `${metric.label}: ${metric.value.toLocaleString('en-US')}`,
        )
        .join(' · '),
    );
  }
  if (!model.isPersonal) {
    addSection(parts, 'Read', [model.description, model.body]);
    addSection(parts, 'Images', imageLines(model.images, resolveMediaUrl));
    const transcript =
      model.transcript?.text ||
      (item.payload?.media || [])
        .map((entry) => entry.transcript?.text)
        .filter(Boolean)
        .join('\n\n');
    const video = (item.payload?.media || []).find(
      (entry) => entry.type === 'video',
    );
    if (model.hasVideo) {
      const poster = model.thumbnail
        ? {
            ...model.thumbnail,
            storagePath:
              model.thumbnail.thumbnailStoragePath ||
              (model.thumbnail.type === 'video'
                ? null
                : model.thumbnail.storagePath),
            sourceUrl:
              model.thumbnail.thumbnailSourceUrl ||
              (model.thumbnail.type === 'video'
                ? null
                : model.thumbnail.sourceUrl),
          }
        : null;
      addSection(parts, 'Video', [
        safeUrl(video?.sourceUrl),
        ...imageLines(poster ? [poster] : [], resolveMediaUrl),
      ]);
      addSection(parts, 'Transcript', [transcript]);
    }
    addSection(
      parts,
      'Comments',
      model.comments.map((comment) => {
        const author =
          comment.author?.name || comment.author?.handle || 'Comment';
        const likes =
          typeof comment.likes === 'number' ? ` · ${comment.likes} likes` : '';
        return `**${author}${likes}**\n\n${comment.text || ''}`;
      }),
    );
    for (const article of model.articles) {
      addSection(parts, article.title || 'Article', [
        article.text,
        safeUrl(article.url),
        ...imageLines(article.media || [], resolveMediaUrl),
      ]);
    }
  }
  addSection(parts, 'Notes', [
    model.ownText,
    ...imageLines(model.ownImages, resolveMediaUrl),
    (item.tags || []).length
      ? `Tags: ${item.tags.map((tag) => `#${tag}`).join(', ')}`
      : '',
  ]);
  addSection(parts, 'Info', [
    item.createdAt ? `Saved: ${item.createdAt}` : '',
    item.updatedAt ? `Updated: ${item.updatedAt}` : '',
    item.payload?.content?.createdAt
      ? `Published: ${item.payload.content.createdAt}`
      : '',
    item.payload?.author?.name ? `Author: ${item.payload.author.name}` : '',
  ]);
  return `${parts.join('\n\n')}\n`;
}
