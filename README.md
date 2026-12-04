# RAAM Ledger

A minimal construction-project finance MIS built with Next.js, TypeScript, PostgreSQL, Drizzle, Supabase integration, Tailwind CSS, and shadcn/ui. Phase 1 covers transaction entry, site costs, vendor obligations, validated Excel imports, CA exports with corrections, and audit history.

The supplied dataset is synthetic. It contains no RAAM financial records. All demo screens identify it as synthetic.


## Demo, screenshots and diagrams

[![Watch the complete demo with calm background music](docs/media/demo-poster.png)](https://github.com/dharmateja03/Raam-Crm/raw/refs/heads/main/docs/media/raam-ledger-phase1-with-music.mp4)

Select the image to open or download the full demo. The walkthrough is 3 minutes 43 seconds, 1080p at 30 fps, with chapter markers and calm instrumental background music.

| Resource | Contents |
| --- | --- |
| [Demo videos](docs/media/README.md) | Full MP4 with music and the original silent version |
| [Screenshot gallery](docs/SCREENSHOTS.md) | 63 desktop and phone screenshots, including open and closed forms and menus |
| [Database diagrams](docs/diagrams/README.md) | Overview and full ERD, PNG/SVG and editable Mermaid sources |
| [Walkthrough workbooks](docs/walkthrough-files/README.md) | The import workbook, original CA handover and correction export from the recording |
| [Supabase setup](docs/SUPABASE.md) | Hosted database, login profiles and private files |
| [Vercel deployment](docs/VERCEL.md) | Build, environment settings, deployment and hosted checks |

The video and screenshots show the app running against real local PostgreSQL with synthetic data. Hosted Supabase and Vercel still need your project settings.

## Requirements

- Node.js 22.x and npm. This major version is pinned for Vercel and CI.
- Docker Desktop for the supplied local PostgreSQL setup, or another PostgreSQL 17 database.
- For deployment, a Vercel project and a hosted PostgreSQL database. Supabase is the intended hosted provider.

## Run locally

Clone the repository and enter the app directory:

```sh
git clone https://github.com/dharmateja03/Raam-Crm.git
cd Raam-Crm
```

Then install dependencies and create your local settings:

```sh
npm ci
cp .env.example .env.local
```

Replace `SESSION_SECRET` in `.env.local` with a newly generated secret:

```sh
openssl rand -hex 32
```

Start PostgreSQL, create the schema, and load the demonstration records:

```sh
docker compose up -d
npm run db:setup
npm run dev
```

Open [http://localhost:3000](http://localhost:3000). The database uses `127.0.0.1:55433`, so it can coexist with PostgreSQL running on the usual port. If a database is already listening on 55433, point `DATABASE_URL` at that database or change the local port in `compose.yaml` and `.env.local`.

| Role | Email | Demo password |
| --- | --- | --- |
| Accountant | `accountant@demo.local` | `DemoLedger123!` |
| Managing director | `md@demo.local` | `DemoLedger123!` |

These credentials are deliberately public synthetic-demo credentials. They are available only with `AUTH_PROVIDER=demo` and `DEMO_MODE=true`. The accountant can change records. The MD can read reports and download ledger views.

`npm run db:setup` is repeatable: migrations run once and the seed preserves existing records and subsequent edits. Migration setup also installs the built-in COMPANY site, eighteen standard cost heads, and default settings. It inserts only missing defaults and preserves subsequent changes to their labels or values. The seed refuses to run unless `DEMO_MODE=true`, and refuses an unmarked database that already has transactions. It never deletes existing records.

The PostgreSQL data lives in a Docker volume and survives stopping the application or database. To stop the local services without deleting records:

```sh
docker compose stop
```

## Demonstration data

The fixed seed uses seed 42 and a reference date of 3 December 2026. It creates:

- Three sites: DEMO-A, DEMO-B, and COMPANY.
- Twenty-five invented vendors and five other synthetic parties.
- Eighteen standard cost heads and six bank/cash accounts.
- Approximately 250 transactions across twelve months, including receipts, transfers, refunds, and company expenses.
- Six bills or agreements, covering open, part-paid, settled, and overpaid balances.
- Deliberate unclassified entries, possible duplicates, repeated vouchers, and an agreement/bill overlap for the data-quality view.
- Genuine generated CA batches, including one confirmed batch, one open batch, and a later correction waiting to be reported.

Dates are intentionally fixed for repeatable screenshots and tests. Use the date filters to inspect the seeded period from December 2025 through November 2026.

## Core rules

- Money is stored as integer paise. Decimal input is parsed using integer arithmetic and unsafe integers are rejected.
- Gross payments settle vendor obligations; net payments move bank/cash balances.
- Site identifies the project a cost belongs to. Account identifies where the money moved.
- Transfers move balances without becoming income or project cost.
- Vendor refunds reduce site cost and do not increase received income.
- Unclassified entries remain visible and excluded from site totals and CA exports.
- Corrections use void-with-reason and replacement records. There are no hard-delete controls.
- Records in an open CA batch are locked. Confirmed rows can only be voided and re-entered, with corrections reported in the next batch.
- Each batch stores its original workbook bytes and SHA-256. Re-downloading does not regenerate its file.
- Imports and their audit records save atomically. Repeated approval does not import the same run twice.
- Historic reports are restated using the currently corrected records dated through the selected report end date.

## Excel workflow

The [examples folder](examples/README.md) contains a valid import workbook and an intentional-review workbook for the presentation.

Download the current template from Imports. Fill the four data sheets: Payments, Receipts, Transfers, and Bills and agreements. Keep the Instructions and Lists sheets and the `RLT-1` template version.

Dates must be real Excel dates. Amounts are rupees with at most two decimals. Upload `.xlsx` files only, up to 10 MB. When Supabase Storage is configured, uploads go directly to the private bucket using an authorized signed upload URL, and the server retrieves the workbook for validation. Local development also supports ordinary form uploads. Review the preview and resolve unmatched parties before approval. Rows with errors are not saved; their workbook can be downloaded for correction. An import can be undone with a reason unless later dependencies or open export batches prevent a safe undo.

The CA export has Summary, Transactions, Corrections, and Ledger map sheets. Transfers use Contra as their suggested Tally voucher type. TDS is entered by the accountant and never calculated from a tax rate.

## Validation

```sh
npm run typecheck
npm run lint
npm test
npm run build
npm run test:e2e
```

For local browser tests, start the app at `http://127.0.0.1:3000`. Install Playwright Chromium once with `npx playwright install chromium`. Set `E2E_BASE_URL` when using a different port. The browser journeys create and then void/archive their own synthetic records, and exercise real CA corrections.

The Excel and authentication suites create and remove dedicated temporary PostgreSQL databases. Run these against the local Docker database, whose user has database-creation permission. To enable all seven additional ledger integration cases, create a dedicated database once and supply its URL:

```sh
docker compose exec db createdb -U raam raam_ledger_test
LEDGER_TEST_DATABASE_URL=postgresql://raam:raam_local_only@127.0.0.1:55433/raam_ledger_test npm test
```

The ledger integration suite checks the `_test` suffix, applies migrations, and clears only that dedicated database. Without `LEDGER_TEST_DATABASE_URL`, those seven cases are skipped; the other suites still run.

Use `npm run screenshots` with the app running to regenerate the full-resolution screenshot gallery in `docs/screenshots/`. Set `SCREENSHOT_DIR` to capture elsewhere. Its captures include open and closed dialogs, dropdowns, and phone layouts. Set `E2E_BASE_URL` for another port. In CI, Playwright starts the optimized app automatically after the production build.

## Deploy on Vercel

1. [Set up Supabase](docs/SUPABASE.md): PostgreSQL URLs, migrations, Auth users/profiles and private workbook storage.
2. [Deploy this repository on Vercel](docs/VERCEL.md): repository root `.`, Node.js 22.x, build settings and environment values.
3. Run the hosted checks in the guide after deployment.

The [deployment overview](docs/DEPLOYMENT.md) explains demonstration versus real-data setup and the release order.

The application does not run database migrations or reseed data when a page is opened or during a normal Vercel build. Apply migrations intentionally before releasing a compatible application version. Preview deployments should use a separate database.

For a fresh real-data installation, run only the migrations and the Supabase profile-provisioning step, with `DEMO_MODE=false`. Migrations install reference defaults without creating synthetic users, accounts, vendors, bills, or transactions. They also enable row-level security and revoke browser-role access to every application table and its serial sequence. The authenticated Next.js server uses its protected database connection to enforce application permissions.

## Scope

Phase 1 covers M1-M7 from the reviewed specification. RERA simulation, budgets and variance, legacy workbook mapping, profit projection, Tally XML integration, bank feeds, flat-by-flat CRM, payroll, and inventory are outside this release. RERA metadata remains available for identifying restricted cash. This application does not calculate TDS/GST or provide a RERA compliance certificate.

## Verified release

See [verification results](docs/VERIFICATION.md) for the completed checks, visual review, and the boundary between local verification and hosted setup.

## Continuous integration

[Application checks](https://github.com/dharmateja03/Raam-Crm/actions/workflows/ci.yml) run on pushes to `main` and pull requests. They use Node.js 22 and an isolated PostgreSQL 17 service to run lint, generated route types and strict TypeScript checks, the optimized build, all 70 financial/Excel/authentication tests, and seven complete Chromium workflows. No hosted Supabase or production credentials are needed by CI. The public credentials in the workflow belong only to its disposable synthetic database.
