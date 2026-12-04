import { and, asc, desc, eq, sql } from "drizzle-orm";
import { getDb, type Database, type DbTransaction } from "@/db";
import { accounts, auditLog, caBatches, costHeads, importRuns, obligations, parties, sites, txns, users, type Actor, type AppState, type Obligation, type Txn } from "@/db/schema";
import { checkedInteger, financialYear, normalise, normaliseSite, parseMoney, todayInIndia } from "@/lib/money";
import { obligationBalance } from "@/lib/reports";

type ReadDb = Database | DbTransaction;
const KINDS = ["PAYMENT", "RECEIPT", "TRANSFER"];
const NATURES = ["SITE_COST", "COMPANY_OVERHEAD", "FINANCING", "STATUTORY"];
const RECEIPTS = ["BUYER_INSTALMENT", "CONTRACT_RECEIPT", "PARTNER_FUNDING", "LOAN_DISBURSEMENT", "VENDOR_REFUND", "OTHER"];
const MODES = ["CASH", "CHEQUE", "ONLINE", "UPI", "DD", "OTHER"];

export function assertAccountant(actor: Actor): void {
  if (!actor || actor.role !== "accountant") throw new Error("403: Only the accountant can change records.");
}

/** Serialize authoritative writes, including batch generation and import approval. */
export async function withWrite<T>(actor: Actor, operation: (db: DbTransaction) => Promise<T>): Promise<T> {
  assertAccountant(actor);
  return getDb().transaction(async db => {
    await db.execute(sql`select pg_advisory_xact_lock(7241001)`);
    const [user] = await db.select({ role: users.role, active: users.active }).from(users).where(eq(users.id, actor.id));
    if (!user?.active || user.role !== "accountant") throw new Error("403: Your account no longer has permission to change records.");
    return operation(db);
  });
}

function serialise(value: unknown): string | null {
  return value === undefined || value === null ? null : typeof value === "string" ? value : JSON.stringify(value);
}

export async function recordAudit(db: ReadDb, entity: string, entityId: number, action: string, actor: Actor, previous?: Record<string, unknown>, next?: Record<string, unknown>, reason?: string): Promise<void> {
  if (action === "UPDATE" && previous && next) {
    const changes = Object.entries(next).filter(([key, value]) => key !== "updatedAt" && key !== "updatedBy" && serialise(value) !== serialise(previous[key]));
    if (!changes.length) return;
    await db.insert(auditLog).values(changes.map(([field, value]) => ({ entity, entityId, action, field, oldValue: serialise(previous[field]), newValue: serialise(value), reason: reason ?? null, userId: actor.id })));
    return;
  }
  await db.insert(auditLog).values({ entity, entityId, action, oldValue: serialise(previous), newValue: serialise(next), reason: reason ?? null, userId: actor.id });
}

export async function loadStateWith(db: ReadDb): Promise<AppState> {
  const batchFields = { id: caBatches.id, batchNo: caBatches.batchNo, periodFrom: caBatches.periodFrom, periodTo: caBatches.periodTo, siteId: caBatches.siteId, accountId: caBatches.accountId, status: caBatches.status, fileSha256: caBatches.fileSha256, storagePath: caBatches.storagePath, rowCount: caBatches.rowCount, correctionCount: caBatches.correctionCount, grossPaise: caBatches.grossPaise, confirmedAt: caBatches.confirmedAt, confirmedBy: caBatches.confirmedBy, voidReason: caBatches.voidReason, createdBy: caBatches.createdBy, createdAt: caBatches.createdAt, updatedAt: caBatches.updatedAt };
  const [siteRows, partyRows, accountRows, headRows, txnRows, obligationRows, importRows, batchRows, auditRows, userRows] = await Promise.all([
    db.select().from(sites).orderBy(asc(sites.id)), db.select().from(parties).orderBy(asc(parties.name)),
    db.select().from(accounts).orderBy(asc(accounts.id)), db.select().from(costHeads).orderBy(asc(costHeads.sortOrder), asc(costHeads.id)),
    db.select().from(txns).orderBy(desc(txns.txnDate), desc(txns.id)), db.select().from(obligations).orderBy(desc(obligations.oblDate), desc(obligations.id)),
    db.select().from(importRuns).orderBy(desc(importRuns.id)), db.select(batchFields).from(caBatches).orderBy(desc(caBatches.id)),
    db.select().from(auditLog).orderBy(desc(auditLog.id)), db.select({ id: users.id, username: users.username, displayName: users.displayName, role: users.role }).from(users)
  ]);
  return { sites: siteRows, parties: partyRows, accounts: accountRows, costHeads: headRows, txns: txnRows, obligations: obligationRows, imports: importRows, batches: batchRows, audit: auditRows, users: userRows };
}

