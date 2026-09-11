import type { FastifyInstance } from 'fastify';
import { ApiError } from '../errors.js';

const MAX_AUDIO_BYTES = 25 * 1024 * 1024;
const audioExtension = /\.(aac|flac|m4a|mp3|mp4|mpeg|mpga|ogg|wav|webm)$/i;

export async function transcriptionRoutes(app: FastifyInstance, groqApiKey?: string, fetcher: typeof fetch = fetch) {
  app.post('/transcriptions', { config: { rateLimit: { max: 5, timeWindow: '1 minute' } } }, async (request) => {
    if (!groqApiKey) throw new ApiError(503, 'TRANSCRIPTION_UNAVAILABLE', 'Transcription is not configured');
    const part = await request.file({ limits: { files: 1, fileSize: MAX_AUDIO_BYTES } });
    if (!part || (!part.mimetype.startsWith('audio/') && !audioExtension.test(part.filename))) {
      throw new ApiError(400, 'INVALID_AUDIO_UPLOAD', 'One supported audio file is required');
    }
    const bytes = await part.toBuffer();
    if (!bytes.length || bytes.length > MAX_AUDIO_BYTES || part.file.truncated) {
      throw new ApiError(400, 'INVALID_AUDIO_UPLOAD', 'Recording must be between 1 byte and 25 MB');
    }
    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(bytes)], { type: part.mimetype }), part.filename);
    form.append('model', 'whisper-large-v3-turbo');
    form.append('response_format', 'json');
    let response: Response;
    try {
      response = await fetcher('https://api.groq.com/openai/v1/audio/transcriptions', {
        method: 'POST', headers: { authorization: `Bearer ${groqApiKey}` }, body: form, signal: AbortSignal.timeout(60_000),
      });
    } catch (error) {
      if (error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError')) throw new ApiError(504, 'TRANSCRIPTION_TIMEOUT', 'Transcription timed out');
      throw new ApiError(503, 'TRANSCRIPTION_UNAVAILABLE', 'Transcription service is unavailable');
    }
    if (!response.ok) throw new ApiError(502, 'TRANSCRIPTION_UPSTREAM_ERROR', 'Transcription service rejected the request');
    const data = await response.json() as { text?: unknown };
    if (typeof data.text !== 'string') throw new ApiError(502, 'TRANSCRIPTION_UPSTREAM_ERROR', 'Transcription service returned an invalid response');
    return { text: data.text.trim() };
  });
}
