import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { resolve } from "node:path";
import { createHash } from "node:crypto";
import ExcelJS from "exceljs";
import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { eq } from "drizzle-orm";
import { getDb, getSql } from "@/db";
import { accounts, costHeads, importRuns, obligations, parties, sites, txns, users, type Actor, type ImportRun } from "@/db/schema";
import { loadState, saveObligation, saveTransaction, voidTransaction } from "@/services/ledger";
import { approveImport, confirmBatch, createBatch, decideImportParty, discardImport, downloadBatch, importErrors, ledgerWorkbook, makeTemplate, previewImport, undoImport, voidBatch } from "@/services/workbooks";

const databaseName = `raam_workbooks_test_${Date.now()}_${Math.floor(Math.random() * 10000)}`;
let admin: ReturnType<typeof postgres>;
let actor: Actor;
let siteId: number, partyId: number, accountId: number, headId: number;
const date = "2026-01-15";
const excelDate = () => new Date(`${date}T00:00:00Z`);
let templateBuffer: Buffer;
let validationRun: ImportRun;

async function workbook() {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(templateBuffer as unknown as Parameters<ExcelJS.Workbook["xlsx"]["load"]>[0]);
  return wb;
}
async function bytes(wb: ExcelJS.Workbook) { return Buffer.from(await wb.xlsx.writeBuffer()); }
function paymentRow(description = "Synthetic workbook test payment") { return [excelDate(), "WB-TEST", "Workbook bank", "Workbook Vendor", "SITE_COST", "WBHEAD", 1000, 10, "", "ONLINE", "UTR-test", "V-001", description, "", ""]; }

beforeAll(async () => {
  const base = process.env.DATABASE_URL;
  if (!base) throw new Error("Workbook integration tests require DATABASE_URL. See README.");
  admin = postgres(base, { max: 1, prepare: false });
  await admin.unsafe(`create database "${databaseName}"`);
  const url = new URL(base); url.pathname = `/${databaseName}`; process.env.DATABASE_URL = url.toString();
  const migrationClient = postgres(url.toString(), { max: 1, prepare: false });
  await migrate(drizzle(migrationClient), { migrationsFolder: resolve(process.cwd(), "drizzle") });
  await migrationClient.end();
  const db = getDb();
  [actor] = await db.insert(users).values({ username: "workbook-test", displayName: "Workbook test accountant", role: "accountant" }).returning();
  [{ id: siteId }] = await db.insert(sites).values({ code: "WB-TEST", name: "Workbook test site" }).returning();
  [{ id: partyId }] = await db.insert(parties).values({ name: "Workbook Vendor", nameNorm: "workbookvendor" }).returning();
  [{ id: headId }] = await db.insert(costHeads).values({ code: "WBHEAD", name: "Workbook materials" }).returning();
  [{ id: accountId }] = await db.insert(accounts).values({ name: "Workbook bank", openingDate: "2025-01-01" }).returning();
  templateBuffer = await makeTemplate();
}, 30_000);

afterAll(async () => {
  if (!admin) return;
  await getSql().end();
  await admin.unsafe(`drop database if exists "${databaseName}" with (force)`);
  await admin.end();
});

