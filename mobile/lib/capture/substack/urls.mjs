const TRACKING_KEYS = new Set([
  'r',
  'utm_source',
  'utm_medium',
  'utm_campaign',
  'utm_content',
]);

export function substackUrl(value) {
  try {
    const url = new URL(value);
    const host = url.hostname.toLowerCase();
    if (
      url.protocol !== 'https:' ||
      url.username ||
      url.password ||
      url.port ||
      !/^(?:[a-z0-9-]+\.)*substack\.com$/.test(host)
    )
      return null;
    if (
      host !== 'substack.com' &&
      host !== 'www.substack.com' &&
      host !== 'open.substack.com' &&
      !/^[a-z0-9-]+\.substack\.com$/.test(host)
    )
      return null;
    url.hostname = host;
    url.hash = '';
    for (const key of [...url.searchParams.keys()])
      if (TRACKING_KEYS.has(key.toLowerCase())) url.searchParams.delete(key);
    return url;
  } catch {
    return null;
  }
}

export function identifySubstackUrl(value) {
  const url = substackUrl(value);
  if (!url) return null;
  const host = url.hostname;
  const path = url.pathname;
  let objectType;
  let platformItemId = null;
  let slug = null;
  let publication = null;
  let channelId = null;
  let threadId = null;
  let match;
  if ((match = /^\/@[a-zA-Z0-9_-]+\/note\/([cp])-(\d+)\/?$/.exec(path))) {
    objectType = match[1] === 'c' ? 'note' : 'article';
    platformItemId = `${match[1] === 'c' ? 'note' : 'post'}:${match[2]}`;
  } else if (
    (match = /^\/profile\/\d+-[a-zA-Z0-9_-]+\/note\/([cp])-(\d+)\/?$/.exec(
      path,
    ))
  ) {
    objectType = match[1] === 'c' ? 'note' : 'article';
    platformItemId = `${match[1] === 'c' ? 'note' : 'post'}:${match[2]}`;
  } else if ((match = /^\/home\/post\/p-(\d+)\/?$/.exec(path))) {
    objectType = 'article';
    platformItemId = `post:${match[1]}`;
  } else if (
    (match = /^\/chat\/(\d+)\/post\/([0-9a-f-]{36})\/?$/i.exec(path))
  ) {
    objectType = 'chat_thread';
    channelId = match[1];
    threadId = match[2].toLowerCase();
    platformItemId = `chat:${threadId}`;
  } else if (
    (match = /^\/chat\/group\/([0-9a-f-]{36})\/post\/([0-9a-f-]{36})\/?$/i.exec(
      path,
    ))
  ) {
    objectType = 'chat_thread';
    channelId = match[1].toLowerCase();
    threadId = match[2].toLowerCase();
    platformItemId = `chat:${threadId}`;
  } else if (
    host === 'open.substack.com' &&
    (match = /^\/pub\/([a-z0-9-]+)\/p\/([a-z0-9-]+)\/?$/i.exec(path))
  ) {
    objectType = 'article';
    publication = match[1].toLowerCase();
    slug = match[2];
  } else if (
    !['substack.com', 'www.substack.com', 'open.substack.com'].includes(host) &&
    (match = /^\/p\/([a-z0-9-]+)\/?$/i.exec(path))
  ) {
    objectType = 'article';
    publication = host.slice(0, -'.substack.com'.length);
    slug = match[1];
  } else return null;
  return {
    platform: 'substack',
    objectType,
    platformItemId,
    sourceUrl: String(value),
    canonicalUrl: url.href,
    slug,
    publication,
    channelId,
    threadId,
  };
}

export const canHandleSubstackUrl = (value) =>
  Boolean(identifySubstackUrl(value));
