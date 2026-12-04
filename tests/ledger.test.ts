import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Account, AppState, Obligation, Txn } from "../src/db/schema";
import { accountBalance, obligationBalance, sitePaid, siteReceived } from "../src/lib/reports";
import { getQuality, getWarnings, validateDate, validateObligation, validateTransaction } from "../src/services/ledger";

const stamp = { createdAt: "2025-01-01T00:00:00Z", updatedAt: "2025-01-01T00:00:00Z" };
const account = (overrides: Partial<Account> = {}): Account => ({ id: 1, name: "Current", type: "BANK_CURRENT", reraRole: "NONE", siteId: null, openingBalancePaise: 50_000_000, openingDate: "2025-01-01", tallyLedger: "", active: true, ...stamp, ...overrides });
const obligation = (overrides: Partial<Obligation> = {}): Obligation => ({ id: 1, kind: "AGREEMENT", siteId: 1, partyId: 1, costHeadId: 1, amountPaise: 35_000_000, oblDate: "2025-01-01", reference: "AGR-1", description: "Masonry agreement", status: "ACTIVE", voidReason: null, importId: null, importSheet: null, importRow: null, createdBy: 1, ...stamp, ...overrides });
const txn = (overrides: Partial<Txn> = {}): Txn => ({ id: 1, kind: "PAYMENT", txnDate: "2025-02-01", siteId: 1, accountId: 1, toAccountId: null, partyId: 1, payeeRaw: "Sri Lakshmi Masonry", costHeadId: 1, costNature: "SITE_COST", receiptType: null, grossPaise: 10_000_000, tdsPaise: 100_000, netPaise: 9_900_000, tdsSection: "", paymentMode: "ONLINE", instrumentRef: "", voucherNo: "102", description: "Masonry work", remarks: "", obligationId: 1, flatRef: "", isReraWithdrawal: false, booksStatus: "CLASSIFIED", batchId: null, reversalBatchId: null, status: "ACTIVE", voidReason: null, voidedAt: null, voidedBy: null, source: "MANUAL", importId: null, importSheet: null, importRow: null, createdBy: 1, updatedBy: 1, ...stamp, ...overrides });
function state(): AppState {
  return {
    sites: [
      { id: 1, code: "BNR", name: "Demo development", type: "DEVELOPMENT", status: "ACTIVE", reraFlag: true, aliases: [], ...stamp },
      { id: 2, code: "A/S", name: "Demo contracting", type: "CONTRACTING", status: "ACTIVE", reraFlag: false, aliases: [], ...stamp },
      { id: 3, code: "COMPANY", name: "Company", type: "COMPANY", status: "ACTIVE", reraFlag: false, aliases: [], ...stamp }
    ],
    parties: [
      { id: 1, name: "Sri Lakshmi Masonry", nameNorm: "srilakshmimasonry", kind: "CONTRACTOR", aliases: [], tallyLedger: "", notes: "", active: true, ...stamp },
      { id: 2, name: "Demo buyer", nameNorm: "demobuyer", kind: "BUYER", aliases: [], tallyLedger: "", notes: "", active: true, ...stamp }
    ],
    accounts: [account(), account({ id: 2, name: "Cash", type: "CASH", openingBalancePaise: 0 }), account({ id: 3, name: "Designated", reraRole: "DESIGNATED", siteId: 1, openingBalancePaise: 0 })],
    costHeads: [
      { id: 1, code: "CIVIL", name: "Civil", groupName: "LABOUR", reraEligible: true, tallyLedger: "", sortOrder: 0, active: true, ...stamp },
      { id: 2, code: "STEEL", name: "Steel", groupName: "MATERIAL", reraEligible: true, tallyLedger: "", sortOrder: 1, active: true, ...stamp }
    ], txns: [], obligations: [obligation()], imports: [], batches: [], audit: [], users: []
  };
}
const input = { kind: "PAYMENT", txnDate: "2025-02-01", siteId: 1, partyId: 1, accountId: 1, costHeadId: 1, costNature: "SITE_COST", gross: "75000", tds: "750", description: "Masonry work", paymentMode: "ONLINE" };