describe("Excel template and import", () => {
  it("generates six worksheets, version marker and dropdown validations", async () => {
    const wb = await workbook();
    expect(wb.worksheets.map(s => s.name)).toEqual(["Instructions", "Payments", "Receipts", "Transfers", "Bills and agreements", "Lists"]);
    expect(wb.getWorksheet("Instructions")!.getCell("B2").text).toBe("RLT-1");
    expect(wb.getWorksheet("Payments")!.getCell("B2").dataValidation.type).toBe("list");
    expect(wb.getWorksheet("Payments")!.getColumn(1).numFmt).toBe("dd-mmm-yyyy");
  });

  it("T19: previews exactly five erroneous rows out of twenty, without saving transactions", async () => {
    const wb = await workbook(); const sheet = wb.getWorksheet("Payments")!;
    for (let i = 0; i < 20; i++) { const row = paymentRow(`Synthetic import ${i}`); row[6] = 1000 + i; row[11] = `WB-V-${i}`; sheet.getRow(i + 2).values = row; }
    sheet.getCell("B2").value = "UNKNOWN";
    sheet.getCell("G3").value = 0;
    sheet.getCell("H4").value = 9000;
    sheet.getCell("F5").value = "";
    sheet.getCell("A6").value = "31/02/2026";
    validationRun = await previewImport(await bytes(wb), "validation.xlsx", actor);
    expect(validationRun.rowsTotal).toBe(20); expect(validationRun.rowsError).toBe(5); expect(validationRun.rowsOk).toBe(15);
    expect(validationRun.preview.filter(r => r.errors.length).map(r => r.errors[0].slice(0, 3))).toEqual(["E03", "E05", "E06", "E07", "E02"]);
    expect(await getDb().select().from(txns)).toHaveLength(0);
    const errors = new ExcelJS.Workbook(); await errors.xlsx.load(await importErrors(validationRun.id) as unknown as Parameters<ExcelJS.Workbook["xlsx"]["load"]>[0]);
    expect(errors.getWorksheet("Payments")!.getCell("P1").value).toBe("Error");
    let nonEmpty = 0; errors.getWorksheet("Payments")!.eachRow((r, n) => { if (n > 1 && r.hasValues) nonEmpty++; });
    expect(nonEmpty).toBe(5);
  });

  it("approves valid rows once even when approval is repeated", async () => {
    const approved = await approveImport(validationRun.id, actor); expect(approved.status).toBe("APPROVED");
    await Promise.all([approveImport(validationRun.id, actor), approveImport(validationRun.id, actor)]);
    expect(await getDb().select().from(txns).where(eq(txns.importId, validationRun.id))).toHaveLength(15);
  });

  it("T20: undo voids every imported row and records the reason", async () => {
    await undoImport(validationRun.id, "Synthetic test undo", actor);
    const rows = await getDb().select().from(txns).where(eq(txns.importId, validationRun.id));
    expect(rows).toHaveLength(15); expect(rows.every(t => t.status === "VOID" && t.voidReason === "Synthetic test undo")).toBe(true);
    expect((await getDb().select().from(importRuns).where(eq(importRuns.id, validationRun.id)))[0].status).toBe("UNDONE");
  });

  it("requires an explicit unmatched-party choice and creates the party only on approval", async () => {
    const wb = await workbook(); const row = paymentRow("New vendor payment"); row[3] = "New Workbook Supplier";
    wb.getWorksheet("Payments")!.getRow(2).values = row;
    const run = await previewImport(await bytes(wb), "new-party.xlsx", actor);
    expect(run.preview[0].warnings.some(w => w.startsWith("W03:"))).toBe(true);
    await expect(approveImport(run.id, actor)).rejects.toThrow("party decision");
    await decideImportParty(run.id, 0, { action: "create" }, actor);
    expect(await getDb().select().from(parties).where(eq(parties.nameNorm, "newworkbooksupplier"))).toHaveLength(0);
    await approveImport(run.id, actor);
    expect(await getDb().select().from(parties).where(eq(parties.nameNorm, "newworkbooksupplier"))).toHaveLength(1);
    await undoImport(run.id, "Clean synthetic data", actor);
  });

  it("imports a bill before its payment and refuses undo when a later external payment depends on it", async () => {
    const wb = await workbook();
    wb.getWorksheet("Bills and agreements")!.getRow(2).values = [excelDate(), "BILL", "WB-TEST", "Workbook Vendor", "WBHEAD", 5000, "WB-BILL-001", "Synthetic bill"];
    const row = paymentRow("Payment linked to new bill"); row[13] = "WB-BILL-001"; row[5] = "";
    wb.getWorksheet("Payments")!.getRow(2).values = row;
    const run = await previewImport(await bytes(wb), "bill-payment.xlsx", actor);
    expect(run.rowsError).toBe(0); await approveImport(run.id, actor);
    const [bill] = await getDb().select().from(obligations).where(eq(obligations.importId, run.id));
    const [payment] = await getDb().select().from(txns).where(eq(txns.importId, run.id));
    expect(payment.obligationId).toBe(bill.id); expect(payment.costHeadId).toBe(headId);
    const external = await saveTransaction({ kind: "PAYMENT", txnDate: date, siteId, partyId, accountId, costHeadId: headId, costNature: "SITE_COST", gross: "10", description: "External test payment", obligationId: bill.id }, actor);
    await expect(undoImport(run.id, "Blocked undo", actor)).rejects.toThrow("outside this import");
    expect((await getDb().select().from(txns).where(eq(txns.id, payment.id)))[0].status).toBe("ACTIVE");
    await voidTransaction(external.id, "Remove external test dependency", actor);
    await undoImport(run.id, "Undo bill and payment", actor);
    expect((await getDb().select().from(obligations).where(eq(obligations.id, bill.id)))[0].status).toBe("VOID");
  });

  it("marks payments referencing an invalid new bill as errors", async () => {
    const wb = await workbook();
    wb.getWorksheet("Bills and agreements")!.getRow(2).values = [excelDate(), "BILL", "WB-TEST", "Workbook Vendor", "WBHEAD", 0, "WB-INVALID", "Invalid bill"];
    const row = paymentRow(); row[13] = "WB-INVALID"; wb.getWorksheet("Payments")!.getRow(2).values = row;
    const run = await previewImport(await bytes(wb), "invalid-bill.xlsx", actor);
    expect(run.rowsError).toBe(2); expect(run.preview[1].errors.some(e => e.startsWith("E09:"))).toBe(true);
    await discardImport(run.id, actor);
  });

  it("refuses stale obligation references atomically", async () => {
    const bill = await saveObligation({ kind: "BILL", siteId, partyId, costHeadId: headId, amount: "3000", oblDate: date, reference: "WB-STALE" }, actor);
    const wb = await workbook(); const row = paymentRow(); row[13] = bill.reference; wb.getWorksheet("Payments")!.getRow(2).values = row;
    const run = await previewImport(await bytes(wb), "stale.xlsx", actor);
    await getDb().update(obligations).set({ status: "VOID", voidReason: "Synthetic stale reference" }).where(eq(obligations.id, bill.id));
    await expect(approveImport(run.id, actor)).rejects.toThrow("referenced bill is no longer available");
    expect(await getDb().select().from(txns).where(eq(txns.importId, run.id))).toHaveLength(0);
  });

  it("rejects unsupported files and wrong template versions", async () => {
    await expect(previewImport(Buffer.from("text"), "macro.xlsm", actor)).rejects.toThrow("Only .xlsx");
    const wb = await workbook(); wb.getWorksheet("Instructions")!.getCell("B2").value = "OLD";
    await expect(previewImport(await bytes(wb), "old.xlsx", actor)).rejects.toThrow("E10:");
  });

  it("refuses import undo while an imported transaction is locked by an open batch", async () => {
    const wb = await workbook(); const row = paymentRow("Imported export-lock test"); row[0] = new Date("2026-02-01T00:00:00Z"); wb.getWorksheet("Payments")!.getRow(2).values = row;
    const run = await previewImport(await bytes(wb), "locked-import.xlsx", actor);
    await approveImport(run.id, actor);
    const batch = await createBatch({ periodFrom: "2026-02-01", periodTo: "2026-02-01" }, actor);
    await expect(undoImport(run.id, "Should be blocked", actor)).rejects.toThrow("open CA batch");
    expect((await getDb().select().from(importRuns).where(eq(importRuns.id, run.id)))[0].status).toBe("APPROVED");
    await voidBatch(batch.id, "Unlock synthetic test", actor);
    await undoImport(run.id, "Unlocked import undo", actor);
  });

  it("escapes exported text formulas while keeping amounts numeric", async () => {
    const txn = await saveTransaction({ kind: "PAYMENT", txnDate: "2026-02-03", siteId, partyId, accountId, costHeadId: headId, costNature: "SITE_COST", gross: "1234.50", description: "=2+2" }, actor);
    const buffer = await ledgerWorkbook([txn], await loadState());
    const wb = new ExcelJS.Workbook(); await wb.xlsx.load(buffer as unknown as Parameters<ExcelJS.Workbook["xlsx"]["load"]>[0]);
    expect(wb.getWorksheet("Ledger")!.getCell("S2").value).toBe("'=2+2");
    expect(wb.getWorksheet("Ledger")!.getCell("O2").value).toBe(1234.5);
    await voidTransaction(txn.id, "Synthetic export formatting test", actor);
  });
});

