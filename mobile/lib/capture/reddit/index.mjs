const REDDIT_HOSTS = new Set([
  'reddit.com',
  'www.reddit.com',
  'old.reddit.com',
  'new.reddit.com',
  'np.reddit.com',
  'redd.it',
]);

function redditUrl(value) {
  try {
    const url = new URL(value);
    if (
      url.protocol !== 'https:' ||
      url.username ||
      url.password ||
      url.port ||
      !REDDIT_HOSTS.has(url.hostname.toLowerCase())
    )
      return null;
    return url;
  } catch {
    return null;
  }
}

export function identifyRedditUrl(value) {
  const url = redditUrl(value);
  if (!url) return null;
  const parts = url.pathname.split('/').filter(Boolean);
  let postId = null;
  if (url.hostname === 'redd.it' && parts.length === 1) {
    postId = parts[0];
  } else if (parts[0]?.toLowerCase() === 'comments' && parts[1]) {
    postId = parts[1];
  } else if (
    parts[0]?.toLowerCase() === 'r' &&
    parts[1] &&
    parts[2]?.toLowerCase() === 'comments' &&
    parts[3]
  ) {
    postId = parts[3];
  } else if (
    parts[0]?.toLowerCase() === 'r' &&
    parts[1] &&
    parts[2]?.toLowerCase() === 's' &&
    /^[A-Za-z0-9]{6,32}$/.test(parts[3] || '') &&
    parts.length === 4
  ) {
    return {
      platform: 'reddit',
      objectType: 'post',
      platformItemId: null,
      sourceUrl: value,
      canonicalUrl: null,
    };
  }
  if (!postId || !/^[a-z0-9]{3,12}$/i.test(postId)) return null;
  postId = postId.toLowerCase();
  return {
    platform: 'reddit',
    objectType: 'post',
    platformItemId: postId,
    sourceUrl: value,
    canonicalUrl: `https://www.reddit.com/comments/${postId}/`,
  };
}

export function canHandleRedditUrl(value) {
  return Boolean(identifyRedditUrl(value));
}

export async function enrichRedditUrl(value, { redditCapture } = {}) {
  if (!canHandleRedditUrl(value)) throw new Error('Invalid Reddit post URL.');
  if (!redditCapture) throw new Error('Reddit capture API is unavailable.');
  return redditCapture(value);
}
