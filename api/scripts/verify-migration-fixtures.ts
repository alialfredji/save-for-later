import { readFile } from 'node:fs/promises';
import { createSavedItemSchema } from '../src/contracts/saved-item.js';
import { transformLegacyRow, type LegacyRow } from './legacy-transform.js';

type Fixture = {
  name: string;
  legacy: LegacyRow;
  expected: unknown;
};

function matches(actual: unknown, expected: unknown): boolean {
  if (Array.isArray(expected)) {
    return Array.isArray(actual) &&
      expected.length === actual.length &&
      expected.every((value, index) => matches(actual[index], value));
  }
  if (expected && typeof expected === 'object') {
    if (!actual || typeof actual !== 'object') return false;
    return Object.entries(expected).every(([key, value]) =>
      matches((actual as Record<string, unknown>)[key], value),
    );
  }
  return Object.is(actual, expected);
}

const fixtures = JSON.parse(
  await readFile(new URL('../test/fixtures/legacy-items.json', import.meta.url), 'utf8'),
) as Fixture[];

const failures: string[] = [];
for (const fixture of fixtures) {
  try {
    const migrated = transformLegacyRow(fixture.legacy);
    createSavedItemSchema.parse({
      itemType: migrated.item_type,
      platform: migrated.platform,
      sourceUrl: migrated.source_url,
      canonicalUrl: migrated.canonical_url,
      platformItemId: migrated.platform_item_id,
      processStatus: migrated.process_status,
      annotation: migrated.annotation,
      payload: migrated.payload,
      tags: migrated.tags,
    });
    if (!matches(migrated, fixture.expected)) {
      failures.push(`${fixture.name}: transformed value did not match expected subset`);
    }
  } catch (error) {
    failures.push(
      `${fixture.name}: ${error instanceof Error ? error.message : 'unknown failure'}`,
    );
  }
}

if (failures.length) {
  failures.forEach((failure) => console.error(failure));
  process.exitCode = 1;
} else {
  console.log(`${fixtures.length} migration fixtures passed.`);
}
