const sourceMatchers = [
  [
    'YouTube',
    /(^|\.)youtube\.com$|(^|\.)youtu\.be$|(^|\.)youtube-nocookie\.com$/,
  ],
  ['X', /(^|\.)x\.com$|(^|\.)twitter\.com$|^t\.co$/],
  ['LinkedIn', /(^|\.)linkedin\.com$|^lnkd\.in$/],
  ['Instagram', /(^|\.)instagram\.com$|(^|\.)instagr\.am$|^ig\.me$/],
  ['Threads', /(^|\.)threads\.com$|(^|\.)threads\.net$/],
  ['TikTok', /(^|\.)tiktok\.com$/],
  ['Substack', /(^|\.)substack\.com$/],
  ['Reddit', /(^|\.)reddit\.com$|(^|\.)redd\.it$|^reddit\.app\.link$/],
  ['Pinterest', /(^|\.)pinterest\.[a-z.]+$|^pin\.it$/],
];

function findUrl(payloads) {
  for (const payload of payloads) {
    for (const value of [payload?.value, payload?.contentUri]) {
      if (typeof value !== 'string') {
        continue;
      }

      const match = value.match(/https?:\/\/[^\s]+/i);
      if (match) {
        return match[0];
      }
    }
  }

  return null;
}

function inferSource(url) {
  if (!url) {
    return 'Unknown';
  }

  try {
    const hostname = new URL(url).hostname.toLowerCase();
    return (
      sourceMatchers.find(([, matcher]) => matcher.test(hostname))?.[0] ||
      'Safari'
    );
  } catch {
    return 'Unknown';
  }
}

function serializeError(error) {
  if (!error) {
    return null;
  }

  return {
    name: error.name || 'Error',
    message: error.message || String(error),
  };
}

export function buildShareCapture({
  sharedPayloads,
  resolvedSharedPayloads,
  error,
}) {
  const url = findUrl([...sharedPayloads, ...resolvedSharedPayloads]);
  const source = inferSource(url);
  const capturedAt = new Date().toISOString();

  return {
    kind: 'share_capture',
    text: [`Share capture · ${source}`, url].filter(Boolean).join('\n'),
    source,
    captured_at: capturedAt,
    expo: {
      shared_payloads: sharedPayloads,
      resolved_shared_payloads: resolvedSharedPayloads,
      resolution_error: serializeError(error),
    },
  };
}
