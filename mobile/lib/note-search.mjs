function normalizedText(value) {
  return typeof value === 'string'
    ? value.trim().replace(/\s+/g, ' ').toLocaleLowerCase()
    : '';
}

function urlsIn(value, urls = []) {
  if (typeof value === 'string') {
    if (/^https?:\/\//i.test(value.trim())) urls.push(value);
    return urls;
  }
  if (Array.isArray(value)) {
    for (const entry of value) urlsIn(entry, urls);
    return urls;
  }
  if (value && typeof value === 'object') {
    for (const entry of Object.values(value)) urlsIn(entry, urls);
  }
  return urls;
}

export function noteSearchText(item) {
  const content = item?.payload?.content;
  const author = item?.payload?.author;

  return [
    item?.id,
    item?.platformItemId,
    item?.annotation,
    ...(Array.isArray(item?.tags) ? item.tags : []),
    content?.title,
    content?.text,
    content?.description,
    content?.siteName,
    author?.name,
    author?.handle,
    ...urlsIn(item),
  ]
    .map(normalizedText)
    .filter(Boolean)
    .join(' ');
}

export function matchesNoteQuery(item, query) {
  const normalizedQuery = normalizedText(query);
  return !normalizedQuery || noteSearchText(item).includes(normalizedQuery);
}
