# Migration fixtures

`legacy-items.json` contains sanitized, deterministic legacy rows for personal
notes, generic links, and the six supported social platforms. No fixture contains
a real user ID, token, signed media URL, or private content.

Run:

```bash
npm --prefix api run test:migration-fixtures
```

The verifier transforms each legacy row, validates the complete canonical item,
and checks the expected contract subset. Add a sanitized fixture before changing
any historical mapping.