export async function loadState(): Promise<AppState> {
  // One repeatable-read snapshot keeps a dashboard coherent during concurrent writes.
  return getDb().transaction(db => loadStateWith(db), { isolationLevel: "repeatable read", accessMode: "read only" });
}

function text(input: unknown, max = 2000): string {
  if (input === undefined || input === null) return "";
  if (typeof input !== "string" && typeof input !== "number") throw new Error("Enter a text value.");
  const result = String(input).trim();
  if (result.length > max) throw new Error(`Text must be ${max} characters or fewer.`);
  return result;
}

function requiredText(input: unknown, label: string, max = 2000): string {
  const result = text(input, max);
  if (!result) throw new Error(`E01: ${label} is required.`);
  return result;
}

function idValue(input: unknown): number | null {
  if (input === undefined || input === null || input === "") return null;
  if ((typeof input !== "number" && typeof input !== "string") || (typeof input === "string" && !/^\d+$/.test(input))) throw new Error("Enter a valid record identifier.");
  const id = Number(input);
  if (!Number.isSafeInteger(id) || id <= 0) throw new Error("Enter a valid record identifier.");
  return id;
}

function enumValue(input: unknown, allowed: string[], label: string, fallback?: string): string {
  const value = text(input) || fallback || "";
  if (!allowed.includes(value)) throw new Error(`E08: Choose a valid ${label}.`);
  return value;
}

function bool(input: unknown, fallback = false): boolean {
  if (input === undefined || input === null || input === "") return fallback;
  if ([true, "true", "on", "Y", 1, "1"].includes(input as never)) return true;
  if ([false, "false", "N", 0, "0"].includes(input as never)) return false;
  throw new Error("Choose a valid yes or no value.");
}

export function validateDate(input: unknown, label = "Date"): string {
  const value = text(input);
  const date = new Date(`${value}T00:00:00Z`);
  const last = new Date(`${todayInIndia()}T00:00:00Z`);
  last.setUTCDate(last.getUTCDate() + 7);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value || value < "2015-04-01" || date > last) {
    throw new Error(`E02: ${label} must be a real date from 01-Apr-2015 to seven days from today.`);
  }
  return value;
}

function amount(input: Record<string, unknown>, key: string, allowZero = false): number {
  if (Object.hasOwn(input, key) && input[key] !== undefined) {
    if ((input[key] === "" || input[key] === null) && allowZero) return 0;
    return parseMoney(String(input[key] ?? ""), allowZero);
  }
  const raw = input[`${key}Paise`];
  if (raw !== undefined && raw !== null && raw !== "") {
    const result = checkedInteger(typeof raw === "number" ? raw : Number(raw));
    if (result < 0 || (!allowZero && result === 0)) throw new Error("E05: Amount must be above zero and deductions cannot be negative.");
    return result;
  }
  return allowZero ? 0 : parseMoney("0");
}

function assertReferenced<T extends { id: number }>(rows: T[], id: number | null, label: string, code: string, valid?: (row: T) => boolean): T | undefined {
  if (id === null) return undefined;
  const row = rows.find(row => row.id === id);
  if (!row || (valid && !valid(row))) throw new Error(`${code}: ${label} is missing or inactive.`);
  return row;
}

