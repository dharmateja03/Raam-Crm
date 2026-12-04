# Supabase setup

This guide prepares the hosted database, user accounts and private workbook bucket. Finish it before [deploying on Vercel](VERCEL.md). The application is at the repository root; commands run on your trusted development computer.

## 1. Get the project

Install Node.js 22 and npm, then run:

```sh
git clone https://github.com/dharmateja03/Raam-Crm.git
cd Raam-Crm
npm ci
cp .env.example .env.local
```

`.env.local` is ignored by Git. Keep real passwords and server keys there or in a secret manager, never in committed files or screenshots.

## 2. Create a dedicated project

Create a Supabase project, save its database password privately, and wait for it to become ready. Choose a region near your intended Vercel function region.

Use a dedicated project for the synthetic school demonstration. Use separate projects/databases for future real records and Preview deployments. Local Docker records are not uploaded automatically.

## 3. Copy the database connection strings

In the project's **Connect** dialog, copy these strings:

| Setting | Connection type | Typical port | Purpose |
| --- | --- | --- | --- |
| `DATABASE_URL` | Shared pooler, **Transaction** mode | `6543` | The Vercel application |
| `MIGRATION_DATABASE_URL` | **Direct** connection | `5432` | Migration commands on the release computer |
| `MIGRATION_DATABASE_URL` when direct access is unreachable | Shared pooler, **Session** mode | `5432` | Migrations from an IPv4-only network |

