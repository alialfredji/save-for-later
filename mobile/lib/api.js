import * as SecureStore from 'expo-secure-store';
import { fetch as expoFetch } from 'expo/fetch';
import { File } from 'expo-file-system';
import { Platform } from 'react-native';

import { createApiClient } from './api-client.mjs';
import { writableSavedItem, writableSavedItemUpdate } from './saved-item.mjs';

const API_URL_KEY = 'saved-items.api-url';
const API_TOKEN_KEY = 'saved-items.api-token';
let cachedConfig;

function getWebApiConfig() {
  try {
    return {
      apiUrl: window.localStorage.getItem(API_URL_KEY) || '',
      token: window.localStorage.getItem(API_TOKEN_KEY) || '',
    };
  } catch {
    return { apiUrl: '', token: '' };
  }
}

function saveWebApiConfig(config) {
  try {
    window.localStorage.setItem(API_URL_KEY, config.apiUrl);
    window.localStorage.setItem(API_TOKEN_KEY, config.token);
  } catch {
    throw new Error(
      'Browser storage is unavailable. Allow site data to keep the access token between visits.',
    );
  }
}

function normalizeApiUrl(value) {
  const url = new URL(String(value || '').trim());
  if (
    !['http:', 'https:'].includes(url.protocol) ||
    url.username ||
    url.password
  ) {
    throw new Error('Enter a valid HTTP or HTTPS API URL.');
  }
  return url.toString().replace(/\/$/, '');
}

export async function getApiConfig() {
  if (cachedConfig) return cachedConfig;
  if (Platform.OS === 'web') {
    const localProxy =
      process.env.EXPO_PUBLIC_LOCAL_API_PROXY === 'true' &&
      /^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(window.location.origin);
    const storedConfig = getWebApiConfig();
    cachedConfig = localProxy
      ? { apiUrl: window.location.origin, token: 'local-web-proxy' }
      : {
          apiUrl: storedConfig.apiUrl || process.env.EXPO_PUBLIC_API_URL || '',
          // Only a non-secret placeholder for the loopback QA proxy belongs here.
          token:
            storedConfig.token || process.env.EXPO_PUBLIC_LOCAL_QA_TOKEN || '',
        };
    return cachedConfig;
  }
  const [storedUrl, token] = await Promise.all([
    SecureStore.getItemAsync(API_URL_KEY),
    SecureStore.getItemAsync(API_TOKEN_KEY),
  ]);
  cachedConfig = {
    apiUrl: storedUrl || process.env.EXPO_PUBLIC_API_URL || '',
    token: token || '',
  };
  return cachedConfig;
}

export async function saveApiConfig({ apiUrl, token }) {
  const normalizedUrl = normalizeApiUrl(apiUrl);
  const cleanToken = String(token || '').trim();
  if (!cleanToken) throw new Error('Access token is required.');
  if (Platform.OS === 'web') {
    saveWebApiConfig({ apiUrl: normalizedUrl, token: cleanToken });
  } else {
    await Promise.all([
      SecureStore.setItemAsync(API_URL_KEY, normalizedUrl),
      SecureStore.setItemAsync(API_TOKEN_KEY, cleanToken),
    ]);
  }
  cachedConfig = { apiUrl: normalizedUrl, token: cleanToken };
  return cachedConfig;
}

const client = createApiClient({
  getConfig: getApiConfig,
  fetchImpl: expoFetch,
});

export async function getSavedItems() {
  const items = [];
  let cursor;
  do {
    const query = new URLSearchParams({
      includeArchived: 'true',
      limit: '100',
    });
    if (cursor) query.set('cursor', cursor);
    const page = await client.request(`/v1/saved-items?${query}`);
    items.push(...page.items);
    cursor = page.nextCursor;
  } while (cursor);
  return items;
}

export async function getLists() {
  return (await client.request('/v1/lists')).lists;
}

export async function createList(name) {
  return (
    await client.request('/v1/lists', {
      method: 'POST',
      body: JSON.stringify({ name }),
    })
  ).list;
}

