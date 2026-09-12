import { readFileSync } from 'node:fs';

const env = readFileSync(new URL('../api/.env', import.meta.url), 'utf8');
const token = env.match(/^MCP_DEV_TOKEN=(.+)$/m)?.[1];
if (!token || token.length < 32) {
  process.stderr.write('MCP_DEV_TOKEN is missing from api/.env\n');
  process.exit(1);
}
process.stdout.write(JSON.stringify({ Authorization: `Bearer ${token}` }));
