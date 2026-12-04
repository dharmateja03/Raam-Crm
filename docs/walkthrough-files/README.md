# Workbooks from the recorded walkthrough

These files are the actual synthetic workbooks used or downloaded in the [demo video](../media/README.md).

| File | Purpose |
| --- | --- |
| [Video_Demo_Import.xlsx](Video_Demo_Import.xlsx) | Two valid payment rows, one vendor spelling to resolve, and one intentionally invalid site row |
| [CA-2026-001.xlsx](CA-2026-001.xlsx) | Frozen original handover with four transaction rows, later confirmed |
| [CA-2026-002.xlsx](CA-2026-002.xlsx) | One replacement payment and one correction to the first handover |
| [database-verification.json](database-verification.json) | PostgreSQL totals and stored SHA-256 values for both exports |

The import workbook is a validation/review example. Its unknown-site row should remain rejected. The video creates its named site, party and agreement before importing it. For a workbook suited to a fresh standard seed, use the [application examples](../../examples/README.md) or download a current template from the app.

The original payment remains in audit history as a void. Final active figures are 60000 rupees paid, 40000 still owed and 200000 received against a 100000-rupee agreement. The transfer changes company account balances without increasing site cost.
