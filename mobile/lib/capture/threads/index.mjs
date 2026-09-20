import { publicJson } from '../raw-extraction.mjs';

const HOSTS = new Set([
  'threads.com',
  'www.threads.com',
  'm.threads.com',
  'threads.net',
  'www.threads.net',
  'm.threads.net',
]);
const MAX_PAGE = 5 * 1024 * 1024;
const MAX_REPLIES = 50;

function publicUrl(value, base) {
  try {
    const url = new URL(value, base);
    const host = url.hostname;
    if (
      !/^https?:$/.test(url.protocol) ||
      url.username ||
      url.password ||
      url.port ||
      !host.includes('.') ||
      host.endsWith('.local') ||
      host.endsWith('.localhost') ||
      host.includes(':') ||
      /^[\d.]+$/.test(host)
    )
      return null;
    return url.href;
  } catch {
    return null;
  }
}

export function identifyThreadsUrl(value) {
  const href = publicUrl(value);
  if (!href) return null;
  const url = new URL(href);
  if (!HOSTS.has(url.hostname)) return null;
  const parts = url.pathname.split('/').filter(Boolean);
  const account = parts[0]?.startsWith('@') ? parts[0].slice(1) : null;
  const postIndex = parts.indexOf('post');
  const objectType =
    postIndex >= 0 && parts[postIndex + 1]
      ? 'post'
      : parts[0] === 'share'
        ? 'share'
        : account
          ? 'profile'
          : parts[0] === 't'
            ? 'topic'
            : parts[0] === 'f'
              ? 'feed'
              : 'page';
  const objectId =
    objectType === 'post'
      ? parts[postIndex + 1]
      : objectType === 'profile'
        ? account
        : parts.at(-1) || null;
  url.protocol = 'https:';
  url.hostname = 'www.threads.com';
  url.hash = '';
  if (objectType === 'post')
    url.pathname = `${account ? `/@${account}` : ''}/post/${objectId}`;
  for (const key of [...url.searchParams.keys()])
    if (/^(utm_|xmt$|igsh|fbclid$)/i.test(key)) url.searchParams.delete(key);
  return {
    platform: 'threads',
    objectType,
    objectId,
    account,
    canonicalUrl: url.href,
  };
}

export function canHandleThreadsUrl(value) {
  return Boolean(identifyThreadsUrl(value));
}

