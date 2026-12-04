import { pgTable, serial, text, integer, bigint, boolean, timestamp, jsonb, index, uniqueIndex, check } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

const stamp = () => ({ createdAt: timestamp("created_at", { withTimezone: true, mode: "string" }).defaultNow().notNull(), updatedAt: timestamp("updated_at", { withTimezone: true, mode: "string" }).defaultNow().notNull() });
const money = (name: string) => bigint(name, { mode: "number" });

export const users = pgTable("app_user", {
  id: serial("id").primaryKey(), authId: text("auth_id").unique(), username: text("username").notNull().unique(),
  displayName: text("display_name").notNull(), role: text("role").notNull(), passwordHash: text("password_hash"),
  active: boolean("active").default(true).notNull(), failedAttempts: integer("failed_attempts").default(0).notNull(),
  lockedUntil: timestamp("locked_until", { withTimezone: true, mode: "string" }), ...stamp()
}, t => [check("user_role_check", sql`${t.role} in ('accountant','md')`)]);

export const sites = pgTable("site", {
  id: serial("id").primaryKey(), code: text("code").notNull().unique(), name: text("name").notNull(),
  type: text("type").notNull().default("DEVELOPMENT"), status: text("status").notNull().default("ACTIVE"),
  reraFlag: boolean("rera_flag").default(false).notNull(), aliases: jsonb("aliases").$type<string[]>().default([]).notNull(), ...stamp()
}, t => [check("site_type_check", sql`${t.type} in ('DEVELOPMENT','CONTRACTING','COMPANY')`), check("site_status_check", sql`${t.status} in ('ACTIVE','COMPLETED','ARCHIVED')`)]);

export const parties = pgTable("party", {
  id: serial("id").primaryKey(), name: text("name").notNull(), nameNorm: text("name_norm").notNull().unique(),
  kind: text("kind").notNull().default("SUPPLIER"), aliases: jsonb("aliases").$type<string[]>().default([]).notNull(),
  tallyLedger: text("tally_ledger").default("").notNull(), notes: text("notes").default("").notNull(),
  active: boolean("active").default(true).notNull(), ...stamp()
});

export const costHeads = pgTable("cost_head", {
  id: serial("id").primaryKey(), code: text("code").notNull().unique(), name: text("name").notNull(),
  groupName: text("group_name").default("OTHER").notNull(), reraEligible: boolean("rera_eligible").default(true).notNull(),
  tallyLedger: text("tally_ledger").default("").notNull(), sortOrder: integer("sort_order").default(0).notNull(),
  active: boolean("active").default(true).notNull(), ...stamp()
});

export const accounts = pgTable("account", {
  id: serial("id").primaryKey(), name: text("name").notNull().unique(), type: text("type").notNull().default("BANK_CURRENT"),
  reraRole: text("rera_role").notNull().default("NONE"), siteId: integer("site_id").references(() => sites.id),
  openingBalancePaise: money("opening_balance_paise").default(0).notNull(), openingDate: text("opening_date").notNull(),
  tallyLedger: text("tally_ledger").default("").notNull(), active: boolean("active").default(true).notNull(), ...stamp()
}, t => [index("account_site_idx").on(t.siteId), uniqueIndex("one_designated_per_site").on(t.siteId).where(sql`${t.reraRole} = 'DESIGNATED' and ${t.active} = true`), check("account_type_check", sql`${t.type} in ('BANK_CURRENT','BANK_OTHER','CASH')`), check("account_rera_check", sql`${t.reraRole} in ('NONE','COLLECTION','DESIGNATED','TRANSACTION') and (${t.reraRole} = 'NONE' or ${t.siteId} is not null)`)]);

