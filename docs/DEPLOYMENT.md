# Deployment overview

RAAM Ledger runs as a Next.js application on Vercel. Supabase supplies hosted PostgreSQL, optional hosted sign-in, and private workbook storage. The app is at the repository root, so Vercel's Root Directory is `.`.

Follow these guides in order:

1. [Set up Supabase](SUPABASE.md): database connections, migrations, demonstration or real data, user profiles, and private Storage.
2. [Deploy on Vercel](VERCEL.md): import `dharmateja03/Raam-Crm`, enter the variables, deploy, and verify hosted workflows.

## Choose the installation mode

The data flag and sign-in provider are separate choices:

| Installation | `DEMO_MODE` | `AUTH_PROVIDER` | Preparation |
| --- | --- | --- | --- |
| School demonstration with public demo accounts | `true` | `demo` | Migrate and seed a dedicated synthetic database |
| School demonstration with your Supabase accounts | `true` | `supabase` | Migrate, seed in demo-auth mode, then provision hosted profiles |
| Fresh installation for real records | `false` | `supabase` | Migrate and provision profiles; do not run the seed |

`DEMO_MODE=true` identifies synthetic data in the interface. It does not enable Supabase sign-in. Changing a flag does not remove seeded records or create/link user profiles.

## What belongs where

| Location | Purpose |
| --- | --- |
| GitHub | Source, migrations, example workbooks, guides and demonstration media |
| Vercel environment settings | Runtime database URL, sign-in settings and server secrets |
| Ignored local `.env.local` | Settings for a trusted migration/provisioning computer |
| Supabase PostgreSQL | Ledger, profiles, audit history, previews and frozen CA workbook bytes |
| Private Supabase Storage bucket | Uploaded workbooks and optional export copies |

Use the Transaction-pooler URL for Vercel's `DATABASE_URL`. Use a direct connection, or the Session pooler when direct IPv6 is unreachable, for `MIGRATION_DATABASE_URL` on the release computer. Supabase documents transaction pooling for serverless traffic and direct connections for migrations. [Connection guide](https://supabase.com/docs/guides/database/connecting-to-postgres)

## Release order

1. Create the intended Supabase project and save its settings outside Git.
2. Apply the committed migrations from the repository root.
3. Seed only a synthetic database, or provision only profiles for fresh real data.
4. Create the private `ledger-files` bucket.
5. Enter the correct Vercel environment values and deploy.
6. Complete the [hosted smoke checks](VERCEL.md#verify-the-hosted-application).

The normal build is `npm run build`. It must not run `db:setup`, seed, reset data or run migrations. Production and Preview must use separate databases and secrets.

## Verification boundary and recovery

The app was tested locally with real PostgreSQL and an optimized production build. The supplied video and screenshots use synthetic records. No hosted Supabase project or live Vercel deployment was connected during that verification. Hosted credentials, sign-in, Storage, backups and performance still need the checks in these guides. See [VERIFICATION.md](VERIFICATION.md).

Before real use, select database and Storage backup/retention policies and test restoring into an isolated environment. A database backup includes frozen CA workbook bytes. Storage objects need their own recovery plan. An application rollback does not reverse a database migration.