export function validateTransaction(input: Record<string, unknown>, state: AppState, existing?: Txn) {
  const kind = enumValue(input.kind, KINDS, "transaction kind", "PAYMENT");
  const txnDate = validateDate(input.txnDate);
  let siteId = idValue(input.siteId);
  const accountId = idValue(input.accountId);
  let toAccountId = idValue(input.toAccountId);
  let partyId = idValue(input.partyId);
  let costHeadId = idValue(input.costHeadId);
  let obligationId = idValue(input.obligationId);
  let costNature = text(input.costNature) || null;
  let receiptType = text(input.receiptType) || null;
  const grossPaise = amount(input, "gross");
  const tdsPaise = amount(input, "tds", true);
  if (tdsPaise > grossPaise) throw new Error("E06: TDS cannot exceed the gross amount.");
  if (!accountId) throw new Error("E01: Account is required.");
  const account = assertReferenced(state.accounts, accountId, "Account", "E04", row => row.active || row.id === existing?.accountId)!;
  if (kind === "TRANSFER") {
    siteId = null; partyId = null; costHeadId = null; obligationId = null; costNature = null; receiptType = null;
    if (!toAccountId || toAccountId === accountId) throw new Error("E11: Choose two different accounts for a transfer.");
    assertReferenced(state.accounts, toAccountId, "Destination account", "E04", row => row.active || row.id === existing?.toAccountId);
    if (tdsPaise !== 0) throw new Error("E06: Transfers cannot include TDS.");
  } else {
    toAccountId = null;
    assertReferenced(state.sites, siteId, "Site", "E03", row => row.status !== "ARCHIVED" || row.id === existing?.siteId);
    assertReferenced(state.parties, partyId, "Party", "E01", row => row.active || row.id === existing?.partyId);
    if (kind === "PAYMENT") {
      if (costNature && !NATURES.includes(costNature)) throw new Error("E08: Choose a valid cost nature.");
      receiptType = null;
      if (costNature && costNature !== "SITE_COST") costHeadId = null;
    } else {
      costNature = null;
      if (receiptType && !RECEIPTS.includes(receiptType)) throw new Error("E08: Choose a valid receipt type.");
      if (receiptType !== "VENDOR_REFUND") costHeadId = null;
    }
    if (obligationId) {
      if (!(kind === "PAYMENT" && costNature === "SITE_COST") && !(kind === "RECEIPT" && receiptType === "VENDOR_REFUND")) throw new Error("E12: Only site-cost payments and vendor refunds can link to a bill or agreement.");
      const obligation = state.obligations.find(row => row.id === obligationId && row.status === "ACTIVE");
      if (!obligation) throw new Error("E09: Bill or agreement is missing or has been voided.");
      if (partyId !== obligation.partyId || siteId !== obligation.siteId) throw new Error("E12: Payment and bill must have the same vendor and site.");
      if (costHeadId && costHeadId !== obligation.costHeadId) throw new Error("E13: Cost head must match the linked bill or agreement.");
      costHeadId = obligation.costHeadId;
    }
    assertReferenced(state.costHeads, costHeadId, "Cost head", "E07", row => row.active || row.id === existing?.costHeadId);
  }
  const isReraWithdrawal = bool(input.isReraWithdrawal);
  if (isReraWithdrawal && (kind !== "TRANSFER" || account.reraRole !== "DESIGNATED")) throw new Error("E11: A RERA withdrawal must transfer from a designated account.");
  const paymentMode = enumValue(input.paymentMode, MODES, "payment mode", "ONLINE");
  const classified = kind === "TRANSFER" ? !!toAccountId : kind === "PAYMENT" ? !!siteId && !!partyId && !!costNature && (costNature !== "SITE_COST" || !!costHeadId) : !!siteId && !!partyId && !!receiptType && (receiptType !== "VENDOR_REFUND" || !!costHeadId);
  return {
    kind, txnDate, siteId, accountId, toAccountId, partyId, costHeadId, obligationId, costNature, receiptType,
    grossPaise, tdsPaise, netPaise: checkedInteger(grossPaise - tdsPaise),
    payeeRaw: text(input.payeeRaw) || state.parties.find(party => party.id === partyId)?.name || "",
    tdsSection: text(input.tdsSection, 200), paymentMode, instrumentRef: text(input.instrumentRef, 200), voucherNo: text(input.voucherNo, 200),
    description: requiredText(input.description, "Description"), remarks: text(input.remarks),
    flatRef: kind === "RECEIPT" && receiptType === "BUYER_INSTALMENT" ? text(input.flatRef, 200) : "",
    isReraWithdrawal, booksStatus: classified ? "CLASSIFIED" : "NOT_CLASSIFIED"
  };
}