export type PreviewRow = { sheet: string; row: number; type: "txn" | "obligation"; data: Record<string, unknown>; errors: string[]; warnings: string[]; partyDecision?: string };
export const importRuns = pgTable("import_run", {
  id: serial("id").primaryKey(), filename: text("filename").notNull(), fileSha256: text("file_sha256").notNull(),
  status: text("status").default("PREVIEW").notNull(), rowsTotal: integer("rows_total").default(0).notNull(),
  rowsOk: integer("rows_ok").default(0).notNull(), rowsWarning: integer("rows_warning").default(0).notNull(),
  rowsError: integer("rows_error").default(0).notNull(), rowsSkipped: integer("rows_skipped").default(0).notNull(),
  preview: jsonb("preview").$type<PreviewRow[]>().default([]).notNull(), undoReason: text("undo_reason"),
  approvedAt: timestamp("approved_at", { withTimezone: true, mode: "string" }), createdBy: integer("created_by").notNull().references(() => users.id), ...stamp()
}, t => [index("import_creator_idx").on(t.createdBy), check("import_status_check", sql`${t.status} in ('PREVIEW','APPROVED','DISCARDED','UNDONE')`)]);

export const obligations = pgTable("obligation", {
  id: serial("id").primaryKey(), kind: text("kind").default("BILL").notNull(), siteId: integer("site_id").notNull().references(() => sites.id),
  partyId: integer("party_id").notNull().references(() => parties.id), costHeadId: integer("cost_head_id").notNull().references(() => costHeads.id),
  amountPaise: money("amount_paise").notNull(), oblDate: text("obl_date").notNull(), reference: text("reference").notNull(),
  description: text("description").default("").notNull(), status: text("status").default("ACTIVE").notNull(), voidReason: text("void_reason"),
  importId: integer("import_id").references(() => importRuns.id), importSheet: text("import_sheet"), importRow: integer("import_row"),
  createdBy: integer("created_by").notNull().references(() => users.id), ...stamp()
}, t => [index("obligation_site_party_idx").on(t.siteId, t.partyId), index("obligation_cost_idx").on(t.costHeadId), index("obligation_import_idx").on(t.importId), uniqueIndex("obligation_reference_active").on(t.siteId,t.partyId,t.reference).where(sql`${t.status} = 'ACTIVE'`), check("obligation_amount_check", sql`${t.amountPaise} > 0`), check("obligation_kind_check", sql`${t.kind} in ('BILL','AGREEMENT')`)]);

export const caBatches = pgTable("ca_batch", {
  id: serial("id").primaryKey(), batchNo: text("batch_no").notNull().unique(), periodFrom: text("period_from").notNull(), periodTo: text("period_to").notNull(),
  siteId: integer("site_id").references(() => sites.id), accountId: integer("account_id").references(() => accounts.id),
  status: text("status").default("OPEN").notNull(), fileSha256: text("file_sha256").notNull(), fileBase64: text("file_base64"), storagePath: text("storage_path"),
  rowCount: integer("row_count").notNull(), correctionCount: integer("correction_count").default(0).notNull(),
  grossPaise: money("gross_paise").default(0).notNull(), confirmedAt: timestamp("confirmed_at", { withTimezone: true, mode: "string" }),
  confirmedBy: integer("confirmed_by").references(() => users.id), voidReason: text("void_reason"), createdBy: integer("created_by").notNull().references(() => users.id), ...stamp()
}, t => [index("batch_site_idx").on(t.siteId), index("batch_account_idx").on(t.accountId)]);

