const PRIVATE_KEY =
  /token|cookie|session|secret|password|authorization|csrf|credential|signature|api.?key|tracking|logging/i;

export function publicJson(value, depth = 0) {
  if (depth > 16) return null;
  if (Array.isArray(value))
    return value.map((entry) => publicJson(entry, depth + 1));
  if (value && typeof value === 'object')
    return Object.fromEntries(
      Object.entries(value)
        .filter(([key]) => !PRIVATE_KEY.test(key))
        .map(([key, entry]) => [key, publicJson(entry, depth + 1)]),
    );
  if (typeof value === 'string')
    return value.replace(/https?:\/\/[^\s<>"']+/g, (candidate) => {
      try {
        const url = new URL(candidate);
        for (const key of [...url.searchParams.keys()])
          if (PRIVATE_KEY.test(key)) url.searchParams.set(key, '[redacted]');
        return url.toString();
      } catch {
        return candidate;
      }
    });
  return value ?? null;
}

export function rawExtractionFromResult(result, sourceUrl) {
  const sources =
    result.rawSources || result.extractor?.raw || result.content?.raw;
  if (!sources) return null;
  const { raw: _raw, ...extractor } = result.extractor || {};
  return {
    captureId: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
    platform: result.identity.platform,
    sourceUrl,
    extractor: publicJson(extractor),
    data: publicJson({ sources }),
    capturedAt: result.capturedAt || new Date().toISOString(),
  };
}
