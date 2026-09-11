# Historical data migration

> **Migration-only document.** Supabase is a read-only source and rollback
> artifact in this procedure; it is not part of normal development or runtime.

The importer transforms every legacy row into canonical schema version 1. It
does not copy provider-shaped payloads into the target.

## Safety rules

- Take a full source database backup and a separate `saved_items` export first.
- Use a source database role with `SELECT` only.
- Keep source and target connection URLs only in the shell environment or a
  secret manager; never add them to an environment example or command output.
- Confirm the expected single source owner. The importer stops on any unexpected
  owner rather than combining data.
- Run preflight and dry-run before `--execute`.
- Keep the source read-only for 30 days after verified cutover.
- Retire it only after a successful target restore test and explicit owner
  approval.

## Commands

```bash
export SOURCE_DATABASE_URL='postgresql://READ_ONLY_SOURCE'
export DATABASE_URL='postgresql://TARGET'
export EXPECTED_SOURCE_USER_ID='EXPECTED_UUID'

npm --prefix api run migrate:supabase -- --preflight \
  --report ../backups/migration-preflight.json

npm --prefix api run migrate:supabase -- --dry-run \
  --report ../backups/migration-dry-run.json

npm --prefix api run migrate:supabase -- --execute \
  --report ../backups/migration-executed.json
```

The execute mode preserves IDs, timestamps, and tags, inserts in bounded
transactions, and resets the target identity sequence. A rerun does not create a
second row for an already imported ID. Any untransformable row remains visible as
`failed` with a stable migration issue.

## Verification gate

The generated report must show:

- one expected source owner and no unexpected owners;
- equal source and target imported ID counts;
- `sourceRows = complete + partial + failed`;
- no missing IDs, timestamp mismatches, or tag mismatches;
- canonical validation success for every target outcome;
- representative note, generic-link, and six-platform fixtures passing.

Manually render at least one record of every fixture category using the same
mobile components as new records. Then archive imported image candidates and
verify authenticated file rendering.

Use [migration-report-template.json](migration-report-template.json) as the
reviewable report shape. Reports and database exports belong under the ignored
`backups/` directory, not in Git.

