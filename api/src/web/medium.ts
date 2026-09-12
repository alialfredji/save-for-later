import { load } from 'cheerio';
import { extractWebContent } from './extract.js';
import { WebIssue, type WebResponse } from './fetch.js';

function mediumArticle(sourceUrl: string) {
  const url = new URL(sourceUrl);
  if (!['medium.com', 'www.medium.com'].includes(url.hostname)) return null;
  const parts = url.pathname.split('/').filter(Boolean);
  const authorOrPublication = parts[0];
  const id = parts.at(-1)?.match(/([a-f\d]{12})$/i)?.[1];
  if (!authorOrPublication || !/^@?[a-z\d_.-]+$/i.test(authorOrPublication) || !id) return null;
  const canonical = new URL(url);
  canonical.searchParams.delete('source');
  return { id: id.toLowerCase(), feedUrl: `https://medium.com/feed/${authorOrPublication}`, canonicalUrl: canonical.href };
}

export function mediumFeedUrl(sourceUrl: string) {
  return mediumArticle(sourceUrl)?.feedUrl || null;
}

export function extractMediumFeedContent(response: WebResponse, sourceUrl: string): ReturnType<typeof extractWebContent> {
  const article = mediumArticle(sourceUrl);
  if (!article || !['text/xml', 'application/xml', 'application/rss+xml'].includes(response.contentType)) {
    throw new WebIssue('CONTENT_NOT_FOUND', 'The Medium article feed was unavailable', false);
  }
  const $ = load(response.body.toString('utf8'), { xmlMode: true });
  const item = $('item').toArray().find((entry) => $(entry).find('guid').first().text().trim().toLowerCase().endsWith(`/${article.id}`));
  if (!item) throw new WebIssue('CONTENT_NOT_FOUND', 'The Medium article was not in its public feed', false);
  const title = $(item).find('title').first().text().trim().slice(0, 10_000);
  const author = $(item).find('dc\\:creator').first().text().trim().slice(0, 2_000);
  const published = new Date($(item).find('pubDate').first().text().trim());
  const contentHtml = $(item).find('content\\:encoded').first().text().trim();
  if (!contentHtml) throw new WebIssue('CONTENT_NOT_FOUND', 'The Medium feed had no public article body', false);
  const page = load('<!doctype html><html><head><title></title></head><body><article></article></body></html>');
  page('title').text(title);
  page('article').html(contentHtml);
  const html = page.html();
  const extracted = extractWebContent({ finalUrl: article.canonicalUrl, contentType: 'text/html', body: Buffer.from(html), status: 200, bytes: Buffer.byteLength(html) });
  extracted.payload.content = {
    ...extracted.payload.content,
    ...(title ? { title } : {}),
    siteName: 'Medium',
    ...(!Number.isNaN(published.getTime()) ? { createdAt: published.toISOString() } : {}),
  };
  if (author) extracted.payload.author = { name: author };
  return extracted;
}
