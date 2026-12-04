# Phase 1 verification

Verified on 3 December 2026. All financial and presentation records used for verification are synthetic. The original specification document was left unchanged; the implementation follows the revised TypeScript/Vercel plan agreed in the chat.

## Completed checks

| Check | Result |
| --- | --- |
| ESLint | Passed without errors or warnings |
| Strict TypeScript checking | Passed |
| Next.js optimized production build | Passed |
| Clean dependency installation using npm ci | Passed from the supplied lockfile |
| Clean production build without local database credentials or cached build output | Passed |
| Financial, Excel and authentication test suites | 70 tests passed, including ledger integration tests |
| Complete Chromium browser journeys against the development server | All seven passed |
| Complete Chromium browser journeys against the optimized production build | All seven passed, 20.8 seconds |
| Fresh schema and real-data reference installation | Passed; no synthetic financial records installed |
| Fresh synthetic seed and repeat seed | Passed; repeat runs preserve counts and edits |
| Frozen CA workbook checksums | Stored and downloaded bytes match |

The full automated command used for the 70-test result was:

```sh
LEDGER_TEST_DATABASE_URL=postgresql://raam:raam_local_only@127.0.0.1:55433/raam_ledger_test npm test
```

This URL is for a dedicated local test database. The ledger suite checks its `_test` suffix and migrates/clears only that database. Excel and authentication tests create and remove independent temporary PostgreSQL databases. No real company records were used.

## Browser journeys

1. Accountant sign-in, payment creation through the interface, edit, page reload, required-reason void, and persisted field-level audit history.
2. Download the actual Excel template, preview twenty rows with five errors, save exactly fifteen ready rows, repeat approval without duplicates, and undo the import.
3. Vendor agreement, partial payments, overpayment, vendor refund, and precise balance/site-cost reconciliation.
4. CA export preview, frozen downloads, export locks, confirmation, void/replacement correction, next-batch reporting, and restoration of pending corrections after batch void.
5. MD read-only views at 390 px, no horizontal page overflow, rejection of all tested mutation actions, blocked accountant screens, and cross-origin rejection.
6. Persistent five-failure login lockout, failed-login audit, and rejection of unauthenticated or missing-origin requests.
7. Exact bill drilldowns, including an unpaid bill opening an empty ledger, and signed net bank movements reconciling to the clicked figure.

Hosted authentication policy tests use real PostgreSQL for row locks, failure counters, roles and audit entries. They mock the remote Supabase identity provider and request cookies. They do not claim a live Supabase connection.

## Visual review

UI impact: yes, this is a new application built from an empty application directory. There is no prior application screenshot to use as a Before image. All supplied evidence is clearly an after-only capture.

The screenshot gallery contains 63 full-resolution captures. Desktop captures use 1440 x 1000; phone captures use 390 x 844, with full-page captures where useful. Images were captured from the optimized production build using a separately seeded demonstration database, preserving test-history records in the original verification database.

Coverage includes sign-in; overview and chart/table toggle; ledger and transaction panel; payment, receipt and transfer modes; nested party creation; sites and cost exposure; vendors and statements; bills, linking and voiding; import previews and party decisions; CA creation, confirmation, voiding and checksums; account balances; data quality; every Settings tab and its forms; audit filters; and phone navigation and details.

Actual images were reviewed. The review corrected false idle loading indicators, a clipped account email, an inaccurate signed-balance heading, a Settings column heading, and audit terminology. Screenshots were recaptured after corrections. Extra captures show the entry form's bottom actions. Transient notifications were dismissed before import-preview captures.

## Deployment boundary

The application has not been published to Vercel. The user chose to connect Supabase later. Hosted PostgreSQL credentials, Supabase users/profiles, the private storage bucket, Vercel environment settings, and hosted smoke checks remain deployment configuration work described in DEPLOYMENT.md.

Local production verification does not prove live Supabase authentication, storage permissions, hosted backups, hosting limits, or the specification's 20,000-row performance target. No claim is made that those hosted checks have passed.

RERA simulation, budgets, legacy workbook mapping, profit projections and Tally XML remain outside the agreed Phase 1 release. Core RERA account metadata is retained to identify restricted money.

## Repository publication checks

The GitHub-ready checkout was verified again on 3 December 2026 with Node.js 22.23.5, matching the pinned Vercel runtime. A fresh dependency installation, generated route types, strict TypeScript, ESLint and a clean optimized build passed. All 70 financial/Excel/authentication tests passed against isolated PostgreSQL 17, and all seven complete Chromium workflows passed against the optimized app in 24.3 seconds. The temporary browser-test server stopped automatically.

The repository includes 63 screenshots, both MP4 demo versions, editable ERD sources, and the demonstration workbooks. Local documentation and image links and all media checksums passed. Private environment files, database data, build output, dependencies, test recordings and tooling credentials are excluded.

Publication changes pin Node.js 22.x, generate route types before TypeScript checking, let CI manage its production test server, and write regenerated screenshots into docs/screenshots. Dependency versions and application source/UI are unchanged from the verified Phase 1 build.

UI impact: none relative to the previously verified application. Visual review: not applicable to repository packaging; the existing after-only screenshot evidence and recorded walkthrough are included. Hosted Supabase and Vercel smoke checks still require the configured services.