describe("transaction validation and classification", () => {
  it("T02 computes net and rejects excess TDS", () => {
    expect(validateTransaction(input, state()).netPaise).toBe(7_425_000);
    expect(validateTransaction({ ...input, gross: "24750", tds: "250" }, state()).netPaise).toBe(2_450_000);
    expect(() => validateTransaction({ ...input, gross: "5000", tds: "6000" }, state())).toThrow("E06");
  });
  it("T04 saves a missing site as unclassified", () => {
    expect(validateTransaction({ ...input, siteId: null }, state()).booksStatus).toBe("NOT_CLASSIFIED");
  });
  it("T12 requires cost head before a site payment becomes classified", () => {
    expect(validateTransaction({ ...input, costHeadId: null }, state()).booksStatus).toBe("NOT_CLASSIFIED");
    expect(validateTransaction(input, state()).booksStatus).toBe("CLASSIFIED");
  });
  it("allows an edit to clear TDS but never silently restores a blank gross amount", () => {
    expect(validateTransaction({ ...input, tdsPaise: 75000, tds: "" }, state()).tdsPaise).toBe(0);
    expect(() => validateTransaction({ ...input, grossPaise: 7500000, gross: "" }, state())).toThrow("E05");
  });
  it("T31 receipt TDS affects cash but preserves gross receipt value", () => {
    const result = validateTransaction({ ...input, kind: "RECEIPT", receiptType: "BUYER_INSTALMENT", gross: "6000000", tds: "60000", costNature: null, flatRef: "A-101" }, state());
    expect(result.netPaise).toBe(594_000_000);
    expect(result.grossPaise).toBe(600_000_000);
    expect(result.costHeadId).toBeNull();
    expect(result.flatRef).toBe("A-101");
  });
  it("T32 enforces linked vendor, site and cost head", () => {
    expect(() => validateTransaction({ ...input, siteId: 2, obligationId: 1 }, state())).toThrow("E12");
    expect(() => validateTransaction({ ...input, partyId: 2, obligationId: 1 }, state())).toThrow("E12");
    expect(() => validateTransaction({ ...input, costHeadId: 2, obligationId: 1 }, state())).toThrow("E13");
    expect(validateTransaction({ ...input, costHeadId: null, obligationId: 1 }, state()).costHeadId).toBe(1);
  });
  it("prevents financing payments from reducing a construction obligation", () => {
    expect(() => validateTransaction({ ...input, costNature: "FINANCING", obligationId: 1 }, state())).toThrow("E12");
  });
  it("keeps a vendor refund unclassified until its cost head is known", () => {
    const refund = { ...input, kind: "RECEIPT", receiptType: "VENDOR_REFUND", costNature: null, costHeadId: null };
    expect(validateTransaction(refund, state()).booksStatus).toBe("NOT_CLASSIFIED");
    expect(validateTransaction({ ...refund, obligationId: 1 }, state()).booksStatus).toBe("CLASSIFIED");
  });
  it("validates transfers and strips site-specific fields", () => {
    const transfer = { ...input, kind: "TRANSFER", tds: "0", toAccountId: 2 };
    const result = validateTransaction(transfer, state());
    expect(result.siteId).toBeNull();
    expect(result.partyId).toBeNull();
    expect(result.costNature).toBeNull();
    expect(result.obligationId).toBeNull();
    expect(result.booksStatus).toBe("CLASSIFIED");
    expect(() => validateTransaction({ ...transfer, toAccountId: 1 }, state())).toThrow("E11");
    expect(() => validateTransaction({ ...transfer, tds: "1" }, state())).toThrow("E06");
    expect(() => validateTransaction({ ...transfer, isReraWithdrawal: true }, state())).toThrow("E11");
    expect(validateTransaction({ ...transfer, accountId: 3, isReraWithdrawal: true }, state()).isReraWithdrawal).toBe(true);
  });
  it("rejects nonexistent references and invalid calendar dates", () => {
    expect(() => validateTransaction({ ...input, accountId: 99 }, state())).toThrow("E04");
    expect(() => validateTransaction({ ...input, obligationId: 99 }, state())).toThrow("E09");
    expect(() => validateDate("2025-02-29")).toThrow("E02");
    expect(() => validateDate("2014-01-01")).toThrow("E02");
    expect(() => validateDate("2099-01-01")).toThrow("E02");
  });
  it("rejects invalid obligation references and unsupported enum values", () => {
    expect(() => validateObligation({ kind: "BILL", siteId: 1, partyId: 1, costHeadId: 1, amount: "1", reference: "AGR-1", oblDate: "2025-01-01" }, state())).toThrow("already exists");
    expect(() => validateTransaction({ ...input, paymentMode: "CRYPTO" }, state())).toThrow("E08");
    expect(() => validateTransaction({ ...input, costNature: "EXPENSE" }, state())).toThrow("E08");
  });
});

