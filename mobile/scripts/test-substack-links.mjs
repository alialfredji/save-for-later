import {
  enrichSubstackUrl,
  identifySubstackUrl,
} from '../lib/capture/substack/index.mjs';
import {
  canonicalPayloadFromExtraction,
  validateSavedItem,
} from '../lib/saved-item.mjs';

const url = process.argv[2];
const identity = identifySubstackUrl(url);
if (!identity) {
  console.error(
    'Provide one supported HTTPS Substack Note, article, or chat URL.',
  );
  process.exitCode = 1;
} else {
  try {
    const result = await enrichSubstackUrl(url);
    const payload = canonicalPayloadFromExtraction(result);
    const state = result.warnings?.length ? 'partial' : 'complete';
    const validation = validateSavedItem({
      itemType: 'social',
      platform: 'substack',
      processStatus: state,
      payload,
    });
    console.log(
      JSON.stringify({
        objectType: identity.objectType,
        platformItemId: result.identity.platformItemId,
        outcome: state,
        contentCharacters: payload.content?.text?.length || 0,
        media: {
          images:
            payload.media?.filter((item) => item.type === 'image').length || 0,
          videos:
            payload.media?.filter((item) => item.type === 'video').length || 0,
          audio:
            payload.media?.filter((item) => item.type === 'audio').length || 0,
        },
        engagementFields: Object.keys(payload.engagement || {}).filter(
          (key) => key !== 'capturedAt',
        ),
        issueCodes: payload.processing?.issues.map((item) => item.code) || [],
        canonicalValid: validation.length === 0,
      }),
    );
  } catch (error) {
    console.error(
      JSON.stringify({
        objectType: identity.objectType,
        platformItemId: identity.platformItemId,
        outcome: 'failed',
        code: error.code || 'SUBSTACK_EXTRACT_FAILED',
      }),
    );
    process.exitCode = 1;
  }
}