export function validateObligation(input: Record<string, unknown>, state: AppState, existing?: Obligation) {
  const siteId = idValue(input.siteId), partyId = idValue(input.partyId), costHeadId = idValue(input.costHeadId);
  if (!siteId || !partyId || !costHeadId) throw new Error("E01: Site, vendor and cost head are required.");
  assertReferenced(state.sites, siteId, "Site", "E03", row => row.status !== "ARCHIVED" || row.id === existing?.siteId);
  assertReferenced(state.parties, partyId, "Vendor", "E01", row => row.active || row.id === existing?.partyId);
  assertReferenced(state.costHeads, costHeadId, "Cost head", "E07", row => row.active || row.id === existing?.costHeadId);
  const kind = enumValue(input.kind, ["BILL", "AGREEMENT"], "bill or agreement kind", "BILL");
  const reference = requiredText(input.reference, "Reference", 200);
  if (state.obligations.some(row => row.id !== existing?.id && row.status === "ACTIVE" && row.siteId === siteId && row.partyId === partyId && row.reference === reference)) throw new Error("A bill or agreement with this reference already exists for this vendor and site.");
  return { siteId, partyId, costHeadId, kind, reference, amountPaise: amount(input, "amount"), oblDate: validateDate(input.oblDate), description: text(input.description) };
}

export async function saveTransaction(input: Record<string, unknown>, actor: Actor, id?: number): Promise<Txn> {
  return withWrite(actor, async db => {
    const state = await loadStateWith(db);
    const existing = id ? state.txns.find(row => row.id === id) : undefined;
    if (id && !existing) throw new Error("Transaction not found.");
    if (existing?.status === "VOID") throw new Error("Voided transactions cannot be edited. Enter a new record instead.");
    if (existing?.batchId || existing?.booksStatus === "CONFIRMED_BY_CA" || existing?.booksStatus === "IN_EXPORT_BATCH") throw new Error("This transaction is locked by a CA batch. Void an open batch first, or void and re-enter a confirmed transaction.");
    const values = validateTransaction({ ...existing, ...input }, state, existing);
    if (existing) {
      const [saved] = await db.update(txns).set({ ...values, updatedBy: actor.id, updatedAt: new Date().toISOString() }).where(eq(txns.id, existing.id)).returning();
      await recordAudit(db, "txn", saved.id, "UPDATE", actor, existing, saved);
      return saved;
    }
    const [saved] = await db.insert(txns).values({ ...values, createdBy: actor.id, updatedBy: actor.id }).returning();
    await recordAudit(db, "txn", saved.id, "CREATE", actor, undefined, saved);
    return saved;
  });
}

export async function voidTransaction(id: number, reason: string, actor: Actor): Promise<void> {
  const explanation = requiredText(reason, "Reason");
  await withWrite(actor, async db => {
    const [current] = await db.select().from(txns).where(eq(txns.id, id));
    if (!current) throw new Error("Transaction not found.");
    if (current.status === "VOID") throw new Error("This transaction has already been voided.");
    if (current.batchId) {
      const [batch] = await db.select().from(caBatches).where(eq(caBatches.id, current.batchId));
      if (batch?.status === "OPEN") throw new Error(`This transaction is locked in ${batch.batchNo}. Void the open batch before changing it.`);
    }
    const [saved] = await db.update(txns).set({ status: "VOID", voidReason: explanation, voidedAt: new Date().toISOString(), voidedBy: actor.id, updatedBy: actor.id, updatedAt: new Date().toISOString() }).where(eq(txns.id, id)).returning();
    await recordAudit(db, "txn", id, "VOID", actor, current, saved, explanation);
  });
}

export async function saveObligation(input: Record<string, unknown>, actor: Actor, id?: number): Promise<Obligation> {
  return withWrite(actor, async db => {
    const state = await loadStateWith(db);
    const existing = id ? state.obligations.find(row => row.id === id) : undefined;
    if (id && !existing) throw new Error("Bill or agreement not found.");
    if (existing?.status === "VOID") throw new Error("Voided bills cannot be edited. Enter a new bill instead.");
    const values = validateObligation({ ...existing, ...input }, state, existing);
    if (existing) {
      const linked = state.txns.filter(row => row.status === "ACTIVE" && row.obligationId === existing.id);
      if (linked.length && (existing.siteId !== values.siteId || existing.partyId !== values.partyId || existing.costHeadId !== values.costHeadId)) throw new Error(`Unlink or void the ${linked.length} active linked transaction(s) before changing the bill's site, vendor or cost head.`);
      const [saved] = await db.update(obligations).set({ ...values, updatedAt: new Date().toISOString() }).where(eq(obligations.id, existing.id)).returning();
      await recordAudit(db, "obligation", saved.id, "UPDATE", actor, existing, saved);
      return saved;
    }
    const [saved] = await db.insert(obligations).values({ ...values, createdBy: actor.id }).returning();
    await recordAudit(db, "obligation", saved.id, "CREATE", actor, undefined, saved);
    return saved;
  });
}

