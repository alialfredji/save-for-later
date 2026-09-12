const METRICS = [
  ['score', 'Score', 'arrow-up-outline'],
  ['views', 'Views', 'eye-outline'],
  ['likes', 'Likes', 'heart-outline'],
  ['comments', 'Comments', 'chatbubble-outline'],
  ['reposts', 'Reposts', 'repeat-outline'],
  ['shares', 'Shares', 'arrow-redo-outline'],
  ['quotes', 'Quotes', 'chatbox-ellipses-outline'],
  ['saves', 'Saves', 'bookmark-outline'],
];

const PLATFORM_NAMES = {
  instagram: 'Instagram',
  linkedin: 'LinkedIn',
  reddit: 'Reddit',
  substack: 'Substack',
  threads: 'Threads',
  tiktok: 'TikTok',
  twitter: 'X',
  youtube: 'YouTube',
};

function safeHttpUrl(value) {
  try {
    const url = new URL(value);
    return ['http:', 'https:'].includes(url.protocol) ? url.toString() : null;
  } catch {
    return null;
  }
}

function cleanCaptureText(value) {
  // Public captures sometimes contain lightweight Markdown emphasis markers.
  return value?.trim().replace(/\*\*([^*]+)\*\*/g, '$1') || '';
}

function genericSocialSummary(value) {
  // Some captures substitute an author-based placeholder for missing post text.
  return /^.{1,80}? posted (?:images? )?on (?:LinkedIn|Threads|Instagram|X|Twitter|TikTok|Facebook)\.?$/i.test(
    value,
  );
}

function urlOnly(value) {
  return /^https?:\/\/\S+$/i.test(value);
}

export function noteDetailModel(item) {
  const payload = item.payload || {};
  const content = payload.content || {};
  const isPersonal = item.itemType === 'note';
  const sourceUrl = isPersonal
    ? null
    : safeHttpUrl(
        item.sourceUrl ||
          payload.resolved_url ||
          payload.capture?.submitted_url ||
          payload.submitted_url ||
          item.canonicalUrl,
      );
  const media = Array.isArray(payload.media) ? payload.media : [];
  const images = media.filter(
    (entry) => entry.type === 'image' || entry.type === 'gif',
  );
  const video = media.find((entry) => entry.type === 'video');
  const thumbnail =
    video ||
    media.find((entry) => entry.type === 'thumbnail' || entry.type === 'gif');
  const hasTranscript = Boolean(
    payload.transcript && payload.transcript.state !== 'not_applicable',
  );
  const hasVideo = Boolean(
    video || hasTranscript || item.platform === 'youtube',
  );
  const comments = payload.comments?.items || [];
  const articles = payload.articles || [];
  const ownImages = isPersonal ? images : payload.annotationMedia || [];
  const ownText = item.annotation?.trim() || '';
  const capturedTitle = cleanCaptureText(content.title);
  const titleIsUrl = item.itemType === 'social' && urlOnly(capturedTitle);
  const titleIsCaption =
    item.itemType === 'social' &&
    !titleIsUrl &&
    (capturedTitle.length > 110 || capturedTitle.includes('\n'));
  const articleTitle = cleanCaptureText(articles[0]?.title);
  const title =
    isPersonal ||
    titleIsCaption ||
    (item.itemType === 'social' && genericSocialSummary(capturedTitle))
      ? ''
      : titleIsUrl
        ? urlOnly(articleTitle)
          ? ''
          : articleTitle
        : capturedTitle;
  const sourceText = cleanCaptureText(content.text);
  const readableSourceText =
    item.itemType === 'social' &&
    (genericSocialSummary(sourceText) || urlOnly(sourceText))
      ? ''
      : sourceText;
  const description = cleanCaptureText(content.description);
  const candidateBody = isPersonal
    ? ownText
    : titleIsCaption
      ? readableSourceText || capturedTitle
      : item.itemType === 'link'
        ? readableSourceText || description
        : readableSourceText;
  const body =
    !isPersonal && title && candidateBody.startsWith(`${title}\n`)
      ? candidateBody.slice(title.length).trim()
      : !isPersonal && candidateBody === title
        ? ''
        : candidateBody;
  const subtitle =
    item.itemType === 'link' &&
    description &&
    body !== description &&
    !body.startsWith(description)
      ? description
      : '';
  const metrics = METRICS.flatMap(([key, label, icon]) => {
    const value = payload.engagement?.[key];
    return typeof value === 'number' && Number.isFinite(value)
      ? [{ key, label, icon, value }]
      : [];
  });
  const tabs = ['Read'];
  if (!isPersonal) tabs.push('My notes');
  if (images.length) tabs.push('Images');
  if (hasVideo) tabs.push('Video');
  if (comments.length) tabs.push('Comments');
  if (articles.length) tabs.push('Article');
  tabs.push('Info');

  return {
    body,
    comments,
    description: subtitle,
    hasVideo,
    images,
    isPersonal,
    metrics,
    ownImages,
    ownText,
    articles,
    sourceUrl,
    sourceName: isPersonal
      ? 'Note'
      : content.siteName || PLATFORM_NAMES[item.platform] || 'Link',
    tabs,
    thumbnail,
    title,
    transcript: payload.transcript,
  };
}