describe("financial reports", () => {
  it("T05 calculates the part-paid agreement using gross payments", () => {
    const data = state(); data.txns = [txn(), txn({ id: 2, grossPaise: 15_000_000, tdsPaise: 150_000, netPaise: 14_850_000 })];
    expect(obligationBalance(data.obligations[0], data, "2025-12-31")).toMatchObject({ paid: 25_000_000, owed: 10_000_000, stillOwed: 10_000_000, overpaid: 0, status: "PART_PAID" });
    expect(data.txns.reduce((sum, row) => sum + row.netPaise, 0)).toBe(24_750_000);
  });
  it("T06 keeps overpayments inside Paid without double counting exposure", () => {
    const data = state(); data.txns = [txn({ grossPaise: 35_000_000, tdsPaise: 0, netPaise: 35_000_000 }), txn({ id: 2, grossPaise: 500_000, tdsPaise: 0, netPaise: 500_000 })];
    const balance = obligationBalance(data.obligations[0], data, "2025-12-31");
    expect(balance).toMatchObject({ owed: -500_000, stillOwed: 0, overpaid: 500_000, status: "OVERPAID" });
    expect(sitePaid(data.txns) + balance.stillOwed).toBe(35_500_000);
  });
  it("T07 voided payments do not reduce owed", () => {
    const data = state(); data.txns = [txn(), txn({ id: 2, grossPaise: 15_000_000, status: "VOID" })];
    expect(obligationBalance(data.obligations[0], data, "2025-12-31")).toMatchObject({ owed: 25_000_000, status: "PART_PAID" });
  });
  it("T08 unlinked payments increase Paid without reducing a bill balance", () => {
    const data = state(); data.txns = [txn(), txn({ id: 2, obligationId: null, grossPaise: 2_000_000, tdsPaise: 0, netPaise: 2_000_000 })];
    expect(sitePaid(data.txns)).toBe(12_000_000);
    expect(obligationBalance(data.obligations[0], data, "2025-12-31").owed).toBe(25_000_000);
  });
  it("T11 derives account balance from net movements and ignores voided rows", () => {
    const data = state(); data.txns = [
      txn({ id: 1, kind: "RECEIPT", grossPaise: 80_000_000, netPaise: 80_000_000 }),
      txn({ id: 2, grossPaise: 30_000_000, netPaise: 30_000_000 }),
      txn({ id: 3, grossPaise: 20_000_000, netPaise: 20_000_000, status: "VOID" }),
      txn({ id: 4, kind: "TRANSFER", toAccountId: 2, grossPaise: 10_000_000, netPaise: 10_000_000 }),
      txn({ id: 5, kind: "TRANSFER", accountId: 2, toAccountId: 1, grossPaise: 5_000_000, netPaise: 5_000_000 })
    ];
    expect(accountBalance(data.accounts[0], data, "2025-12-31")).toBe(95_000_000);
    expect(accountBalance(data.accounts[0], data, "2024-12-31")).toBe(0);
  });
  it("T33 a vendor refund clears overpayment and reduces cost without income", () => {
    const data = state(); data.txns = [txn({ grossPaise: 35_500_000, netPaise: 35_500_000 }), txn({ id: 2, kind: "RECEIPT", costNature: null, receiptType: "VENDOR_REFUND", grossPaise: 500_000, netPaise: 500_000 })];
    expect(obligationBalance(data.obligations[0], data, "2025-12-31")).toMatchObject({ owed: 0, status: "SETTLED" });
    expect(sitePaid(data.txns)).toBe(35_000_000);
    expect(siteReceived(data.txns)).toBe(0);
  });
  it("uses earlier bills and excludes later payments for period-end owed", () => {
    const data = state(); data.txns = [txn({ txnDate: "2025-02-01" }), txn({ id: 2, txnDate: "2025-03-01", grossPaise: 25_000_000 })];
    expect(obligationBalance(data.obligations[0], data, "2025-02-28").stillOwed).toBe(25_000_000);
    expect(obligationBalance(data.obligations[0], data, "2025-03-31").stillOwed).toBe(0);
  });
  it("T03 excludes statutory and company payments and transfers from site cost", () => {
    expect(sitePaid([txn({ costNature: "STATUTORY" }), txn({ id: 2, costNature: "COMPANY_OVERHEAD" }), txn({ id: 3, kind: "TRANSFER" }), txn({ id: 4, grossPaise: 20_000_000 })])).toBe(20_000_000);
  });
  it("excludes unclassified figures from site reports while retaining actual cash movement", () => {
    const data = state(); data.txns = [txn({ booksStatus: "NOT_CLASSIFIED" }), txn({ id: 2, kind: "RECEIPT", receiptType: "OTHER", booksStatus: "NOT_CLASSIFIED" })];
    expect(sitePaid(data.txns)).toBe(0);
    expect(siteReceived(data.txns)).toBe(0);
    expect(accountBalance(data.accounts[0], { txns: [data.txns[0]] }, "2025-12-31")).toBe(40_100_000);
  });
});

