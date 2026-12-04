# RAAM Ledger entity relationship diagrams

These diagrams describe the implemented Phase 1 database, checked against `src/db/schema.ts` and the generated initial PostgreSQL migration. They show eleven actual application tables. Future features and proposed tables from the original specification are not included.


## Open the diagrams

![Phase 1 entity relationship overview](raam-ledger-erd-overview.png)

| View | Image | Zoom/print | Editable source |
| --- | --- | --- | --- |
| Business overview | [PNG](raam-ledger-erd-overview.png) | [SVG](raam-ledger-erd-overview.svg) | [Mermaid](raam-ledger-erd-overview.mmd) |
| All 24 foreign keys | [PNG](raam-ledger-erd-full.png) | [SVG](raam-ledger-erd-full.svg) | [Mermaid](raam-ledger-erd-full.mmd) |

## Choose a view

- **raam-ledger-erd-overview.png / .svg**: report-friendly business overview, showing all eleven tables and fifteen selected business relationships. User-attribution links and the two optional CA export filter links are omitted for readability and explicitly noted on the diagram.
- **raam-ledger-erd-full.png / .svg**: the detailed relationship view, showing every one of the twenty-four implemented foreign keys and selected important fields. Use the SVG to zoom or print sharply.
- **.mmd files**: editable Mermaid ERD source for the two views.

The PNG dimensions are 2000 x 2818 for the overview and 3200 x 4229 for the detailed view.

## Tables

| Table | Purpose |
| --- | --- |
| app_user | Accountant and MD profiles, roles and authentication linkage |
| site | Development, contracting and company-level sites |
| party | Vendors, buyers, clients and other payment/receipt parties |
| cost_head | Site cost classifications |
| account | Bank and cash accounts, including RERA account roles |
| txn | Payments, receipts and internal transfers |
| obligation | Bills and agreements used to calculate vendor balances |
| import_run | Workbook previews, validation counts and import history |
| ca_batch | Frozen CA export files, filters and confirmation history |
| audit_log | Read-only change and activity history |
| app_setting | Application settings, with no foreign keys |

## Reading the relationships

PK means primary key, FK means foreign key, and UK means unique key. A crow's foot indicates zero or many child records. A circle beside the parent end indicates that a child's foreign-key field can be NULL. A required foreign key links each child to exactly one parent. The diagrams reflect SQL nullability; application rules can require a nullable field for a specific transaction or account type.

A transfer uses `account_id` for its source and `to_account_id` for its destination. `batch_id` identifies the original CA export, while `reversal_batch_id` identifies the batch reporting a later void. `import_id` provides provenance for both transactions and obligations.

Site and party aliases are JSON arrays in their respective tables. They are not separate alias tables. `audit_log.entity` and `entity_id` form a logical reference, not an enforced SQL foreign key. `app_user.auth_id` is a unique optional text value used for Supabase authentication linkage, with no external SQL foreign key in the application migration.

Money fields ending in `_paise` store integer paise. Most tables also have `created_at` and `updated_at`; those common fields are omitted for readability, and `audit_log` uses `at`.