function decode(value = '') {
  return String(value).replace(
    /&(?:amp|quot|apos|lt|gt|#\d+|#x[\da-f]+);/gi,
    (entity) => {
      const known = {
        '&amp;': '&',
        '&quot;': '"',
        '&apos;': "'",
        '&lt;': '<',
        '&gt;': '>',
      };
      if (known[entity.toLowerCase()]) return known[entity.toLowerCase()];
      const number = /^&#x/i.test(entity)
        ? parseInt(entity.slice(3), 16)
        : parseInt(entity.slice(2), 10);
      return number > 0 && number <= 0x10ffff
        ? String.fromCodePoint(number)
        : entity;
    },
  );
}

function walk(value, callback, depth = 0) {
  if (!value || typeof value !== 'object' || depth > 35) return;
  callback(value);
  Object.values(value).forEach((child) => walk(child, callback, depth + 1));
}

function timestamp(value) {
  if (!value) return null;
  const date = new Date(typeof value === 'number' ? value * 1000 : value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function contentOf(post) {
  const info = post.text_post_app_info || {};
  const body = post.caption?.text || '';
  const extraText =
    info.text_fragments
      ?.map?.((part) => part.plaintext || part.text || '')
      .filter(Boolean)
      .join('\n') || '';
  return {
    title: body.slice(0, 180) || null,
    body: [body, extraText !== body ? extraText : '']
      .filter(Boolean)
      .join('\n\n'),
    author: post.user?.full_name || post.user?.username || null,
    authorHandle: post.user?.username || null,
    authorUrl: post.user?.username
      ? `https://www.threads.com/@${encodeURIComponent(post.user.username)}`
      : null,
    publishedAt: timestamp(post.taken_at),
    durationSeconds: post.video_duration || null,
    language:
      post.detected_language || post.original_lang_for_translations || null,
    stats: Object.fromEntries(
      Object.entries({
        likes: post.like_count,
        replies: info.direct_reply_count,
        reposts: info.repost_count,
        quotes: info.quote_count,
        views: info.impression_count,
      }).filter(([, value]) => value !== null && value !== undefined),
    ),
  };
}

function mediaOf(post) {
  const media = [];
  for (const node of post.carousel_media || [post]) {
    const thumbnailUrl = publicUrl(
      node.image_versions2?.candidates?.[0]?.url || node.display_url,
    );
    const video = node.video_versions?.[0]?.url || node.video_url;
    const remoteUrl = publicUrl(video || thumbnailUrl);
    if (remoteUrl)
      media.push({
        kind: video ? 'video' : 'image',
        position: media.length,
        remoteUrl,
        thumbnailUrl,
        id: node.pk || node.id || null,
        width: node.original_width || null,
        height: node.original_height || null,
        altText: node.accessibility_caption || null,
        durationSeconds: node.video_duration || null,
      });
  }
  const audio = publicUrl(post.audio?.audio_src || post.audio?.url);
  if (audio)
    media.push({ kind: 'audio', position: media.length, remoteUrl: audio });
  return media;
}

function transcriptOf(post, media) {
  const data = post.transcription_data;
  const segments = (Array.isArray(data?.segments) ? data.segments : []).map(
    (part) => ({
      text: part.text || '',
      startSeconds: Number(part.start_time || part.start || 0),
      endSeconds: Number(part.end_time || part.end || 0),
    }),
  );
  const text =
    data?.text ||
    data?.transcript ||
    segments.map((part) => part.text).join(' ') ||
    post.seo_transcript_for_related_post;
  return typeof text === 'string' && text
    ? {
        state: 'complete',
        text,
        segments,
        engine: 'threads_public_transcript',
        language: data?.language || null,
      }
    : {
        state: media.some((item) => ['video', 'audio'].includes(item.kind))
          ? 'unavailable'
          : 'not_applicable',
        text: '',
        segments: [],
        reason:
          'No public transcript exposed; local media transcription is a separate job.',
      };
}

function relationsOf(post) {
  const info = post.text_post_app_info || {};
  const urls = contentOf(post).body.match(/https?:\/\/[^\s<>"']+/g) || [];
  const link = info.link_preview_attachment || info.link_preview_response;
  if (link?.url) urls.push(link.url);
  const relations = [
    ...new Set(
      urls.map((url) => publicUrl(url.replace(/[),.!]+$/, ''))).filter(Boolean),
    ),
  ].map((url) => ({
    type: 'linked_page',
    canonicalUrl: url,
    title: link?.url === url ? link.title || null : null,
    description:
      link?.url === url ? link.summary || link.description || null : null,
  }));
  const share = info.share_info || {};
  for (const [type, quoted] of [
    ['quoted_post', share.quoted_post || share.quoted_attachment_post],
    ['reposted_post', share.reposted_post],
  ]) {
    if (!quoted?.code || !quoted.user?.username) continue;
    const media = mediaOf(quoted);
    relations.push({
      type,
      platform: 'threads',
      objectId: quoted.code,
      canonicalUrl: `https://www.threads.com/@${quoted.user.username}/post/${quoted.code}`,
      content: contentOf(quoted),
      media,
      transcript: transcriptOf(quoted, media),
    });
  }
  return relations;
}

export function parseThreadsPage(html, identity) {
  const metadata = {};
  for (const match of html.matchAll(/<meta\b[^>]*>/gi)) {
    const attrs = Object.fromEntries(
      [...match[0].matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)].map(
        (m) => [m[1].toLowerCase(), decode(m[2] ?? m[3])],
      ),
    );
    if (/^(og:|description$|author$)/.test(attrs.property || attrs.name || ''))
      metadata[attrs.property || attrs.name] = attrs.content;
  }
  let root;
  let profile;
  let structured;
  const conversations = [];
  const modernConnections = [];
  const modernPostData = [];
  for (const match of html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      walk(JSON.parse(match[1]), (value) => {
        if (
          value.code === identity.objectId &&
          value.user &&
          (value.caption || value.text_post_app_info) &&
          (!root || Object.keys(value).length > Object.keys(root).length)
        )
          root = value;
        if (value.id && value.text_post_app_info) modernPostData.push(value);
        if (
          identity.objectType === 'profile' &&
          value.username === identity.account &&
          (!profile || Object.keys(value).length > Object.keys(profile).length)
        )
          profile = value;
        if (
          ['SocialMediaPosting', 'VideoObject', 'Article'].includes(
            value['@type'],
          )
        )
          structured ||= value;
        // Only a conversation connection containing this root is eligible. relatedPosts are recommendations.
        if (
          Array.isArray(value.edges) &&
          value.edges.some((edge) =>
            edge.node?.thread_items?.some(
              (item) => item.post?.code === identity.objectId,
            ),
          )
        )
          conversations.push(value);
      });
    } catch {
      /* Never execute page scripts; malformed JSON is ignored. */
    }
  }
  const rootId = String(root?.pk || root?.id || '').split('_')[0];
  for (const post of modernPostData) {
    if (!rootId || String(post.id).split('_')[0] !== rootId) continue;
    const info = post.text_post_app_info;
    for (const connection of [
      info.self_thread?.posts,
      info.direct_replies,
      info.pinned_replies,
    ])
      if (Array.isArray(connection?.edges)) modernConnections.push(connection);
  }
  const content = root
    ? contentOf(root)
    : {
        title:
          structured?.headline ||
          structured?.name ||
          metadata['og:title'] ||
          null,
        body:
          profile?.biography ||
          structured?.articleBody ||
          structured?.description ||
          metadata['og:description'] ||
          metadata.description ||
          '',
        author:
          profile?.full_name ||
          profile?.username ||
          structured?.author?.name ||
          null,
        authorHandle: profile?.username || identity.account,
        publishedAt: timestamp(
          structured?.datePublished || structured?.uploadDate,
        ),
        stats:
          profile?.follower_count === undefined
            ? {}
            : { followers: profile.follower_count },
      };
  const media = root ? mediaOf(root) : [];
  if (!root) {
    const video = publicUrl(
      structured?.contentUrl ||
        metadata['og:video:secure_url'] ||
        metadata['og:video'],
    );
    const image = publicUrl(metadata['og:image']);
    if (video || image)
      media.push({
        kind: video ? 'video' : 'image',
        position: 0,
        remoteUrl: video || image,
        thumbnailUrl: image,
      });
  }
  const relations = root ? relationsOf(root) : [];
  if (profile?.bio_links)
    for (const link of profile.bio_links)
      if (publicUrl(link.url))
        relations.push({
          type: 'linked_page',
          canonicalUrl: publicUrl(link.url),
          title: link.title || null,
        });
  const replies = new Map();
  const addReply = (post, threadIndex, positionInThread, parent) => {
    if (
      !post?.code ||
      post.code === identity.objectId ||
      replies.has(post.code)
    )
      return;
    const media = mediaOf(post);
    replies.set(post.code, {
      threadIndex,
      positionInThread,
      id: post.pk || post.id || post.code,
      parentId: parent?.pk || parent?.id || parent?.code || null,
      objectId: post.code,
      canonicalUrl: post.user?.username
        ? `https://www.threads.com/@${post.user.username}/post/${post.code}`
        : null,
      type:
        post.text_post_app_info?.is_reply === false
          ? 'thread_root'
          : post.user?.username === root?.user?.username
            ? 'author_continuation'
            : 'reply',
      replyToAuthor: post.text_post_app_info?.reply_to_author?.username || null,
      content: contentOf(post),
      media,
      transcript: transcriptOf(post, media),
      relations: relationsOf(post),
    });
  };
  for (const connection of conversations)
    for (const [threadIndex, edge] of connection.edges.entries()) {
      const threadItems = edge.node?.thread_items || [];
      const savedPosition = threadItems.findIndex(
        (entry) => entry.post?.code === identity.objectId,
      );
      for (const [positionInThread, item] of threadItems.entries()) {
        const post = item.post;
        // A shared reply can expose its parent and siblings. They are not replies to it.
        if (
          root?.text_post_app_info?.is_reply &&
          (savedPosition < 0 || positionInThread <= savedPosition)
        )
          continue;
        const parent = threadItems[positionInThread - 1]?.post;
        addReply(post, threadIndex, positionInThread, parent || root);
      }
    }
  for (const [threadIndex, connection] of modernConnections.entries())
    for (const [positionInThread, edge] of connection.edges.entries())
      addReply(
        edge.node?.post || edge.node,
        threadIndex,
        positionInThread,
        root,
      );
  const truncated =
    replies.size > MAX_REPLIES ||
    [...conversations, ...modernConnections].some(
      (connection) => connection.page_info?.has_next_page !== false,
    );
  const generic =
    /^(threads|log in|login|sign up)(?:\s*[•|–-].*)?$/i.test(
      content.title?.trim() || '',
    ) || /^(say more with threads|log in to threads)/i.test(content.body);
  return {
    useful: Boolean(
      root || profile || (!generic && (content.title || content.body)),
    ),
    content,
    media,
    relations,
    transcript: root
      ? transcriptOf(root, media)
      : transcriptOf(
          { transcription_data: { text: structured?.transcript } },
          media,
        ),
    conversation: {
      scope: 'public_thread_context',
      state:
        conversations.length || modernConnections.length
          ? 'partial'
          : 'unavailable',
      reason:
        conversations.length || modernConnections.length
          ? 'Only conversation items exposed in public HTML are captured; a shared reply may include its parent and sibling replies. No authenticated pagination.'
          : 'No public conversation connection was exposed.',
      truncated,
      capturedCount: Math.min(replies.size, MAX_REPLIES),
      reportedReplyCount: root?.text_post_app_info?.direct_reply_count ?? null,
      items: [...replies.values()].slice(0, MAX_REPLIES),
    },
    canonicalUrl: identifyThreadsUrl(root?.canonical_url || metadata['og:url'])
      ?.canonicalUrl,
    raw: {
      metadata,
      postId: root?.pk || root?.id || null,
      shortcode: root?.code || null,
      mediaIds: (root?.carousel_media || [])
        .map((item) => item.pk || item.id)
        .filter(Boolean),
      profileId: profile?.pk || profile?.id || null,
      publicConversationCount: conversations.length + modernConnections.length,
      post: publicJson(root || null),
      profile: publicJson(profile || null),
      structured: publicJson(structured || null),
      conversations: publicJson(conversations),
      modernConversations: publicJson(modernConnections),
    },
  };
}

async function fetchPage(url, fetchImpl) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15_000);
  try {
    let current = url;
    for (let redirects = 0; redirects <= 5; redirects += 1) {
      const identity = identifyThreadsUrl(current);
      if (!identity)
        throw new Error('Threads redirected outside supported public hosts.');
      const requestUrl = new URL(current);
      for (const key of [...requestUrl.searchParams.keys()])
        if (/^(utm_|xmt$|igsh|fbclid$)/i.test(key))
          requestUrl.searchParams.delete(key);
      current = requestUrl.href;
      const response = await fetchImpl(current, {
        signal: controller.signal,
        credentials: 'omit',
        redirect: 'manual',
        headers: { Accept: 'text/html', 'Accept-Language': 'en-US,en;q=0.9' },
      });
      if (response.status >= 300 && response.status < 400) {
        current = publicUrl(response.headers.get('location'), current);
        continue;
      }
      if (!response.ok)
        throw new Error(`Threads returned HTTP ${response.status}.`);
      if (response.url && !canHandleThreadsUrl(response.url))
        throw new Error('Unexpected Threads response host.');
      if (Number(response.headers.get('content-length')) > MAX_PAGE)
        throw new Error('Threads response exceeds the capture limit.');
      const html = await response.text();
      if (html.length > MAX_PAGE)
        throw new Error('Threads response exceeds the capture limit.');
      return { html, url: response.url || current };
    }
    throw new Error('Threads redirect limit exceeded.');
  } finally {
    clearTimeout(timer);
  }
}

