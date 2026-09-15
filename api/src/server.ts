import { mkdir } from 'node:fs/promises';
import { loadConfig } from './config.js';
import { createDatabase } from './db.js';
import { buildApp } from './app.js';
import { startMediaWorker } from './media/worker.js';
import { startWebWorker } from './web/worker.js';
import { startSocialWorker } from './social/worker.js';

const config = loadConfig();
await mkdir(config.mediaRoot, { recursive: true });
const db = createDatabase(config.databaseUrl);
const app = await buildApp({ config, db });
const stopWorker = startMediaWorker(db, {
  mediaRoot: config.mediaRoot,
  maxImageBytes: config.maxImageBytes,
  maxVideoBytes: config.maxVideoBytes,
}, config.mediaDownloadConcurrency);
const stopWebWorker = startWebWorker(db);
const stopSocialWorker = startSocialWorker(db);

let stopping = false;
async function shutdown(signal: string) {
  if (stopping) return;
  stopping = true;
  app.log.info({ signal }, 'shutting down');
  await app.close();
  await stopWorker();
  await stopWebWorker();
  await stopSocialWorker();
  await db.end();
}
process.once('SIGINT', () => void shutdown('SIGINT'));
process.once('SIGTERM', () => void shutdown('SIGTERM'));

await app.listen({ host: config.host, port: config.port });
