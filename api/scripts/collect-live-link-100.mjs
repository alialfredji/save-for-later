/* global AbortSignal, URL, console, fetch */
import { load } from 'cheerio';

const groups = [
  { category: 'google-news', source: 'Google News', url: 'https://news.google.com/rss/search?q=technology+newsletter&hl=en-US&gl=US&ceid=US:en', count: 10 },
  { category: 'medium', source: 'Medium technology', url: 'https://medium.com/feed/tag/technology', count: 5 },
  { category: 'medium', source: 'Medium programming', url: 'https://medium.com/feed/tag/programming', count: 5 },
  { category: 'medium', source: 'Medium design', url: 'https://medium.com/feed/tag/design', count: 5 },
  { category: 'newsletter', source: 'Platformer', url: 'https://www.platformer.news/feed', count: 4 },
  { category: 'newsletter', source: "Lenny's Newsletter", url: 'https://www.lennysnewsletter.com/feed', count: 4 },
  { category: 'newsletter', source: 'One Useful Thing', url: 'https://www.oneusefulthing.org/feed', count: 4 },
  { category: 'newsletter', source: 'Stratechery', url: 'https://stratechery.com/feed/', count: 4 },
  { category: 'newsletter', source: 'Noahpinion', url: 'https://www.noahpinion.blog/feed', count: 4 },
  { category: 'newsletter', source: 'Benedict Evans', url: 'https://www.ben-evans.com/benedictevans?format=rss', count: 4 },
  { category: 'general', source: 'The Verge', url: 'https://www.theverge.com/rss/index.xml', count: 4 },
  { category: 'general', source: 'Ars Technica', url: 'https://feeds.arstechnica.com/arstechnica/index', count: 4 },
  { category: 'general', source: 'Cloudflare', url: 'https://blog.cloudflare.com/rss/', count: 4 },
  { category: 'general', source: 'Smashing Magazine', url: 'https://www.smashingmagazine.com/feed/', count: 4 },
  { category: 'general', source: 'MDN', url: 'https://developer.mozilla.org/en-US/blog/rss.xml', count: 4 },
  { category: 'general', source: 'IETF', url: 'https://www.ietf.org/blog/feed/', count: 4 },
  { category: 'general', source: 'NASA', url: 'https://www.nasa.gov/feed/', count: 4 },
  { category: 'general', source: 'GitHub Blog', url: 'https://github.blog/feed/', count: 4 },
  { category: 'general', source: 'W3C', url: 'https://www.w3.org/blog/feed/', count: 4 },
];

async function get(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(15_000), headers: { 'user-agent': 'Mozilla/5.0' } });
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
  return response.text();
}

function itemLinks(xml) {
  const $ = load(xml, { xmlMode: true });
  const items = $('item, entry').toArray();
  return items.map((item) => {
    const link = $(item).find('link[rel="alternate"]').first().attr('href')
      || $(item).find('link').first().attr('href')
      || $(item).find('link').first().text().trim();
    const title = $(item).find('title').first().text().trim();
    return { link, title };
  }).filter(({ link }) => Boolean(link));
}

const seen = new Set();
const corpus = [];
for (const group of groups) {
  const xml = await get(group.url);
  let added = 0;
  for (const { link, title } of itemLinks(xml)) {
    let url;
    try { url = new URL(link); } catch { continue; }
    if (url.protocol === 'http:') url.protocol = 'https:';
    if (url.protocol !== 'https:' || seen.has(url.href)) continue;
    seen.add(url.href);
    corpus.push({ category: group.category, source: group.source, title, url: url.href });
    added += 1;
    if (added === group.count) break;
  }
  if (added !== group.count) throw new Error(`${group.source}: expected ${group.count} links, found ${added}`);
}

const ids = JSON.parse(await get('https://hacker-news.firebaseio.com/v0/topstories.json'));
for (const id of ids.slice(0, 15)) {
  const item = JSON.parse(await get(`https://hacker-news.firebaseio.com/v0/item/${id}.json`));
  corpus.push({ category: 'hacker-news', source: 'Hacker News', title: item.title, url: `https://news.ycombinator.com/item?id=${id}` });
}

if (corpus.length !== 100 || new Set(corpus.map(({ url }) => url)).size !== 100) throw new Error('The live corpus must contain 100 distinct URLs');
console.log(JSON.stringify(corpus, null, 2));