export async function enrichThreadsUrl(value, options = {}) {
  let identity = identifyThreadsUrl(value);
  if (!identity) throw new Error('Invalid Threads URL.');
  const fetchImpl = options.fetchImpl || fetch;
  const sources = [];
  const warnings = [];
  let resolvedUrl = identity.canonicalUrl;
  try {
    const page = await fetchPage(identity.canonicalUrl, fetchImpl);
    resolvedUrl = page.url;
    const resolved = identifyThreadsUrl(page.url);
    if (resolved && ['post', 'profile'].includes(resolved.objectType))
      identity = resolved;
    let parsed = parseThreadsPage(page.html, identity);
    if (
      identity.objectType === 'post' &&
      parsed.conversation.capturedCount === 0 &&
      parsed.conversation.reportedReplyCount > 0
    ) {
      try {
        const retryPage = await fetchPage(identity.canonicalUrl, fetchImpl);
        const retry = parseThreadsPage(retryPage.html, identity);
        if (retry.conversation.capturedCount > 0) parsed = retry;
      } catch (error) {
        warnings.push(error.message);
      }
    }
    identity = identifyThreadsUrl(parsed.canonicalUrl) || identity;
    sources.push({ ...parsed, source: 'public_page' });
  } catch (error) {
    warnings.push(error.message);
  }
  if (
    identity.objectType === 'post' &&
    !sources.some((source) => source.useful && source.raw.postId)
  ) {
    try {
      const page = await fetchPage(
        `${new URL(identity.canonicalUrl).origin}${new URL(identity.canonicalUrl).pathname}/embed`,
        fetchImpl,
      );
      sources.push({
        ...parseThreadsPage(page.html, identity),
        source: 'public_embed',
      });
    } catch (error) {
      warnings.push(error.message);
    }
  }
  const available = sources.filter((source) => source.useful);
  if (!available.length) {
    const error = new Error(
      warnings.join(' ') ||
        'Threads did not expose public content. Your saved link is preserved; private, deleted, or login-only posts cannot be captured anonymously.',
    );
    error.code = 'threads_public_content_unavailable';
    throw error;
  }
  const result = available.find((source) => source.raw.postId) || available[0];
  return {
    identity,
    resolvedUrl,
    content: result.content,
    media: result.media,
    relations: result.relations,
    transcript: result.transcript,
    conversation: result.conversation,
    warnings: [
      ...warnings,
      'Public replies are a bounded snapshot. Remote media may expire and is not archived.',
    ],
    extractor: {
      name: 'threads',
      version: 1,
      source: 'public_page_and_embed',
      capturedAt: new Date().toISOString(),
      raw: sources.map((source) => ({ source: source.source, ...source.raw })),
    },
  };
}