describe.skipIf(!process.env.LEDGER_TEST_DATABASE_URL)("PostgreSQL ledger integration", () => {
  let db: ReturnType<typeof import("../src/db").getDb>;
  let actor: import("../src/db/schema").Actor;
  let refs: { siteId: number; partyId: number; accountId: number; costHeadId: number };

  beforeAll(async () => {
    const databaseUrl = process.env.LEDGER_TEST_DATABASE_URL!;
    if (!new URL(databaseUrl).pathname.endsWith("_test")) throw new Error("Integration tests require a dedicated database whose name ends in _test.");
    process.env.DATABASE_URL = databaseUrl;
    const { getDb } = await import("../src/db");
    const { migrate } = await import("drizzle-orm/postgres-js/migrator");
    const { sql } = await import("drizzle-orm");
    const schema = await import("../src/db/schema");
    db = getDb();
    await migrate(db, { migrationsFolder: "drizzle" });
    await db.execute(sql`truncate table audit_log, txn, obligation, import_run, ca_batch, account, cost_head, party, site, app_setting, app_user restart identity cascade`);
    const [user] = await db.insert(schema.users).values({ username: "ledger-test", displayName: "Ledger test", role: "accountant" }).returning();
    actor = user;
    const [site] = await db.insert(schema.sites).values({ code: "TEST", name: "Ledger test site" }).returning();
    const [party] = await db.insert(schema.parties).values({ name: "Ledger test vendor", nameNorm: "ledgertestvendor" }).returning();
    const [account] = await db.insert(schema.accounts).values({ name: "Ledger test account", openingDate: "2025-01-01" }).returning();
    const [head] = await db.insert(schema.costHeads).values({ code: "TESTCIVIL", name: "Test civil" }).returning();
    refs = { siteId: site.id, partyId: party.id, accountId: account.id, costHeadId: head.id };
  });

  afterAll(async () => {
    const { getSql } = await import("../src/db");
    if (db) await getSql().end();
  });

  it("T18 persists edits with per-field audit and requires a void reason", async () => {
    const { saveTransaction, voidTransaction, loadState } = await import("../src/services/ledger");
    const saved = await saveTransaction({ ...input, ...refs, gross: "100000", tds: "0" }, actor);
    const updated = await saveTransaction({ gross: "110000" }, actor, saved.id);
    expect(updated.grossPaise).toBe(11_000_000);
    expect(updated.netPaise).toBe(11_000_000);
    const data = await loadState();
    expect(data.audit.filter(row => row.entity === "txn" && row.entityId === saved.id && row.action === "UPDATE").map(row => row.field)).toEqual(expect.arrayContaining(["grossPaise", "netPaise"]));
    await expect(voidTransaction(saved.id, "", actor)).rejects.toThrow("Reason");
    await voidTransaction(saved.id, "Deliberate test correction", actor);
    await expect(saveTransaction({ gross: "120000" }, actor, saved.id)).rejects.toThrow("Voided");
    expect((await loadState()).txns.find(row => row.id === saved.id)?.status).toBe("VOID");
  });

  it("T35 refuses to void or change identity of a bill with active payments", async () => {
    const { saveObligation, saveTransaction, voidObligation, voidTransaction } = await import("../src/services/ledger");
    const bill = await saveObligation({ ...refs, kind: "BILL", oblDate: "2025-01-01", amount: "350000", reference: "TEST-BILL-1" }, actor);
    const payment = await saveTransaction({ ...input, ...refs, obligationId: bill.id }, actor);
    await expect(voidObligation(bill.id, "Test", actor)).rejects.toThrow("1 active linked");
    await expect(saveObligation({ costHeadId: 99999 }, actor, bill.id)).rejects.toThrow();
    await voidTransaction(payment.id, "Test rollback", actor);
    await voidObligation(bill.id, "Test bill void", actor);
  });

  it("T25 denies the MD and inactive users at the authoritative write boundary", async () => {
    const { saveTransaction } = await import("../src/services/ledger");
    const schema = await import("../src/db/schema");
    await expect(saveTransaction({ ...input, ...refs }, { ...actor, role: "md" })).rejects.toThrow("403");
    const [inactive] = await db.insert(schema.users).values({ username: "inactive-test", displayName: "Inactive test", role: "accountant", active: false }).returning();
    await expect(saveTransaction({ ...input, ...refs }, inactive)).rejects.toThrow("403");
  });

  it("T28 merges transactions and aliases atomically, then prevents alias reuse", async () => {
    const { saveMaster, saveTransaction, mergeParties, loadState } = await import("../src/services/ledger");
    const source = await saveMaster("party", { name: "Test Constrctions", kind: "CONTRACTOR" }, actor) as import("../src/db/schema").Party;
    const target = await saveMaster("party", { name: "Test Constructions", kind: "CONTRACTOR" }, actor) as import("../src/db/schema").Party;
    const payment = await saveTransaction({ ...input, ...refs, partyId: source.id }, actor);
    await mergeParties(source.id, target.id, actor);
    const data = await loadState();
    expect(data.txns.find(row => row.id === payment.id)?.partyId).toBe(target.id);
    expect(data.parties.find(row => row.id === source.id)?.active).toBe(false);
    expect(data.parties.find(row => row.id === target.id)?.aliases).toContain(source.name);
    await expect(saveMaster("party", { name: "Another test party", aliases: [source.name] }, actor)).rejects.toThrow("already belongs");
  });

  it("preflights a conflicting merge without moving any rows", async () => {
    const { saveMaster, saveObligation, mergeParties, loadState } = await import("../src/services/ledger");
    const source = await saveMaster("party", { name: "Conflicting source" }, actor) as import("../src/db/schema").Party;
    const target = await saveMaster("party", { name: "Conflicting target" }, actor) as import("../src/db/schema").Party;
    const sourceBill = await saveObligation({ ...refs, partyId: source.id, reference: "SAME", oblDate: "2025-01-01", amount: "100" }, actor);
    await saveObligation({ ...refs, partyId: target.id, reference: "SAME", oblDate: "2025-01-01", amount: "100" }, actor);
    await expect(mergeParties(source.id, target.id, actor)).rejects.toThrow("same site and reference");
    const data = await loadState();
    expect(data.parties.find(row => row.id === source.id)?.active).toBe(true);
    expect(data.obligations.find(row => row.id === sourceBill.id)?.partyId).toBe(source.id);
  });

  it("keeps all export-locked rows immutable and rejects a partial bulk link", async () => {
    const { saveMaster, saveTransaction, saveObligation, mergeParties, linkPayments, voidTransaction, loadState } = await import("../src/services/ledger");
    const schema = await import("../src/db/schema");
    const { eq } = await import("drizzle-orm");
    const source = await saveMaster("party", { name: "Exported source" }, actor) as import("../src/db/schema").Party;
    const target = await saveMaster("party", { name: "Exported target" }, actor) as import("../src/db/schema").Party;
    const first = await saveTransaction({ ...input, ...refs, partyId: source.id }, actor);
    const second = await saveTransaction({ ...input, ...refs, partyId: source.id }, actor);
    const bill = await saveObligation({ ...refs, partyId: source.id, reference: "LOCKED-BILL", oblDate: "2025-01-01", amount: "200000" }, actor);
    const [batch] = await db.insert(schema.caBatches).values({ batchNo: "TEST-LOCK", periodFrom: "2025-01-01", periodTo: "2025-12-31", fileSha256: "test", rowCount: 1, createdBy: actor.id }).returning();
    await db.update(schema.txns).set({ batchId: batch.id, booksStatus: "IN_EXPORT_BATCH" }).where(eq(schema.txns.id, second.id));
    await expect(saveTransaction({ gross: "1" }, actor, second.id)).rejects.toThrow("locked");
    await expect(voidTransaction(second.id, "Test", actor)).rejects.toThrow("locked");
    await expect(mergeParties(source.id, target.id, actor)).rejects.toThrow("CA batches");
    await expect(linkPayments(bill.id, [first.id, second.id], actor)).rejects.toThrow("locked");
    expect((await loadState()).txns.find(row => row.id === first.id)?.obligationId).toBeNull();
  });

  it("never exposes password hashes or workbook bytes in application state", async () => {
    const { loadState } = await import("../src/services/ledger");
    const data = await loadState();
    expect(data.users.every(user => !("passwordHash" in user))).toBe(true);
    expect(data.batches.every(batch => !("fileBase64" in batch))).toBe(true);
  });
});