export async function voidObligation(id: number, reason: string, actor: Actor): Promise<void> {
  const explanation = requiredText(reason, "Reason");
  await withWrite(actor, async db => {
    const [current] = await db.select().from(obligations).where(eq(obligations.id, id));
    if (!current) throw new Error("Bill or agreement not found.");
    if (current.status === "VOID") throw new Error("This bill has already been voided.");
    const linked = await db.select({ id: txns.id }).from(txns).where(and(eq(txns.obligationId, id), eq(txns.status, "ACTIVE")));
    if (linked.length) throw new Error(`Cannot void this bill: ${linked.length} active linked payment(s) or refund(s): ${linked.map(row => `TX-${String(row.id).padStart(6, "0")}`).join(", ")}. Unlink or void them first.`);
    const [saved] = await db.update(obligations).set({ status: "VOID", voidReason: explanation, updatedAt: new Date().toISOString() }).where(eq(obligations.id, id)).returning();
    await recordAudit(db, "obligation", id, "VOID", actor, current, saved, explanation);
  });
}

function aliasValues(input: unknown): string[] {
  const values = Array.isArray(input) ? input.map(value => text(value, 200)) : text(input).split(/[,\n]/).map(value => value.trim());
  return [...new Set(values.filter(Boolean))];
}

export async function saveMaster(entity: "site" | "party" | "account" | "costHead", input: Record<string, unknown>, actor: Actor, id?: number): Promise<unknown> {
  return withWrite(actor, async db => {
    const state = await loadStateWith(db);
    if (entity === "site") {
      const existing = id ? state.sites.find(row => row.id === id) : undefined;
      if (id && !existing) throw new Error("Site not found.");
      const merged: Record<string, unknown> = { ...existing, ...input };
      const code = requiredText(merged.code, "Site code", 25).toUpperCase();
      if (!/^[A-Z0-9][A-Z0-9/-]*$/.test(code)) throw new Error("Use letters, numbers, slashes or hyphens in a site code.");
      const aliases = aliasValues(merged.aliases);
      const values = { code, name: requiredText(merged.name, "Site name", 200), type: enumValue(merged.type, ["DEVELOPMENT", "CONTRACTING", "COMPANY"], "site type", "DEVELOPMENT"), status: enumValue(merged.status, ["ACTIVE", "COMPLETED", "ARCHIVED"], "site status", "ACTIVE"), reraFlag: bool(merged.reraFlag), aliases };
      if (existing?.code === "COMPANY" && (code !== "COMPANY" || values.status !== "ACTIVE" || values.type !== "COMPANY")) throw new Error("The built-in COMPANY site must keep its code, type and active status.");
      if (!existing && values.type === "COMPANY") throw new Error("Use the built-in COMPANY site for company-level items.");
      const keys = [code, ...aliases].map(normaliseSite);
      if (keys.some(key => !key)) throw new Error("Enter a valid site alias.");
      if (new Set(keys).size !== keys.length) throw new Error("Site code and aliases must be distinct.");
      const collision = state.sites.find(row => row.id !== id && [row.code, ...row.aliases].some(value => keys.includes(normaliseSite(value))));
      if (collision) throw new Error(`A site code or alias already belongs to ${collision.code}.`);
      const [saved] = existing ? await db.update(sites).set({ ...values, updatedAt: new Date().toISOString() }).where(eq(sites.id, existing.id)).returning() : await db.insert(sites).values(values).returning();
      await recordAudit(db, "site", saved.id, existing ? "UPDATE" : "CREATE", actor, existing, saved);
      return saved;
    }
    if (entity === "party") {
      const existing = id ? state.parties.find(row => row.id === id) : undefined;
      if (id && !existing) throw new Error("Party not found.");
      const merged: Record<string, unknown> = { ...existing, ...input };
      const name = requiredText(merged.name, "Party name", 200), nameNorm = normalise(name), aliases = aliasValues(merged.aliases);
      const keys = [name, ...aliases].map(normalise);
      if (!nameNorm || keys.some(key => !key)) throw new Error("Names and aliases need at least one letter or number.");
      if (new Set(keys).size !== keys.length) throw new Error("Party name and aliases must be distinct after normalisation.");
      const collision = state.parties.find(row => row.id !== id && (row.nameNorm === nameNorm || (row.active && [row.name, ...row.aliases].some(value => keys.includes(normalise(value))))));
      if (collision) throw new Error(`This party name or alias already belongs to ${collision.name}.`);
      const values = { name, nameNorm, aliases, kind: enumValue(merged.kind, ["SUPPLIER", "CONTRACTOR", "STAFF", "AUTHORITY", "PARTNER", "LANDOWNER", "BUYER", "CLIENT", "LENDER", "OTHER"], "party kind", "SUPPLIER"), tallyLedger: text(merged.tallyLedger, 200), notes: text(merged.notes), active: bool(merged.active, true) };
      const [saved] = existing ? await db.update(parties).set({ ...values, updatedAt: new Date().toISOString() }).where(eq(parties.id, existing.id)).returning() : await db.insert(parties).values(values).returning();
      await recordAudit(db, "party", saved.id, existing ? "UPDATE" : "CREATE", actor, existing, saved);
      return saved;
    }
    if (entity === "costHead") {
      const existing = id ? state.costHeads.find(row => row.id === id) : undefined;
      if (id && !existing) throw new Error("Cost head not found.");
      const merged: Record<string, unknown> = { ...existing, ...input };
      const code = requiredText(merged.code, "Cost head code", 25).toUpperCase();
      if (state.costHeads.some(row => row.id !== id && row.code === code)) throw new Error("This cost head code is already used.");
      const values = { code, name: requiredText(merged.name, "Cost head name", 200), groupName: enumValue(merged.groupName, ["MATERIAL", "LABOUR", "SERVICES", "OTHER"], "cost group", "OTHER"), reraEligible: bool(merged.reraEligible, true), tallyLedger: text(merged.tallyLedger, 200), sortOrder: Number(merged.sortOrder || 0), active: bool(merged.active, true) };
      if (!Number.isSafeInteger(values.sortOrder) || values.sortOrder < 0) throw new Error("Sort order must be a non-negative whole number.");
      const [saved] = existing ? await db.update(costHeads).set({ ...values, updatedAt: new Date().toISOString() }).where(eq(costHeads.id, existing.id)).returning() : await db.insert(costHeads).values(values).returning();
      await recordAudit(db, "costHead", saved.id, existing ? "UPDATE" : "CREATE", actor, existing, saved);
      return saved;
    }
    if (entity === "account") {
      const existing = id ? state.accounts.find(row => row.id === id) : undefined;
      if (id && !existing) throw new Error("Account not found.");
      const merged: Record<string, unknown> = { ...existing, ...input };
      const name = requiredText(merged.name, "Account name", 200);
      if (state.accounts.some(row => row.id !== id && row.name.toLowerCase() === name.toLowerCase())) throw new Error("An account with this name already exists.");
      const reraRole = enumValue(merged.reraRole, ["NONE", "COLLECTION", "DESIGNATED", "TRANSACTION"], "RERA role", "NONE");
      const siteId = reraRole === "NONE" ? null : idValue(merged.siteId);
      if (reraRole !== "NONE" && !siteId) throw new Error("Select the RERA site for this account.");
      const site = assertReferenced(state.sites, siteId, "RERA site", "E03");
      if (site && !site.reraFlag) throw new Error("The selected site must be marked as RERA.");
      if (reraRole === "DESIGNATED" && state.accounts.some(row => row.id !== id && row.active && row.siteId === siteId && row.reraRole === "DESIGNATED") && bool(merged.active, true)) throw new Error("This site already has an active designated account.");
      let openingBalancePaise: number;
      if (merged.openingBalance !== undefined && merged.openingBalance !== "") {
        const balance = String(merged.openingBalance).trim();
        openingBalancePaise = balance.startsWith("-") ? -parseMoney(balance.slice(1), true) : parseMoney(balance, true);
      } else openingBalancePaise = checkedInteger(Number(merged.openingBalancePaise ?? 0));
      const values = { name, type: enumValue(merged.type, ["BANK_CURRENT", "BANK_OTHER", "CASH"], "account type", "BANK_CURRENT"), reraRole, siteId, openingBalancePaise, openingDate: validateDate(merged.openingDate ?? todayInIndia(), "Opening date"), tallyLedger: text(merged.tallyLedger, 200), active: bool(merged.active, true) };
      if (existing && (values.siteId !== existing.siteId || values.reraRole !== existing.reraRole) && state.txns.some(row => row.status === "ACTIVE" && row.isReraWithdrawal && row.accountId === existing.id)) throw new Error("The RERA role and site cannot change while this account has active RERA withdrawals.");
      const [saved] = existing ? await db.update(accounts).set({ ...values, updatedAt: new Date().toISOString() }).where(eq(accounts.id, existing.id)).returning() : await db.insert(accounts).values(values).returning();
      await recordAudit(db, "account", saved.id, existing ? "UPDATE" : "CREATE", actor, existing, saved);
      return saved;
    }
    throw new Error("Unknown reference-data type.");
  });
}

