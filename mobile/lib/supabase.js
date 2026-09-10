import AsyncStorage from '@react-native-async-storage/async-storage';
import { createClient } from '@supabase/supabase-js';
import { fetch as expoFetch } from 'expo/fetch';
import { File } from 'expo-file-system';
import 'react-native-url-polyfill/auto';

const supabaseUrl = process.env.EXPO_PUBLIC_SUPABASE_URL;
const supabasePublishableKey = process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY;

export const supabase =
  supabaseUrl && supabasePublishableKey
    ? createClient(supabaseUrl, supabasePublishableKey, {
        auth: {
          storage: AsyncStorage,
          autoRefreshToken: true,
          persistSession: true,
          detectSessionInUrl: false,
        },
      })
    : null;

export async function ensureSession() {
  if (!supabase) {
    throw new Error('Supabase is not configured.');
  }

  const {
    data: { session },
    error: sessionError,
  } = await supabase.auth.getSession();

  if (sessionError) {
    throw sessionError;
  }

  if (session) {
    return session;
  }

  const { data, error } = await supabase.auth.signInAnonymously();

  if (error) {
    throw error;
  }

  return data.session;
}

export async function getSavedItems() {
  await ensureSession();

  const { data, error } = await supabase
    .from('saved_items')
    .select('id, created_at, updated_at, payload, tags')
    .order('created_at', { ascending: false });

  if (error) {
    throw error;
  }

  return data;
}

export async function createSavedItem(text) {
  return createSavedPayload({ text });
}

export async function createSavedPayload(payload) {
  const session = await ensureSession();
  const { data, error } = await supabase
    .from('saved_items')
    .insert({ user_id: session.user.id, payload })
    .select('id, created_at, updated_at, payload, tags')
    .single();

  if (error) {
    throw error;
  }

  return data;
}

export async function updateSavedItem(item, { text, tags, payload }) {
  await ensureSession();

  const updates = {};
  if (payload !== undefined) {
    updates.payload = payload;
  } else if (text !== undefined) {
    updates.payload = { ...item.payload, text };
  }
  if (tags !== undefined) {
    updates.tags = tags;
  }

  const { data, error } = await supabase
    .from('saved_items')
    .update(updates)
    .eq('id', item.id)
    .select('id, created_at, updated_at, payload, tags')
    .single();

  if (error) {
    throw error;
  }

  return data;
}

export async function deleteSavedItem(id) {
  await ensureSession();

  const { error } = await supabase.from('saved_items').delete().eq('id', id);

  if (error) {
    throw error;
  }
}

export async function transcribeAudio(uri) {
  const session = await ensureSession();
  const audioFile = new File(uri);
  const formData = new FormData();

  if (!audioFile.exists || audioFile.size === 0) {
    throw new Error('The recording could not be read.');
  }

  formData.append('file', audioFile);

  const response = await expoFetch(
    `${supabaseUrl}/functions/v1/transcribe-audio`,
    {
      method: 'POST',
      headers: {
        apikey: supabasePublishableKey,
        Authorization: `Bearer ${session.access_token}`,
      },
      body: formData,
    },
  );

  const result = await response.json().catch(() => null);

  if (!response.ok) {
    throw new Error(result?.error || 'Cloud transcription failed.');
  }

  return result?.text?.trim() || '';
}

export async function checkSupabaseConnection() {
  if (!supabase) {
    return false;
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);

  try {
    const response = await fetch(`${supabaseUrl}/rest/v1/`, {
      method: 'HEAD',
      headers: {
        apikey: supabasePublishableKey,
      },
      signal: controller.signal,
    });

    return response.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timeout);
  }
}