describe("data-quality warnings", () => {
  it("T13 warns about matching active rows and clears after amount correction", () => {
    const data = state(); data.txns = [txn(), txn({ id: 2 })];
    expect(getWarnings(data.txns[1], data).some(message => message.startsWith("W01"))).toBe(true);
    data.txns[1].grossPaise++;
    expect(getWarnings(data.txns[1], data).some(message => message.startsWith("W01"))).toBe(false);
  });
  it("T14 repeated vouchers respect the financial year boundary", () => {
    const data = state(); data.txns = [txn({ txnDate: "2025-03-15" }), txn({ id: 2, txnDate: "2025-04-10" })];
    expect(getWarnings(data.txns[1], data).some(message => message.startsWith("W02"))).toBe(false);
    data.txns.push(txn({ id: 3, txnDate: "2025-04-20" }));
    expect(getWarnings(data.txns[2], data).some(message => message.startsWith("W02"))).toBe(true);
  });
  it("T34 surfaces bill and agreement overlap", () => {
    const data = state(); data.obligations.push(obligation({ id: 2, kind: "BILL", reference: "BILL-1" }));
    expect(getQuality(data).find(issue => issue.code === "W08")?.obligationId).toBe(2);
  });
  it("surfaces missing classification and unlinked payments", () => {
    const data = state(); data.txns = [txn({ obligationId: null, booksStatus: "NOT_CLASSIFIED" })];
    expect(getQuality(data).some(issue => issue.code === "UNCLASSIFIED")).toBe(true);
    expect(getQuality(data).some(issue => issue.code === "W07")).toBe(true);
  });
});