export async function mergeParties(sourceId: number, targetId: number, actor: Actor): Promise<void> {
  if (sourceId === targetId) throw new Error("Choose two different parties.");
  await withWrite(actor, async db => {
    const state = await loadStateWith(db), source = state.parties.find(row => row.id === sourceId), target = state.parties.find(row => row.id === targetId);
    if (!source?.active || !target?.active) throw new Error("Both parties must be active.");
    const moved = state.txns.filter(row => row.partyId === sourceId);
    const locked = moved.filter(row => row.batchId || row.booksStatus === "IN_EXPORT_BATCH" || row.booksStatus === "CONFIRMED_BY_CA");
    if (locked.length) throw new Error(`Cannot merge: ${locked.length} transaction(s) belong to CA batches. Keep their exported identity unchanged.`);
    const sourceObligations = state.obligations.filter(row => row.partyId === sourceId);
    if (sourceObligations.some(row => row.status === "ACTIVE" && state.obligations.some(other => other.partyId === targetId && other.status === "ACTIVE" && other.siteId === row.siteId && other.reference === row.reference))) throw new Error("Cannot merge: both parties have an active bill with the same site and reference. Resolve the references first.");
    const aliases = [...new Map([...target.aliases, source.name, ...source.aliases].filter(value => normalise(value) !== target.nameNorm).map(value => [normalise(value), value])).values()];
    const keys = aliases.map(normalise);
    const collision = state.parties.find(row => row.active && row.id !== sourceId && row.id !== targetId && [row.name, ...row.aliases].some(value => keys.includes(normalise(value))));
    if (collision) throw new Error(`Cannot merge: an alias belongs to ${collision.name}.`);
    for (const row of moved) {
      const [saved] = await db.update(txns).set({ partyId: targetId, updatedBy: actor.id, updatedAt: new Date().toISOString() }).where(eq(txns.id, row.id)).returning();
      await recordAudit(db, "txn", row.id, "MERGE", actor, row, saved, `Party ${source.name} merged into ${target.name}`);
    }
    for (const row of sourceObligations) {
      const [saved] = await db.update(obligations).set({ partyId: targetId, updatedAt: new Date().toISOString() }).where(eq(obligations.id, row.id)).returning();
      await recordAudit(db, "obligation", row.id, "MERGE", actor, row, saved, `Party ${source.name} merged into ${target.name}`);
    }
    await db.update(parties).set({ aliases, updatedAt: new Date().toISOString() }).where(eq(parties.id, targetId));
    await db.update(parties).set({ active: false, aliases: [], updatedAt: new Date().toISOString() }).where(eq(parties.id, sourceId));
    await recordAudit(db, "party", sourceId, "MERGE", actor, source, { targetId, movedTransactions: moved.length, movedObligations: sourceObligations.length }, `Merged into ${target.name}`);
    await recordAudit(db, "party", targetId, "UPDATE", actor, target, { ...target, aliases });
  });
}

