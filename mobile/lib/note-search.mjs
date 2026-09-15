function normalizedText(value) {
  return typeof value === 'string'
    ? value.trim().replace(/\s+/g, ' ').toLocaleLowerCase()
    : '';
}

export function noteSearchText(item) {
  const content = item?.payload?.content;
  const author = item?.payload?.author;

  return [
    item?.annotation,
    ...(Array.isArray(item?.tags) ? item.tags : []),
    content?.title,
    content?.text,
    content?.description,
    content?.siteName,
    author?.name,
    author?.handle,
  ]
    .map(normalizedText)
    .filter(Boolean)
    .join(' ');
}

export function matchesNoteQuery(item, query) {
  const normalizedQuery = normalizedText(query);
  return !normalizedQuery || noteSearchText(item).includes(normalizedQuery);
}
