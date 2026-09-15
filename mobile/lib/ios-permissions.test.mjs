import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const mobileRoot = fileURLToPath(new URL('..', import.meta.url));
const expoCli = fileURLToPath(
  new URL('../node_modules/expo/bin/cli', import.meta.url),
);

for (const variant of ['', 'dev']) {
  test(`${variant || 'production'} iOS build includes dictation permissions`, () => {
    const config = JSON.parse(
      execFileSync(
        process.execPath,
        [expoCli, 'config', '--type', 'introspect', '--json'],
        {
          cwd: mobileRoot,
          encoding: 'utf8',
          env: { ...process.env, APP_VARIANT: variant },
        },
      ),
    );

    assert.match(
      config.ios.infoPlist.NSMicrophoneUsageDescription,
      /transcription/i,
    );
    assert.match(
      config.ios.infoPlist.NSSpeechRecognitionUsageDescription,
      /transcribe/i,
    );
  });
}
