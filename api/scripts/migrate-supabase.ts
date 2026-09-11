import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { Pool, type PoolClient } from 'pg';
import { createSavedItemSchema } from '../src/contracts/saved-item.js';
import {
  fixtureDigest,
  transformLegacyRow,
  type LegacyRow,
  type MigratedRow,
} from './legacy-transform.js';

type Mode = 'preflight' | 'dry-run' | 'execute';

type Report = {
  schemaVersion: 1;
  mode: Mode;
  startedAt: string;
  finishedAt?: string;
  source: {
    rows: number;
    owners: number;
    minimumId: string | null;
    maximumId: string | null;
    inventory: Record<string, number>;
  };
  outcomes: Record<'complete' | 'partial' | 'failed', number>;
  itemTypes: Record<string, number>;
  platforms: Record<string, number>;
  issues: Record<string, number>;
  verification: {
    accountingMatches: boolean;
    targetRowsChecked: number;
    missingIds: string[];
    fieldMismatches: string[];
    timestampMismatches: string[];
    tagMismatches: string[];
    invalidTargetIds: string[];
  };
};

const BATCH_SIZE = 100;

function argumentValue(name: string): string | undefined {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

function selectedMode(): Mode {
  const modes = (['preflight', 'dry-run', 'execute'] as const).filter((mode) =>
    process.argv.includes(`--${mode}`),
  );
  if (modes.length !== 1) {
    throw new Error('Choose exactly one of --preflight, --dry-run, or --execute.');
  }
  return modes[0]!;
}

function increment(target: Record<string, number>, key: string): void {
  target[key] = (target[key] ?? 0) + 1;
}

function payloadShape(payload: unknown): string {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return 'invalid';
  const value = payload as Record<string, unknown>;
  const platform = value.platform ?? value.source ?? 'unknown';
  const version = value.schemaVersion ?? value.schema_version ?? 'legacy';
  return `${String(platform).toLowerCase()}:v${String(version)}`;
}

async function ensureReadOnly(client: PoolClient): Promise<void> {
  await client.query('SET default_transaction_read_only = on');
  const result = await client.query<{ setting: string }>(
    "SELECT current_setting('transaction_read_only') AS setting",
  );
  if (result.rows[0]?.setting !== 'on') {
    throw new Error('Source connection could not be made read-only.');
  }
}

async function sourceSummary(client: PoolClient): Promise<{
  rows: number;
  owners: string[];
  minimumId: string | null;
  maximumId: string | null;
}> {
  const result = await client.query<{
    rows: string;
    owners: string[];
    minimum_id: string | null;
    maximum_id: string | null;
  }>(`
    SELECT
      count(*)::text AS rows,
      coalesce(array_agg(DISTINCT user_id::text), '{}') AS owners,
      min(id)::text AS minimum_id,
      max(id)::text AS maximum_id
    FROM public.saved_items
  `);
  const row = result.rows[0];
  if (!row) throw new Error('Source preflight query returned no summary row.');
  return {
    rows: Number(row.rows),
    owners: row.owners,
    minimumId: row.minimum_id,
    maximumId: row.maximum_id,
  };
}

async function readSourceRows(client: PoolClient): Promise<LegacyRow[]> {
  const rows: LegacyRow[] = [];
  let afterId = '0';
  for (;;) {
    const batch = await client.query<LegacyRow>(
      `SELECT id::text, user_id::text, created_at, updated_at, payload, tags
       FROM public.saved_items
       WHERE id > $1::bigint
       ORDER BY id
       LIMIT $2`,
      [afterId, BATCH_SIZE],
    );
    if (!batch.rowCount) break;
    rows.push(...batch.rows);
    afterId = String(batch.rows.at(-1)!.id);
  }
  return rows;
}

async function insertBatch(client: PoolClient, rows: MigratedRow[]): Promise<void> {
  await client.query('BEGIN');
  try {
    for (const row of rows) {
      await client.query(
        `INSERT INTO saved_items (
           id, item_type, platform, source_url, canonical_url, platform_item_id,
           process_status, annotation, payload, tags, created_at, updated_at
         ) VALUES (
           $1::bigint, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10::text[],
           $11::timestamptz, $12::timestamptz
         )
         ON CONFLICT (id) DO NOTHING`,
        [
          row.id,
          row.item_type,
          row.platform,
          row.source_url,
          row.canonical_url,
          row.platform_item_id,
          row.process_status,
          row.annotation,
          JSON.stringify(row.payload),
          row.tags,
          row.created_at,
          row.updated_at,
        ],
      );
    }
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  }
}

async function verifyTarget(client: PoolClient, expected: MigratedRow[], report: Report): Promise<void> {
  for (let offset = 0; offset < expected.length; offset += BATCH_SIZE) {
    const batch = expected.slice(offset, offset + BATCH_SIZE);
    const result = await client.query<{
      id: string;
      item_type: MigratedRow['item_type'];
      platform: string | null;
      source_url: string | null;
      canonical_url: string | null;
      platform_item_id: string | null;
      process_status: MigratedRow['process_status'];
      annotation: string;
      payload: unknown;
      tags: string[];
      created_at: Date;
      updated_at: Date;
    }>(
      `SELECT id::text, item_type, platform, source_url, canonical_url,
              platform_item_id, process_status, annotation, payload, tags,
              created_at, updated_at
       FROM saved_items
       WHERE id = ANY($1::bigint[])`,
      [batch.map((row) => row.id)],
    );
    const found = new Map(result.rows.map((row) => [row.id, row]));
    for (const expectedRow of batch) {
      const actual = found.get(expectedRow.id);
      if (!actual) {
        report.verification.missingIds.push(expectedRow.id);
        continue;
      }
      report.verification.targetRowsChecked += 1;
      try {
        createSavedItemSchema.parse({
          itemType: actual.item_type,
          platform: actual.platform,
          sourceUrl: actual.source_url,
          canonicalUrl: actual.canonical_url,
          platformItemId: actual.platform_item_id,
          processStatus: actual.process_status,
          annotation: actual.annotation,
          payload: actual.payload,
          tags: actual.tags,
        });
      } catch {
        report.verification.invalidTargetIds.push(expectedRow.id);
      }
      if (
        actual.created_at.toISOString() !== expectedRow.created_at ||
        actual.updated_at.toISOString() !== expectedRow.updated_at
      ) {
        report.verification.timestampMismatches.push(expectedRow.id);
      }
      if (fixtureDigest(actual.tags) !== fixtureDigest(expectedRow.tags)) {
        report.verification.tagMismatches.push(expectedRow.id);
      }
      if (
        actual.item_type !== expectedRow.item_type ||
        actual.platform !== expectedRow.platform ||
        actual.source_url !== expectedRow.source_url ||
        actual.canonical_url !== expectedRow.canonical_url ||
        actual.platform_item_id !== expectedRow.platform_item_id ||
        actual.process_status !== expectedRow.process_status ||
        actual.annotation !== expectedRow.annotation ||
        fixtureDigest(actual.payload) !== fixtureDigest(expectedRow.payload)
      ) {
        report.verification.fieldMismatches.push(expectedRow.id);
      }
    }
  }
}

async function writeReport(path: string, report: Report): Promise<void> {
  const destination = resolve(path);
  await mkdir(dirname(destination), { recursive: true });
  await writeFile(destination, `${JSON.stringify(report, null, 2)}\n`, {
    encoding: 'utf8',
    mode: 0o600,
  });
}

async function main(): Promise<void> {
  const mode = selectedMode();
  const sourceUrl = process.env.SOURCE_DATABASE_URL;
  const targetUrl = process.env.DATABASE_URL;
  const expectedOwner = process.env.EXPECTED_SOURCE_USER_ID;
  const reportPath = argumentValue('--report') ?? `migration-${mode}-report.json`;
  if (!sourceUrl) throw new Error('SOURCE_DATABASE_URL is required.');
  if (!expectedOwner) throw new Error('EXPECTED_SOURCE_USER_ID is required.');
  if (mode === 'execute' && !targetUrl) throw new Error('DATABASE_URL is required for --execute.');

  const report: Report = {
    schemaVersion: 1,
    mode,
    startedAt: new Date().toISOString(),
    source: { rows: 0, owners: 0, minimumId: null, maximumId: null, inventory: {} },
    outcomes: { complete: 0, partial: 0, failed: 0 },
    itemTypes: {},
    platforms: {},
    issues: {},
    verification: {
      accountingMatches: false,
      targetRowsChecked: 0,
      missingIds: [],
      fieldMismatches: [],
      timestampMismatches: [],
      tagMismatches: [],
      invalidTargetIds: [],
    },
  };

  const sourcePool = new Pool({ connectionString: sourceUrl, max: 1 });
  const source = await sourcePool.connect();
  let targetPool: Pool | undefined;
  try {
    await ensureReadOnly(source);
    const summary = await sourceSummary(source);
    report.source = {
      rows: summary.rows,
      owners: summary.owners.length,
      minimumId: summary.minimumId,
      maximumId: summary.maximumId,
      inventory: {},
    };
    if (summary.owners.length !== 1 || summary.owners[0] !== expectedOwner) {
      throw new Error(
        `Source owner check failed: expected one matching owner, found ${summary.owners.length}.`,
      );
    }

    const sourceRows = await readSourceRows(source);
    sourceRows.forEach((row) => increment(report.source.inventory, payloadShape(row.payload)));
    if (mode === 'preflight') {
      report.verification.accountingMatches = sourceRows.length === report.source.rows;
      console.log(
        `Migration preflight finished: ${report.source.rows} source rows. Report: ${resolve(reportPath)}`,
      );
      return;
    }

    const migrated = sourceRows.map((row) => transformLegacyRow(row));
    for (const row of migrated) {
      increment(report.outcomes, row.process_status);
      increment(report.itemTypes, row.item_type);
      increment(report.platforms, row.platform ?? 'none');
      for (const issue of row.payload.processing?.issues ?? []) increment(report.issues, issue.code);
    }
    report.verification.accountingMatches =
      sourceRows.length ===
      report.outcomes.complete + report.outcomes.partial + report.outcomes.failed;

    if (mode === 'execute') {
      targetPool = new Pool({ connectionString: targetUrl, max: 1 });
      const target = await targetPool.connect();
      try {
        for (let offset = 0; offset < migrated.length; offset += BATCH_SIZE) {
          await insertBatch(target, migrated.slice(offset, offset + BATCH_SIZE));
        }
        await target.query(`
          SELECT setval(
            pg_get_serial_sequence('saved_items', 'id'),
            greatest(coalesce((SELECT max(id) FROM saved_items), 1), 1),
            EXISTS (SELECT 1 FROM saved_items)
          )
        `);
        await verifyTarget(target, migrated, report);
      } finally {
        target.release();
      }
    }
  } finally {
    source.release();
    await sourcePool.end();
    if (targetPool) await targetPool.end();
    report.finishedAt = new Date().toISOString();
    await writeReport(reportPath, report);
  }

  if (
    !report.verification.accountingMatches ||
    report.verification.missingIds.length ||
    report.verification.fieldMismatches.length ||
    report.verification.timestampMismatches.length ||
    report.verification.tagMismatches.length ||
    report.verification.invalidTargetIds.length
  ) {
    process.exitCode = 1;
  }
  console.log(
    `Migration ${mode} finished: ${report.source.rows} source rows; ` +
      `${report.outcomes.complete} complete, ${report.outcomes.partial} partial, ` +
      `${report.outcomes.failed} failed. Report: ${resolve(reportPath)}`,
  );
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : 'Migration failed.');
  process.exitCode = 1;
});
