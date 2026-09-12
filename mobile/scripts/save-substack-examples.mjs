import { createHash, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import {
  enrichSubstackUrl,
  identifySubstackUrl,
} from '../lib/capture/substack/index.mjs';
import { canonicalPayloadFromExtraction } from '../lib/saved-item.mjs';

const acceptanceExamples = [
  ['Text Note', 'https://substack.com/@orelzilberman/note/c-321407111'],
  ['Paywalled post share', 'https://substack.com/@theaibreak/note/p-215218285'],
  ['Image Note', 'https://substack.com/@hamadakram/note/c-334810553'],
  ['Cited post Note', 'https://substack.com/@karozieminski/note/c-334145453'],
  ['Video Note', 'https://substack.com/@mdebaugh/note/c-334702421'],
  [
    'Text and video Note',
    'https://substack.com/@bryandelimata/note/c-313637692',
  ],
  ['Seven-image Note', 'https://substack.com/@marketersnotes/note/c-333837840'],
  [
    'Long article',
    'https://learngrowmonetize.substack.com/p/39-substack-creators-best-advice',
  ],
  [
    'Podcast article',
    'https://lenny.substack.com/p/how-we-built-grok-bot-in-a-month',
  ],
  [
    'Video article',
    'https://lenny.substack.com/p/build-your-own-company-brain-the',
  ],
];

const apiUrl = process.env.SUBSTACK_TEST_API_URL || 'http://127.0.0.1:3000';
const token = process.env.API_TOKEN;
const retryPartial = process.argv.includes('--retry-partial');
const refresh = process.argv.includes('--refresh');
const includeExisting = process.argv.includes('--include-existing');
const onlyIds = process.argv
  .find((arg) => arg.startsWith('--only-ids=') || arg.startsWith('--only-id='))
  ?.split('=')[1]
  ?.split(',');
if (!token) throw new Error('Set API_TOKEN to the existing API bearer token.');
const pause = (milliseconds) =>
  new Promise((resolve) => setTimeout(resolve, milliseconds));

async function request(path, options = {}) {
  const response = await fetch(`${apiUrl.replace(/\/$/, '')}/v1${path}`, {
    ...options,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...options.headers,
    },
  });
  if (!response.ok)
    throw new Error(
      `${options.method || 'GET'} ${path} returned HTTP ${response.status}`,
    );
  return response.json();
}

const linksDocument = await readFile(
  new URL('../../docs/links.md', import.meta.url),
  'utf8',
);
const substackSection = linksDocument
  .split('# Substack\n')[1]
  ?.split('\n# ')[0];
if (!substackSection)
  throw new Error('Substack examples are missing from docs/links.md.');
const linkedExamples = [
  ...substackSection.matchAll(/^([^\n]+?) - (https:\/\/[^\s]+)/gm),
].map(([, label, url]) => [label, url]);
const existing = (await request('/saved-items')).items;
const examples = [...acceptanceExamples, ...linkedExamples];
if (includeExisting) {
  for (const item of existing.filter(
    (entry) => entry.platform === 'substack',
  )) {
    if (!examples.some(([, url]) => url === item.sourceUrl))
      examples.push([`Saved Substack link #${item.id}`, item.sourceUrl]);
  }
}
let created = 0;
let complete = 0;
let partial = 0;
let failed = 0;

for (const [label, sourceUrl] of examples.filter(
  ([, url]) =>
    !onlyIds ||
    existing.some(
      (item) => onlyIds.includes(String(item.id)) && item.sourceUrl === url,
    ),
)) {
  const identity = identifySubstackUrl(sourceUrl);
  if (!identity) throw new Error(`Unsupported example: ${label}`);
  const previous = existing.find(
    (item) =>
      item.sourceUrl === sourceUrl &&
      (!onlyIds || onlyIds.includes(String(item.id))),
  );
  const retryable =
    previous?.tags?.includes('substack-test') &&
    previous.payload?.processing?.issues?.some((issue) =>
      ['NETWORK_RATE_LIMITED', 'SUBSTACK_SCHEMA_CHANGED'].includes(issue.code),
    );
  if (previous && !refresh && !(retryPartial && retryable)) {
    console.log(`${label}: existing #${previous.id} ${previous.processStatus}`);
    continue;
  }

  const pending = {
    itemType: 'social',
    platform: 'substack',
    sourceUrl,
    canonicalUrl: identity.canonicalUrl,
    platformItemId: identity.platformItemId,
    processStatus: 'pending',
    annotation: `Integration example: ${label}`,
    payload: { schemaVersion: 1, content: { kind: identity.objectType } },
    tags: ['substack-test'],
  };
  const key = `substack-example-${createHash('sha256').update(sourceUrl).digest('hex').slice(0, 32)}-${randomUUID()}`;
  const item =
    previous ||
    (
      await request('/saved-items', {
        method: 'POST',
        headers: { 'Idempotency-Key': key },
        body: JSON.stringify(pending),
      })
    ).item;
  if (!previous) created += 1;
  try {
    let result;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      result = await enrichSubstackUrl(sourceUrl);
      const retryCode = result.warnings?.find(
        (warning) =>
          [
            'NETWORK_RATE_LIMITED',
            'NETWORK_TIMEOUT',
            'SUBSTACK_PUBLIC_DATA_UNAVAILABLE',
          ].includes(warning.code) && warning.retryable,
      )?.code;
      if (!retryCode || result.content?.body || attempt === 2) break;
      await pause(
        retryCode === 'NETWORK_RATE_LIMITED' ? 30_000 : 2_000 * (attempt + 1),
      );
    }
    const payload = canonicalPayloadFromExtraction(result, previous?.payload);
    const processStatus = result.warnings?.length ? 'partial' : 'complete';
    await request(`/saved-items/${item.id}`, {
      method: 'PATCH',
      body: JSON.stringify({
        canonicalUrl: result.identity.canonicalUrl,
        platformItemId: result.identity.platformItemId,
        processStatus,
        payload,
      }),
    });
    if (processStatus === 'complete') complete += 1;
    else partial += 1;
    console.log(
      `${label}: #${item.id} ${processStatus} text=${payload.content?.text?.length || 0} media=${payload.media?.length || 0} issues=${payload.processing?.issues.map((issue) => issue.code).join(',') || '-'}`,
    );
    if (retryPartial) await pause(6_000);
  } catch (error) {
    failed += 1;
    const payload = canonicalPayloadFromExtraction({
      content: { kind: identity.objectType },
      warnings: [
        {
          code: 'SUBSTACK_EXTRACT_FAILED',
          message: 'The public source could not be captured.',
          retryable: true,
        },
      ],
    });
    await request(`/saved-items/${item.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ processStatus: 'failed', payload }),
    });
    console.error(`${label}: #${item.id} failed (${error.message})`);
  }
}

console.log(
  `Saved ${created} new examples: ${complete} complete, ${partial} partial, ${failed} failed.`,
);
if (failed) process.exitCode = 1;