describe("CA export batches", () => {
  let originalId: number, firstBatchId: number, secondBatchId: number;
  let originalBytes: Buffer;

  it("T17: freezes four workbook sheets and locks transactions", async () => {
    const original = await saveTransaction({ kind: "PAYMENT", txnDate: date, siteId, partyId, accountId, costHeadId: headId, costNature: "SITE_COST", gross: "40000", tds: "400", description: "Synthetic CA export payment" }, actor);
    originalId = original.id;
    const batch = await createBatch({ periodFrom: date, periodTo: date, siteId }, actor); firstBatchId = batch.id;
    originalBytes = await downloadBatch(batch.id);
    expect(createHash("sha256").update(originalBytes).digest("hex")).toBe(batch.fileSha256);
    expect(await downloadBatch(batch.id)).toEqual(originalBytes);
    const wb = new ExcelJS.Workbook(); await wb.xlsx.load(originalBytes as unknown as Parameters<ExcelJS.Workbook["xlsx"]["load"]>[0]);
    expect(wb.worksheets.map(s => s.name)).toEqual(["Summary", "Transactions", "Corrections", "Ledger map"]);
    expect(wb.getWorksheet("Transactions")!.getCell("O2").value).toBe(40000);
    expect(wb.getWorksheet("Transactions")!.getCell("P2").value).toBe(400);
    expect(wb.getWorksheet("Transactions")!.getCell("R2").value).toBe(39600);
    expect(wb.getWorksheet("Corrections")!.getCell("A2").value).toBe("No corrections in this batch");
    await expect(voidTransaction(originalId, "Blocked while open", actor)).rejects.toThrow();
  });

  it("T30: exports a confirmed-row void as a correction regardless of current period filters", async () => {
    await confirmBatch(firstBatchId, actor);
    await expect(voidBatch(firstBatchId, "Cannot void confirmed", actor)).rejects.toThrow("Confirmed batches are permanent");
    await voidTransaction(originalId, "Wrong amount; replacement entered", actor);
    await saveTransaction({ kind: "PAYMENT", txnDate: "2026-01-16", siteId, partyId, accountId, costHeadId: headId, costNature: "SITE_COST", gross: "4000", description: "Corrected export payment" }, actor);
    const batch = await createBatch({ periodFrom: "2026-01-16", periodTo: "2026-01-16", siteId }, actor); secondBatchId = batch.id;
    expect(batch.rowCount).toBe(1); expect(batch.correctionCount).toBe(1);
    const wb = new ExcelJS.Workbook(); await wb.xlsx.load(await downloadBatch(batch.id) as unknown as Parameters<ExcelJS.Workbook["xlsx"]["load"]>[0]);
    expect(wb.getWorksheet("Transactions")!.getCell("O2").value).toBe(4000);
    expect(wb.getWorksheet("Corrections")!.getCell("F2").value).toBe(40000);
    expect((await getDb().select().from(txns).where(eq(txns.id, originalId)))[0].reversalBatchId).toBe(batch.id);
    expect(await downloadBatch(firstBatchId)).toEqual(originalBytes);
  });

  it("voiding an open replacement batch restores pending corrections and preserves file bytes", async () => {
    const frozen = await downloadBatch(secondBatchId);
    await voidBatch(secondBatchId, "Rebuild synthetic batch", actor);
    expect((await getDb().select().from(txns).where(eq(txns.id, originalId)))[0].reversalBatchId).toBeNull();
    expect(await downloadBatch(secondBatchId)).toEqual(frozen);
    const next = await createBatch({ periodFrom: "2026-01-16", periodTo: "2026-01-16" }, actor);
    expect(next.correctionCount).toBe(1);
  });

  it("rejects all mutations from an MD actor", async () => {
    const md = { ...actor, role: "md" };
    await expect(createBatch({ periodFrom: date, periodTo: date }, md)).rejects.toThrow("403:");
    await expect(approveImport(validationRun.id, md)).rejects.toThrow("403:");
  });
});
