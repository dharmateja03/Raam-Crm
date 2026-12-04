# Deploy on Vercel

Deploy [dharmateja03/Raam-Crm](https://github.com/dharmateja03/Raam-Crm) as one Next.js application. The app is at the repository root. Prepare its database, users and private bucket with [SUPABASE.md](SUPABASE.md) first.

## 1. Prepare the database

Before importing the project, apply the committed migrations to the intended Supabase database, choose a mode in [DEPLOYMENT.md](DEPLOYMENT.md#choose-the-installation-mode), and prepare its data/users and private Storage bucket.

Migrations and seeding are deliberate release actions. Never put `db:setup`, seeding, database resets or migrations into the normal Vercel build command.

## 2. Import GitHub and select the build settings

In Vercel, choose **Add New > Project**, connect GitHub if needed, and import `dharmateja03/Raam-Crm`.

| Setting | Value |
| --- | --- |
| Framework Preset | **Next.js** |
| Root Directory | **`.`** / repository root |
| Node.js Version | **22.x**, matching this release's runtime pin |
| Install Command | `npm ci` |
| Build Command | `npm run build` |
| Output Directory | Leave the Next.js default; do not use `out` or `public` |

Vercel's Next.js integration builds pages and server routes together. The app needs Node.js for PostgreSQL, authentication and Excel processing; it is not a static export. [Next.js on Vercel](https://vercel.com/docs/frameworks/full-stack/nextjs)

Keep the `22.x` pin in `package.json` aligned with the project setting. A broad range such as `>=22` can select a newer supported major version even when another version is selected in the dashboard. [Node.js version selection](https://vercel.com/docs/functions/runtimes/node-js/node-js-versions)

Videos, images and guides are repository documentation. They do not need a separate Vercel project or another application Root Directory.

## 3. Enter environment variables

Use the import screen or **Project Settings > Environment Variables**. Enter values without extra quote characters, using the intended Supabase project.

| Variable | Value / purpose | Requirement |
| --- | --- | --- |
| `DATABASE_URL` | Supabase **Transaction-pooler** URL with the database password | Every app deployment; server only |
| `DEMO_MODE` | `true` for synthetic data, `false` for a fresh real-data installation | Set explicitly; server only |
| `AUTH_PROVIDER` | `demo` or `supabase` | Set explicitly; server only |
| `SESSION_SECRET` | New random value of at least 32 characters | Demo-cookie sign-in; server only |
| `NEXT_PUBLIC_SUPABASE_URL` | `https://PROJECT_REF.supabase.co` | Hosted sign-in and private uploads |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Project publishable key | Supabase sign-in; public by design |
| `SUPABASE_SERVICE_ROLE_KEY` | Privileged server key for the Storage SDK client | Hosted uploads; server only |
| `SUPABASE_STORAGE_BUCKET` | `ledger-files` or your intentionally chosen private bucket | Hosted uploads; server only |

For the school demonstration with the public accounts, use:

```dotenv
DEMO_MODE=true
AUTH_PROVIDER=demo
```

For Supabase email/password sign-in, use `AUTH_PROVIDER=supabase`. Keep `DEMO_MODE=true` if the database contains synthetic seed data. Supabase mode uses each hosted user's actual password, not the public demo password.

`MIGRATION_DATABASE_URL`, `ACCOUNTANT_AUTH_ID`, `MD_AUTH_ID`, `ACCOUNTANT_EMAIL`, `MD_EMAIL`, and optional user-name settings belong on the trusted setup/release computer. The deployed app does not require those provisioning values after setup.

Never upload `.env.local`, database dumps, local Docker data or provider credentials to Git. Do not prefix database passwords or privileged keys with `NEXT_PUBLIC_`.

### Keep deployment environments separate

Enter Production values for the live site. Give Preview deployments a separate Supabase project/database, users, bucket and secrets. Do not point pull-request previews at the live database.

Changes to Vercel variables apply to new deployments, so redeploy after editing a value. Public `NEXT_PUBLIC_` values must also be present at build time. [Environment variables](https://vercel.com/docs/environment-variables)

## 4. Deploy

Click **Deploy** and wait for the build to succeed. The normal build is just `npm run build`; it must not initialize or reseed a database.

Open the HTTPS deployment URL. If using Supabase sign-in, finish the [Auth URL settings](SUPABASE.md#8-finish-authentication-urls-after-deploying). Confirm the synthetic-data banner appears when `DEMO_MODE=true`.

Configure private Storage for the complete 10 MiB workbook-upload limit. By default, Vercel Functions accept request bodies only up to 4.5 MB. The app avoids that upload path by issuing an authorized signed URL and sending the workbook directly to private Supabase Storage. [Function request limits](https://vercel.com/docs/functions/limitations)

## Verify the hosted application

Use synthetic records in a demonstration environment:

1. **Login and persistence:** sign in as the accountant, create a payment, reload, then sign out and back in. Confirm the record and audit history remain.
2. **Read-only MD:** sign in as the MD and inspect the same site. Check that creating, editing, importing, confirming and voiding records is rejected by the server as well as absent from the interface.
3. **Private Excel import:** download the current template, upload a workbook, review errors, resolve a party decision and approve ready rows. Reload and confirm rows were saved once. Test a valid workbook above 4.5 MB and within the application's 10 MiB limit to exercise direct Storage upload.
4. **Frozen CA file:** create an export batch, download it twice, and compare bytes or SHA-256 with the batch's stored checksum.
5. **Correction:** confirm a batch, void an included payment with a reason, record its replacement and create the next batch. Check its correction and confirm the first batch still downloads its original file.
6. **Balances:** reconcile an agreement, gross payment with TDS, receipt and internal transfer. Transfers move account balances without becoming site cost; TDS changes net cash without reducing gross obligation settlement.
7. **Screens:** inspect phone layouts, long tables, dialogs and dropdowns. Confirm private keys are absent from public pages and browser configuration.

Record the actual hosted URL, commit and test date in your release notes after these pass. The supplied video/screenshots show local operation with real PostgreSQL; they do not replace hosted verification.

## Later releases and recovery

Before schema changes, back up the intended database, review and apply the committed migration from a trusted release environment, then deploy the compatible app version. Rolling Vercel back does not undo a database migration. Do not roll back to an app version incompatible with the current schema.

Keep Preview isolated after the first deployment. Monitor database connection usage and private object retention as data grows. Check the selected plans' current limits and backup guarantees rather than assuming them.

## Troubleshooting

| Symptom | Check |
| --- | --- |
| Framework not detected or wrong files deployed | Root Directory `.` and Next.js preset |
| Wrong Node.js major in logs | Project setting and `package.json` both select 22.x |
| Deployment succeeds but ledger fails | Runtime URL, password, pooler mode and applied migrations |
| Demo sign-in configuration error | `DEMO_MODE=true`, `AUTH_PROVIDER=demo`, strong `SESSION_SECRET`, seeded database |
| Supabase account cannot enter ledger | Exact active profile email, matching Auth UUID and role |
| Upload returns 413 near 4.5 MB | Storage settings, private bucket, and browser use of the signed direct-upload path |
| Changed key/URL has no effect | Correct environment scope, then a new deployment |
| A preview affects live records | Isolate Preview database, users and Storage before further preview testing |

See [Supabase troubleshooting](SUPABASE.md#troubleshooting) for database, account and bucket checks.