export async function linkPayments(obligationId: number, txnIds: number[], actor: Actor): Promise<void> {
  if (!txnIds.length) throw new Error("Select at least one payment or refund.");
  if (new Set(txnIds).size !== txnIds.length) throw new Error("Each payment can be linked once.");
  await withWrite(actor, async db => {
    const state = await loadStateWith(db), obligation = state.obligations.find(row => row.id === obligationId && row.status === "ACTIVE");
    if (!obligation) throw new Error("Bill or agreement not found.");
    const candidates = txnIds.map(id => state.txns.find(row => row.id === id));
    for (const row of candidates) {
      if (!row || row.status !== "ACTIVE") throw new Error("Every selected transaction must be active.");
      if (row.batchId) throw new Error("A selected transaction is locked by a CA batch.");
      validateTransaction({ ...row, obligationId }, state, row);
    }
    for (const row of candidates as Txn[]) {
      const values = validateTransaction({ ...row, obligationId }, state, row);
      const [saved] = await db.update(txns).set({ ...values, updatedAt: new Date().toISOString(), updatedBy: actor.id }).where(eq(txns.id, row.id)).returning();
      await recordAudit(db, "txn", row.id, "UPDATE", actor, row, saved, `Linked to ${obligation.reference}`);
    }
  });
}

