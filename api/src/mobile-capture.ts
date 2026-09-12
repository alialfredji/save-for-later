import { existsSync } from 'node:fs';

// Source and compiled local builds sit at different depths; the container keeps
// mobile/lib beside dist so the first path also works in production.
const mobileRoot = existsSync(new URL('../../mobile/lib/', import.meta.url))
  ? new URL('../../mobile/lib/', import.meta.url)
  : new URL('../../../mobile/lib/', import.meta.url);

export async function mobileCapture() {
  const [pipeline, savedItem] = await Promise.all([
    import(new URL('capture/pipeline.mjs', mobileRoot).href),
    import(new URL('saved-item.mjs', mobileRoot).href),
  ]);
  return { ...pipeline, ...savedItem };
}
