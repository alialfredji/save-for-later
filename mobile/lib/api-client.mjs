export function createApiClient({ getConfig, fetchImpl = globalThis.fetch }) {
  async function request(path, options = {}) {
    const { apiUrl, token } = await getConfig();
    if (!apiUrl || !token)
      throw new Error('API URL and access token are required.');
    const response = await fetchImpl(`${apiUrl.replace(/\/$/, '')}${path}`, {
      ...options,
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${token}`,
        ...(options.body === undefined || options.body instanceof FormData
          ? {}
          : { 'Content-Type': 'application/json' }),
        ...options.headers,
      },
    });
    if (response.status === 204) return null;
    const body = await response.json().catch(() => null);
    if (!response.ok) {
      throw new Error(
        body?.error?.message || `API request failed (${response.status}).`,
      );
    }
    return body;
  }

  return { request };
}
