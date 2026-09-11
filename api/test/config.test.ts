import assert from 'node:assert/strict';
import test from 'node:test';
import { loadConfig } from '../src/config.js';

const required = {
  DATABASE_URL: 'postgresql://app:password@localhost:5432/app',
  API_TOKEN: 'a'.repeat(32),
};

test('treats an empty optional Groq key as unconfigured', () => {
  const config = loadConfig({ ...required, GROQ_API_KEY: '' });
  assert.equal(config.groqApiKey, undefined);
});
