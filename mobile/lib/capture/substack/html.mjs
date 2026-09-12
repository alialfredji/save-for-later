const decode = (value) =>
  String(value || '').replace(
    /&(?:amp|lt|gt|quot|apos|nbsp|#\d+|#x[\da-f]+);/gi,
    (entity) => {
      const named = {
        '&amp;': '&',
        '&lt;': '<',
        '&gt;': '>',
        '&quot;': '"',
        '&apos;': "'",
        '&nbsp;': ' ',
      };
      if (named[entity.toLowerCase()]) return named[entity.toLowerCase()];
      const numeric = entity.startsWith('&#x')
        ? parseInt(entity.slice(3), 16)
        : parseInt(entity.slice(2), 10);
      return Number.isInteger(numeric) && numeric > 0 && numeric <= 0x10ffff
        ? String.fromCodePoint(numeric)
        : entity;
    },
  );

export function safeUrl(value, base) {
  try {
    const url = new URL(decode(value), base);
    if (
      !['https:', 'http:'].includes(url.protocol) ||
      url.username ||
      url.password
    )
      return null;
    return url.href;
  } catch {
    return null;
  }
}

export function imageUrl(value) {
  const url = safeUrl(value);
  if (!url || !url.startsWith('https:')) return null;
  const host = new URL(url).hostname;
  if (
    ![
      'substack-post-media.s3.amazonaws.com',
      'substack-video.s3.amazonaws.com',
      'substackcdn.com',
    ].includes(host) &&
    !host.endsWith('.substackcdn.com')
  )
    return null;
  const clean = new URL(url);
  clean.search = '';
  clean.hash = '';
  return clean.href;
}

export function htmlContent(html, base) {
  const clean = String(html || '')
    .slice(0, 2_000_000)
    .replace(
      /<(?:script|style|form|nav|header|footer|iframe|button)\b[^>]*>[\s\S]*?<\/\s*(?:script|style|form|nav|header|footer|iframe|button)\s*>/gi,
      '',
    )
    .replace(
      /<[^>]*class=["'][^"']*(?:paywall|subscribe-widget|subscription-widget)[^"']*["'][^>]*>[\s\S]*?<\/div>/gi,
      '',
    );
  const images = [];
  for (const match of clean.matchAll(/<img\b[^>]*>/gi)) {
    const source = /(?:data-attrs|src)=["']([^"']+)["']/i.exec(match[0])?.[1];
    const url = imageUrl(source);
    if (url && !images.includes(url)) images.push(url);
    if (images.length >= 50) break;
  }
  const links = [];
  for (const match of clean.matchAll(
    /<a\b[^>]*href=["']([^"']+)["'][^>]*>/gi,
  )) {
    const url = safeUrl(match[1], base);
    if (url && !links.includes(url)) links.push(url);
    if (links.length >= 100) break;
  }
  const text = decode(
    clean
      .replace(/<\s*br\s*\/?\s*>/gi, '\n')
      .replace(/<\/(?:p|h[1-6]|li|blockquote|div|figure)>/gi, '\n\n')
      .replace(/<[^>]+>/g, ''),
  )
    .replace(/[ \t]+/g, ' ')
    .replace(/\n[ \t]+/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, 100_000);
  return { text, images, links };
}

export function pageMetadata(html) {
  const meta = {};
  for (const match of String(html || '').matchAll(/<meta\b[^>]*>/gi)) {
    const tag = match[0];
    const key = /(?:property|name)=["']([^"']+)["']/i
      .exec(tag)?.[1]
      ?.toLowerCase();
    const value = /content=["']([^"']*)["']/i.exec(tag)?.[1];
    if (key && value && !meta[key]) meta[key] = decode(value);
  }
  const canonical =
    /<link\b[^>]*rel=["']canonical["'][^>]*href=["']([^"']+)["']/i.exec(
      html,
    )?.[1];
  return { ...meta, canonical: canonical && decode(canonical) };
}
