import { payloadSchema } from '../../contracts/saved-item.js';

type Identity = { platform: 'reddit'; objectType: 'post'; platformItemId: string; sourceUrl: string; canonicalUrl: string };

function string(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function decode(value: unknown): string | undefined {
  return string(value)?.replace(/&(?:amp|quot|apos|lt|gt);/g, (entity) =>
    ({ '&amp;': '&', '&quot;': '"', '&apos;': "'", '&lt;': '<', '&gt;': '>' })[entity] || entity);
}

export function normalizeRedditOEmbed(identity: Identity, value: unknown,
  capturedAt = new Date().toISOString(), feedIssue = 'REDDIT_PREVIEW_ONLY') {
  const embed = value && typeof value === 'object' ? value as Record<string, unknown> : {};
  const title = decode(embed.title);
  if (string(embed.provider_name)?.toLowerCase() !== 'reddit' || !title)
    throw new Error('Reddit public preview is invalid');
  const name = string(embed.author_name);
  const payload = payloadSchema.parse({
    schemaVersion: 1,
    content: { text: title },
    ...(name && name !== '[deleted]' ? { author: {
      name, handle: `u/${name}`, profileUrl: `https://www.reddit.com/user/${encodeURIComponent(name)}/`,
    } } : {}),
    processing: { processorVersion: 1, attempts: 1, lastAttemptAt: capturedAt,
      issues: [{ stage: 'extraction', code: feedIssue,
        message: feedIssue === 'REDDIT_FEED_RATE_LIMITED'
          ? 'Reddit rate-limited the public feed. Only a title and author were available; retry missing context later.'
          : 'The public feed was unavailable. Only a title and author were available; retry missing context later.',
        retryable: true }] },
  });
  return { identity, payload, processStatus: 'partial' as const };
}