export const txns = pgTable("txn", {
  id: serial("id").primaryKey(), kind: text("kind").notNull(), txnDate: text("txn_date").notNull(),
  siteId: integer("site_id").references(() => sites.id), accountId: integer("account_id").notNull().references(() => accounts.id),
  toAccountId: integer("to_account_id").references(() => accounts.id), partyId: integer("party_id").references(() => parties.id),
  payeeRaw: text("payee_raw").default("").notNull(), costHeadId: integer("cost_head_id").references(() => costHeads.id),
  costNature: text("cost_nature"), receiptType: text("receipt_type"), grossPaise: money("gross_paise").notNull(),
  tdsPaise: money("tds_paise").default(0).notNull(), netPaise: money("net_paise").notNull(),
  tdsSection: text("tds_section").default("").notNull(), paymentMode: text("payment_mode").default("ONLINE").notNull(),
  instrumentRef: text("instrument_ref").default("").notNull(), voucherNo: text("voucher_no").default("").notNull(),
  description: text("description").notNull(), remarks: text("remarks").default("").notNull(),
  obligationId: integer("obligation_id").references(() => obligations.id), flatRef: text("flat_ref").default("").notNull(),
  isReraWithdrawal: boolean("is_rera_withdrawal").default(false).notNull(), booksStatus: text("books_status").default("CLASSIFIED").notNull(),
  batchId: integer("batch_id").references(() => caBatches.id), reversalBatchId: integer("reversal_batch_id").references(() => caBatches.id),
  status: text("status").default("ACTIVE").notNull(), voidReason: text("void_reason"), voidedAt: timestamp("voided_at", { withTimezone: true, mode: "string" }),
  voidedBy: integer("voided_by").references(() => users.id), source: text("source").default("MANUAL").notNull(),
  importId: integer("import_id").references(() => importRuns.id), importSheet: text("import_sheet"), importRow: integer("import_row"),
  createdBy: integer("created_by").notNull().references(() => users.id), updatedBy: integer("updated_by").notNull().references(() => users.id), ...stamp()
}, t => [index("txn_site_date_idx").on(t.siteId,t.txnDate), index("txn_party_idx").on(t.partyId), index("txn_account_date_idx").on(t.accountId,t.txnDate), index("txn_to_account_idx").on(t.toAccountId), index("txn_obligation_idx").on(t.obligationId), index("txn_batch_idx").on(t.batchId), index("txn_status_idx").on(t.booksStatus), index("txn_import_idx").on(t.importId), index("txn_voucher_idx").on(t.voucherNo), check("txn_money_check", sql`${t.grossPaise} > 0 and ${t.tdsPaise} >= 0 and ${t.tdsPaise} <= ${t.grossPaise} and ${t.netPaise} = ${t.grossPaise} - ${t.tdsPaise}`), check("txn_kind_check", sql`${t.kind} in ('PAYMENT','RECEIPT','TRANSFER')`), check("txn_transfer_check", sql`${t.kind} <> 'TRANSFER' or (${t.toAccountId} is not null and ${t.toAccountId} <> ${t.accountId} and ${t.tdsPaise} = 0 and ${t.siteId} is null)`)]);

export const appSettings = pgTable("app_setting", { id: serial("id").primaryKey(), key: text("key").notNull().unique(), value: jsonb("value").notNull(), ...stamp() });
export const auditLog = pgTable("audit_log", {
  id: serial("id").primaryKey(), entity: text("entity").notNull(), entityId: integer("entity_id").notNull(),
  action: text("action").notNull(), field: text("field"), oldValue: text("old_value"), newValue: text("new_value"),
  reason: text("reason"), userId: integer("user_id").references(() => users.id), at: timestamp("at", { withTimezone: true, mode: "string" }).defaultNow().notNull()
}, t => [index("audit_entity_idx").on(t.entity,t.entityId), index("audit_user_idx").on(t.userId)]);

export type User = typeof users.$inferSelect;
export type Actor = Pick<User,"id"|"username"|"displayName"|"role">;
export type Txn = typeof txns.$inferSelect;
export type Obligation = typeof obligations.$inferSelect;
export type Site = typeof sites.$inferSelect;
export type Party = typeof parties.$inferSelect;
export type Account = typeof accounts.$inferSelect;
export type CostHead = typeof costHeads.$inferSelect;
export type ImportRun = typeof importRuns.$inferSelect;
export type Batch = typeof caBatches.$inferSelect;
export type Audit = typeof auditLog.$inferSelect;
export type AppState = { sites: Site[]; parties: Party[]; accounts: Account[]; costHeads: CostHead[]; txns: Txn[]; obligations: Obligation[]; imports: ImportRun[]; batches: Omit<Batch,"fileBase64">[]; audit: Audit[]; users: Actor[] };