export function getWarnings(txn: Txn, state: AppState): string[] {
  if (txn.status !== "ACTIVE") return [];
  const warnings: string[] = [];
  if (state.txns.some(row => row.id !== txn.id && row.status === "ACTIVE" && row.kind === txn.kind && row.txnDate === txn.txnDate && row.partyId === txn.partyId && row.grossPaise === txn.grossPaise && row.siteId === txn.siteId)) warnings.push("W01: Possible duplicate: kind, date, party, amount and site match another active row.");
  if (txn.voucherNo && state.txns.some(row => row.id !== txn.id && row.status === "ACTIVE" && row.kind === txn.kind && row.voucherNo === txn.voucherNo && financialYear(row.txnDate) === financialYear(txn.txnDate))) warnings.push("W02: This voucher number repeats within the same financial year and transaction kind.");
  if (!txn.voucherNo && txn.kind !== "TRANSFER") warnings.push("W05: Voucher number is missing.");
  if (/\bout\s+of\s*[\d,]+|\bbal(?:ance)?\b/i.test(txn.remarks)) warnings.push("W06: Remark may describe a part-payment. Link it to a bill or agreement.");
  if (txn.kind === "PAYMENT" && !txn.obligationId && state.obligations.some(row => row.status === "ACTIVE" && row.partyId === txn.partyId && row.siteId === txn.siteId && obligationBalance(row, state).stillOwed > 0)) warnings.push("W07: This vendor has an open bill or agreement at the site; this payment is unlinked.");
  return warnings;
}

export type QualityIssue = { code: string; title: string; detail: string; txnId?: number; obligationId?: number };
export function getQuality(state: AppState): QualityIssue[] {
  const issues: QualityIssue[] = [];
  for (const txn of state.txns.filter(row => row.status === "ACTIVE")) {
    if (txn.booksStatus === "NOT_CLASSIFIED") issues.push({ code: "UNCLASSIFIED", title: "Incomplete classification", detail: `${txn.description}: add the missing site, party, nature or cost head.`, txnId: txn.id });
    for (const warning of getWarnings(txn, state)) issues.push({ code: warning.slice(0, 3), title: ({ W01: "Possible duplicate", W02: "Repeated voucher", W05: "Missing voucher", W06: "Part-payment remark", W07: "Unlinked payment" } as Record<string, string>)[warning.slice(0, 3)] || "Review record", detail: warning.slice(5), txnId: txn.id });
  }
  for (const obligation of state.obligations.filter(row => row.status === "ACTIVE")) {
    const balance = obligationBalance(obligation, state);
    if (balance.overpaid > 0) issues.push({ code: "OVERPAID", title: "Overpaid bill or agreement", detail: `${obligation.reference} has payments above its agreed amount.`, obligationId: obligation.id });
    if (obligation.kind === "BILL" && state.obligations.some(row => row.status === "ACTIVE" && row.kind === "AGREEMENT" && row.siteId === obligation.siteId && row.partyId === obligation.partyId && row.costHeadId === obligation.costHeadId)) issues.push({ code: "W08", title: "Bill and agreement may overlap", detail: `${obligation.reference}: an active agreement exists for this vendor, site and cost head. Check for double counting.`, obligationId: obligation.id });
  }
  return issues;
}
