import { sql } from "drizzle-orm";
import type { Database } from "../src/db";
import { appSettings, costHeads, sites } from "../src/db/schema";

export const STANDARD_COST_HEADS = [
  ["LAND", "Land and landowner payments", "OTHER", true],
  ["APPR", "Approvals, permits and statutory fees", "SERVICES", true],
  ["PROF", "Architect, engineer and consultant fees", "SERVICES", true],
  ["EXCV", "Excavation and earthwork", "LABOUR", true],
  ["STEEL", "Steel", "MATERIAL", true],
  ["CEMENT", "Cement", "MATERIAL", true],
  ["RMC", "Ready-mix concrete", "MATERIAL", true],
  ["SAND", "Sand and aggregate", "MATERIAL", true],
  ["BRICK", "Bricks and blocks", "MATERIAL", true],
  ["CIVIL", "Civil and masonry work", "LABOUR", true],
  ["ELEC", "Electrical, material and work", "LABOUR", true],
  ["PLUMB", "Plumbing and sanitary, material and work", "LABOUR", true],
  ["CARP", "Carpentry, doors and windows", "LABOUR", true],
  ["TILES", "Flooring and tiles", "MATERIAL", true],
  ["PAINT", "Painting", "LABOUR", true],
  ["SITEX", "Site expenses (power, water, transport)", "OTHER", true],
  ["MKTG", "Sales and marketing", "SERVICES", false],
  ["MISC", "Other construction costs", "OTHER", true],
] as const;

/** Install reference data and protect API roles without changing any existing master choices. */
export async function installDefaults(db: Database) {
  await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(73819541)`);
    await tx.insert(sites).values({ code: "COMPANY", name: "Company", type: "COMPANY" }).onConflictDoNothing();
    await tx.insert(costHeads).values(STANDARD_COST_HEADS.map(([code, name, groupName, reraEligible], sortOrder) => ({
      code, name, groupName, reraEligible, sortOrder,
    }))).onConflictDoNothing();
    await tx.insert(appSettings).values([
      { key: "future_date_days", value: 7 },
      { key: "fuzzy_min_score", value: "0.80" },
      { key: "budget_watch_pct", value: 90 },
      { key: "rera_min_deposit_pct", value: 70 },
      { key: "rera_tie_share", value: 100 },
      { key: "rera_cap_by_certificate", value: true },
      { key: "nature_keywords", value: { PF: "STATUTORY", "income tax": "STATUTORY", TDS: "STATUTORY", GST: "STATUTORY", chit: "FINANCING", loan: "FINANCING", salary: "COMPANY_OVERHEAD", rent: "COMPANY_OVERHEAD" } },
    ]).onConflictDoNothing();

    // The application uses a protected server DB connection. Publishable API keys
    // must not expose ledger tables, passwords, import previews, or frozen exports.
    await tx.execute(sql.raw(`DO $$
      DECLARE
        ledger_table text;
        api_role text;
        ledger_sequence text;
      BEGIN
        FOREACH ledger_table IN ARRAY ARRAY[
          'app_user', 'site', 'party', 'cost_head', 'account', 'txn',
          'obligation', 'import_run', 'ca_batch', 'app_setting', 'audit_log'
        ] LOOP
          EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', ledger_table);
          EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC', ledger_table);
          ledger_sequence := pg_get_serial_sequence('public.' || ledger_table, 'id');
          IF ledger_sequence IS NOT NULL THEN
            EXECUTE format('REVOKE ALL ON SEQUENCE %s FROM PUBLIC', ledger_sequence);
          END IF;
          FOREACH api_role IN ARRAY ARRAY['anon', 'authenticated'] LOOP
            IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = api_role) THEN
              EXECUTE format('REVOKE ALL ON TABLE public.%I FROM %I', ledger_table, api_role);
              IF ledger_sequence IS NOT NULL THEN
                EXECUTE format('REVOKE ALL ON SEQUENCE %s FROM %I', ledger_sequence, api_role);
              END IF;
            END IF;
          END LOOP;
        END LOOP;
      END $$;`));
  });
}