export async function deleteList(id) {
  await client.request(`/v1/lists/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}

export async function getTags(query = '') {
  return (await client.request(`/v1/tags?query=${encodeURIComponent(query)}`))
    .tags;
}

export async function getPlatforms() {
  return (await client.request('/v1/platforms')).platforms;
}

export async function fetchSubstackViaLocalQa(url, options = {}) {
  const { apiUrl, token } = await getApiConfig();
  const response = await globalThis.fetch(
    `${apiUrl}/v1/qa/substack?url=${encodeURIComponent(url)}`,
    {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: options.headers?.Accept || 'application/json',
      },
    },
  );
  const status =
    Number(response.headers.get('X-Substack-Status')) || response.status;
  const headers = new Headers(response.headers);
  const location = response.headers.get('X-Substack-Location');
  if (location) headers.set('Location', location);
  return {
    ok: status >= 200 && status < 300,
    status,
    url,
    headers,
    body: response.body,
    text: () => response.text(),
  };
}

export async function createSavedItem(item, idempotencyKey) {
  const result = await client.request('/v1/saved-items', {
    method: 'POST',
    headers: { 'Idempotency-Key': idempotencyKey },
    body: JSON.stringify(writableSavedItem(item)),
  });
  return result.item;
}

export async function updateSavedItem(item, changes) {
  const body = writableSavedItemUpdate(item, changes);
  const result = await client.request(
    `/v1/saved-items/${encodeURIComponent(item.id)}`,
    {
      method: 'PATCH',
      body: JSON.stringify(body),
    },
  );
  return result.item;
}

export async function deleteSavedItem(id) {
  await client.request(`/v1/saved-items/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}

export async function retryProcessing(id) {
  const result = await client.request(
    `/v1/saved-items/${encodeURIComponent(id)}/process/retry`,
    { method: 'POST', body: '{}' },
  );
  return result.item;
}

export async function startVideoDownload(savedItemId, mediaId) {
  return (
    await client.request(
      `/v1/saved-items/${encodeURIComponent(savedItemId)}/media/${encodeURIComponent(mediaId)}/download`,
      { method: 'POST', body: '{}' },
    )
  ).download;
}

export async function getVideoDownloadStatus(savedItemId, mediaId) {
  return (
    await client.request(
      `/v1/saved-items/${encodeURIComponent(savedItemId)}/media/${encodeURIComponent(mediaId)}/download`,
    )
  ).download;
}

export async function captureReddit(sourceUrl) {
  return client.request('/v1/reddit/capture', {
    method: 'POST',
    body: JSON.stringify({ sourceUrl }),
  });
}

export async function transcribeAudio(uri) {
  const file = Platform.OS === 'web' ? uri : new File(uri);
  if ((Platform.OS !== 'web' && !file.exists) || file.size === 0)
    throw new Error('The recording could not be read.');
  const form = new FormData();
  if (Platform.OS === 'web') {
    form.append(
      'file',
      file,
      file.type.includes('mp4') ? 'recording.m4a' : 'recording.webm',
    );
  } else {
    form.append('file', file);
  }
  return (
    await client.request('/v1/transcriptions', { method: 'POST', body: form })
  ).text;
}

export async function uploadImage(asset) {
  const file = Platform.OS === 'web' ? asset.file : new File(asset.uri);
  if (!file || !file.size)
    throw new Error('The selected image could not be read.');
  const form = new FormData();
  form.append('file', file);
  return (await client.request('/v1/files', { method: 'POST', body: form }))
    .image;
}

export async function checkApiConnection(config) {
  const current = config || (await getApiConfig());
  const apiUrl = normalizeApiUrl(current.apiUrl);
  if (!current.token) return false;
  const response = await expoFetch(`${apiUrl}/v1/saved-items`, {
    headers: { Authorization: `Bearer ${current.token}` },
  });
  return response.ok;
}

export async function fetchPublicCapture(url, options = {}) {
  const result = await client.request('/v1/public-fetch', {
    method: 'POST',
    signal: options.signal,
    body: JSON.stringify({
      url: String(url),
      method: options.method || 'GET',
      redirect: options.redirect === 'manual' ? 'manual' : 'follow',
      headers: Object.fromEntries(new Headers(options.headers).entries()),
      body: options.body,
    }),
  });
  const headers = new Headers({
    'content-length': String(result.contentLength),
  });
  if (result.location) headers.set('location', result.location);
  return {
    ok: result.status >= 200 && result.status < 300,
    status: result.status,
    url: result.url,
    headers,
    text: async () => result.body,
    json: async () => JSON.parse(result.body),
  };
}

export function fileUrl(storagePath) {
  if (!cachedConfig?.apiUrl || !storagePath) return null;
  const path = String(storagePath)
    .split('/')
    .filter(Boolean)
    .map(encodeURIComponent)
    .join('/');
  return `${cachedConfig.apiUrl}/v1/files/${path}`;
}

export async function webStoredImageUrl(storagePath) {
  const config = await getApiConfig();
  const response = await expoFetch(fileUrl(storagePath), {
    headers: { Authorization: `Bearer ${config.token}` },
  });
  if (!response.ok) throw new Error('Could not load image.');
  return URL.createObjectURL(await response.blob());
}

export function authenticatedFileSource(storagePath, sourceUrl) {
  const uri = fileUrl(storagePath) || sourceUrl;
  if (!uri) return null;
  return fileUrl(storagePath)
    ? { uri, headers: { Authorization: `Bearer ${cachedConfig.token}` } }
    : { uri };
}