Copy the actual pooler host from Connect; do not derive it from the region. Shared-pooler usernames include the project reference, for example `postgres.PROJECT_REF`; direct connections use `postgres`. Supabase documents transaction pooling for serverless workloads, direct connections for migrations, and the session pooler as an IPv4 alternative. [Connection methods](https://supabase.com/docs/guides/database/connecting-to-postgres)

Replace the password placeholder with your database password. Percent-encode special password characters when placing them in a URL. Use the provider's SSL settings. An SSL-required example is shown below; these placeholders are not working credentials:

```dotenv
DATABASE_URL=postgresql://postgres.PROJECT_REF:URL_ENCODED_PASSWORD@POOLER_HOST_FROM_CONNECT:6543/postgres?sslmode=require
MIGRATION_DATABASE_URL=postgresql://postgres:URL_ENCODED_PASSWORD@db.PROJECT_REF.supabase.co:5432/postgres?sslmode=require
DEMO_MODE=true
AUTH_PROVIDER=demo
SESSION_SECRET=REPLACE_WITH_A_NEW_RANDOM_SECRET
```

Put the actual values in `.env.local`. If direct IPv6 connectivity is unavailable, use the copied Session-pooler URL for the second line. Generate and paste a new session secret:

```sh
openssl rand -hex 32
```

The committed Postgres.js driver already uses `prepare: false` for shared transaction-pooler compatibility and a maximum of three connections per warm process. Monitor pooler capacity as deployment concurrency grows. This app uses Drizzle/Postgres.js, so it does not need Prisma-specific URL flags.

## 4. Apply migrations

Check that both URLs select the intended hosted project, then run:

```sh
npm run db:migrate
```

This loads `.env.local`, prefers `MIGRATION_DATABASE_URL`, applies committed `drizzle/` migrations once, and installs missing reference defaults: COMPANY, eighteen cost heads and application settings. It preserves existing records and edited reference labels. It does not install synthetic financial records.

The installer enables RLS and revokes `PUBLIC`, `anon` and `authenticated` access to all eleven ledger tables and their serial sequences. The authenticated Next.js server uses its protected database connection to enforce roles. Do not add broad browser-access policies to these tables. [supabase-security.sql](supabase-security.sql) is a reference copy of the restrictions.

## 5. Choose demonstration or real data

`DEMO_MODE` identifies synthetic data and permits seeding. `AUTH_PROVIDER` selects the login provider. They are independent choices.

| Installation | `DEMO_MODE` | `AUTH_PROVIDER` | Preparation |
| --- | --- | --- | --- |
| Public school demo accounts | `true` | `demo` | Migrate and seed |
| Synthetic data with your Supabase users | `true` | `supabase` | Seed in demo-auth mode, then provision hosted profiles |
| Fresh real-data installation | `false` | `supabase` | Migrate and provision profiles only |

For the public school demonstration, keep `AUTH_PROVIDER=demo` and `DEMO_MODE=true`, then run:

```sh
npm run db:seed
```

The public accounts are `accountant@demo.local` and `md@demo.local`, with password `DemoLedger123!`. They are for synthetic data only. A strong `SESSION_SECRET` is still required on a hosted demo.

For synthetic data with your own Supabase emails, start with a fresh migrated database and seed once with this temporary command override:

```sh
AUTH_PROVIDER=demo DEMO_MODE=true npm run db:seed
```

Then set `AUTH_PROVIDER=supabase`, keep `DEMO_MODE=true`, and follow step 6. The temporary override is intentional: the seed uses fixed `@demo.local` usernames, while profile provisioning can use your actual emails. The original demo profiles remain in audit history without hosted Auth UUIDs and cannot sign in through Supabase.

For real records, use a fresh database, set `DEMO_MODE=false` and `AUTH_PROVIDER=supabase`, and follow step 6 after migrating. **Do not run `db:seed` or `db:setup`.** Changing a flag does not remove synthetic records from an existing database.

Repeated seeding preserves an existing marked synthetic dataset and edits. The seed refuses real-data mode and refuses an unmarked database that already has transactions.

## 6. Create and link the Supabase accounts

Skip this step when using `AUTH_PROVIDER=demo`.

1. In **Authentication > Users**, create the accountant and MD with distinct email addresses and secure passwords. Ensure both are confirmed before testing sign-in.
2. Copy each user's Auth UUID, not the project ID or the application's numeric user ID.
3. Keep email/password sign-in enabled. Disable new-user signup and anonymous sign-in for this internal app. Existing users can still sign in when signup is disabled. [Auth configuration](https://supabase.com/docs/guides/auth/general-configuration)
4. Add the following to `.env.local`, retaining the chosen `DEMO_MODE` and database URLs:

```dotenv
AUTH_PROVIDER=supabase
ACCOUNTANT_AUTH_ID=ACCOUNTANT_AUTH_USER_UUID
MD_AUTH_ID=MD_AUTH_USER_UUID
ACCOUNTANT_EMAIL=accountant@example.com
MD_EMAIL=director@example.com
ACCOUNTANT_NAME=Accountant
MD_NAME=Managing Director
NEXT_PUBLIC_SUPABASE_URL=https://YOUR_PROJECT_REF.supabase.co
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=YOUR_PROJECT_PUBLISHABLE_KEY
```

Use the exact emails and UUIDs from the two Auth users. Email variables are required in real-data mode; use them in synthetic Supabase mode too so profiles match your actual accounts. Display names are optional.

5. Run the actual provisioning script with the environment file:

```sh
npx tsx --env-file=.env.local scripts/provision-users.ts
```

It requires distinct valid UUIDs and emails, inserts or updates those profiles, assigns their roles, activates them and clears their local password hashes and failure counters. It preserves financial records. Auth identity alone grants no ledger access: an active `app_user` profile must point to that UUID.

For an existing installation, check mappings before reassigning UUIDs. If you previously seeded in Supabase mode with fixed `@demo.local` usernames, do not attach those same UUIDs to additional profiles with different emails. Reconcile existing profiles first; `auth_id` is unique.

This release uses password sign-in, server-side identity verification and cookie refresh. It has no public signup, magic-link callback or password-reset screen. Provision confirmed users and manage recovery through the Supabase dashboard. [Password-based authentication](https://supabase.com/docs/guides/auth/passwords)

## 7. Set up private workbook storage

In **Storage**, create a bucket named `ledger-files` with **Public disabled**. Set the upload limit to **10,485,760 bytes** (10 MiB, labelled 10 MB in the app). If restricting MIME types, allow:

```text
application/vnd.openxmlformats-officedocument.spreadsheetml.sheet
```

Supabase supports bucket-level size and type restrictions. A private bucket keeps downloads access-controlled. [Bucket restrictions](https://supabase.com/docs/guides/storage/buckets/creating-buckets), [private buckets](https://supabase.com/docs/guides/storage/buckets/fundamentals)

Add the project URL and privileged server key:

```dotenv
NEXT_PUBLIC_SUPABASE_URL=https://YOUR_PROJECT_REF.supabase.co
SUPABASE_SERVICE_ROLE_KEY=YOUR_SERVER_SECRET_OR_LEGACY_SERVICE_ROLE_KEY
SUPABASE_STORAGE_BUCKET=ledger-files
```

The current Supabase server secret key, or an enabled legacy `service_role` key, can be used by the server SDK. This release reads it from the existing **`SUPABASE_SERVICE_ROLE_KEY`** variable despite that variable's legacy name; do not rename it without changing code. Put only a publishable key in `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`. Privileged keys bypass RLS and must never enter browser code or source control. [Key types and server SDK usage](https://supabase.com/docs/guides/getting-started/api-keys)

No public `storage.objects` policy is needed by this implementation. The authenticated server authorizes the accountant and issues a signed upload URL for a unique account-owned path. The browser uploads directly; the server retrieves the file and checks ownership, size and workbook contents. Treat signed URLs as temporary credentials. [Signed uploads](https://supabase.com/docs/reference/javascript/storage-from-createsigneduploadurl)

Configure Storage for hosted imports even if a small multipart upload works without it. Direct uploads avoid sending large workbooks through the Vercel Function request body. Frozen CA exports remain stored as original bytes and a SHA-256 in PostgreSQL; an optional Storage copy is not the frozen download's source.

## 8. Finish authentication URLs after deploying

In **Authentication > URL Configuration**, set Site URL to the final HTTPS Vercel/custom-domain URL. Add only the local and isolated-preview redirect destinations you intend to support. The current password form does not require an email redirect; these settings govern confirmation/recovery flows and future redirect-based additions. [Auth URL configuration](https://supabase.com/docs/guides/auth/redirect-urls)

## 9. Deploy, check and back up

Continue with [VERCEL.md](VERCEL.md). Its hosted checks are required after connecting your own project; the local video does not verify your hosted networking, users or bucket permissions.

Back up PostgreSQL and Storage according to your project's plan and retention needs. A database backup includes frozen workbook bytes. Storage objects need their own retention and recovery plan. Test restoration into an isolated environment before relying on backups for real records.

## Troubleshooting

| Symptom | Check |
| --- | --- |
| Database unreachable | Actual Connect host, port and network; use Session pooling for IPv4-only migration access |
| Database password rejected | Database password and URL encoding; an API key is not a database password |
| Prepared-statement error | Use committed Postgres.js `prepare: false`; do not add Prisma flags |
| Relation does not exist | Migrations ran against the same project as the runtime `DATABASE_URL` |
| Auth password is correct but app rejects login | Exact profile email, matching UUID, active state and role; UUID must not belong to another profile |
| Account locked | The app locks a profile for 15 minutes after five failed attempts; check credentials instead of repeated retries |
| Private upload fails | Project URL, server key, private bucket name, size/type limits and completed direct upload |
| Browser Data API cannot read ledger tables | Expected; use the authenticated app rather than broadening table grants |
