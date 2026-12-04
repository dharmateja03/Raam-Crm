import { test, expect, type APIRequestContext, type Page } from "@playwright/test";
import ExcelJS from "exceljs";
import { createHash, randomBytes, scryptSync } from "node:crypto";
import postgres from "postgres";
import type { Account, AppState, CostHead, Party, Site, Txn, Obligation, Batch, ImportRun } from "../../src/db/schema";
import { formatMoney } from "../../src/lib/money";

const baseURL = process.env.E2E_BASE_URL || "http://127.0.0.1:3000";
const PASSWORD = "DemoLedger123!";
const TX_DATE = "2025-11-20";
type Fixture = { site: Site; party: Party; account: Account; head: CostHead; prefix: string };

function prefix() { return `E2E${Date.now().toString(36).toUpperCase()}${randomBytes(2).toString("hex").toUpperCase()}`; }
const txnNo = (id: number) => `TX-${String(id).padStart(6, "0")}`;

async function command<T>(request: APIRequestContext, body: Record<string, unknown>): Promise<T> {
  const response = await request.post("/api/command", { headers: { Origin: baseURL }, data: body });
  const result = await response.json();
  expect(response.status(), JSON.stringify(result)).toBe(200);
  return result.result as T;
}

async function state(request: APIRequestContext): Promise<AppState> {
  const response = await request.get("/api/state");
  expect(response.status()).toBe(200);
  return response.json();
}

async function loginAPI(request: APIRequestContext, username = "accountant@demo.local") {
  const response = await request.post("/api/auth", { headers: { Origin: baseURL }, data: { username, password: PASSWORD } });
  expect(response.status(), await response.text()).toBe(200);
}

async function loginUI(page: Page, username = "accountant@demo.local") {
  await page.goto("/login");
  await page.getByLabel("Email address").fill(username);
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Overview", exact: true })).toBeVisible();
}

async function fixture(request: APIRequestContext): Promise<Fixture> {
  const token = prefix();
  const data = await state(request);
  const account = data.accounts.find(row => row.active && row.reraRole === "NONE" && row.type === "BANK_CURRENT");
  const head = data.costHeads.find(row => row.active && row.code === "CIVIL") || data.costHeads.find(row => row.active);
  if (!account || !head) throw new Error("Seed data must include an active current account and a cost head.");
  const site = await command<Site>(request, { action: "saveMaster", entity: "site", input: { code: token, name: `${token} synthetic site`, type: "DEVELOPMENT" } });
  const party = await command<Party>(request, { action: "saveMaster", entity: "party", input: { name: `${token} synthetic vendor`, kind: "CONTRACTOR" } });
  return { site, party, account, head, prefix: token };
}

function paymentInput(data: Fixture, overrides: Record<string, unknown> = {}) {
  return { kind: "PAYMENT", txnDate: TX_DATE, siteId: data.site.id, partyId: data.party.id, accountId: data.account.id, costHeadId: data.head.id, costNature: "SITE_COST", gross: "1000", tds: "0", paymentMode: "ONLINE", description: `${data.prefix} synthetic payment`, voucherNo: `${data.prefix}-V`, ...overrides };
}

/** Only void/archive this test's records; seed records are never reset or deleted. */
async function cleanup(request: APIRequestContext, data: Fixture) {
  let current = await state(request);
  const ownRows = current.txns.filter(row => row.siteId === data.site.id);
  const openBatchIds = [...new Set(ownRows.map(row => row.batchId).filter((id): id is number => !!id && current.batches.some(batch => batch.id === id && batch.status === "OPEN")))];
  for (const id of openBatchIds) await command(request, { action: "voidBatch", id, reason: `${data.prefix} browser test cleanup` });
  current = await state(request);
  for (const row of current.txns.filter(row => row.siteId === data.site.id && row.status === "ACTIVE")) await command(request, { action: "voidTxn", id: row.id, reason: `${data.prefix} browser test cleanup` });
  for (const row of current.obligations.filter(row => row.siteId === data.site.id && row.status === "ACTIVE")) await command(request, { action: "voidObligation", id: row.id, reason: `${data.prefix} browser test cleanup` });
  await command(request, { action: "saveMaster", entity: "site", id: data.site.id, input: { status: "ARCHIVED" } });
  await command(request, { action: "saveMaster", entity: "party", id: data.party.id, input: { active: false } });
}

async function select(page: Page, id: string, option: string) {
  await page.locator(`#${id}`).click();
  await page.getByRole("option", { name: option, exact: true }).click();
}

async function openEntry(page: Page, id: number) {
  await page.goto(`/ledger?txn=${id}`);
  const dialog = page.getByRole("dialog", { name: txnNo(id), exact: true });
  // Report drilldowns must open the exact source record, even outside the first page.
  await expect(dialog).toBeVisible();
  return dialog;
}

test("accountant records, edits and voids an entry through the UI, with persistent audit history", async ({ page }) => {
  await loginUI(page);
  const data = await fixture(page.request);
  try {
    await page.goto("/ledger");
    await page.getByRole("button", { name: "Add entry", exact: true }).click();
    const editor = page.getByRole("dialog", { name: "Record an entry", exact: true });
    await expect(editor).toBeVisible();
    await editor.getByLabel("Date", { exact: false }).fill(TX_DATE);
    await select(page, "entrySite", `${data.site.code} - ${data.site.name}`);
    await select(page, "entryAccount", data.account.name);
    await select(page, "entryParty", data.party.name);
    await select(page, "entryHead", data.head.name);
    await editor.getByLabel("Gross amount (₹)", { exact: false }).fill("100000");
    await editor.getByLabel("TDS withheld (₹)", { exact: false }).fill("1000");
    await editor.getByLabel("Voucher number", { exact: false }).fill(`${data.prefix}-UI`);
    await editor.getByLabel("Description", { exact: false }).fill(`${data.prefix} UI masonry payment`);
    await editor.getByRole("button", { name: "Save entry", exact: true }).click();
    await expect(editor).not.toBeVisible();
    await page.getByLabel("Search ledger").fill(data.prefix);
    await expect(page.getByText(`${data.prefix} UI masonry payment`, { exact: true })).toBeVisible();
    let snapshot = await state(page.request);
    const saved = snapshot.txns.find(row => row.description === `${data.prefix} UI masonry payment`)!;
    expect(saved.grossPaise).toBe(10_000_000);
    expect(saved.netPaise).toBe(9_900_000);

    let detail = await openEntry(page, saved.id);
    await detail.getByRole("button", { name: "Edit entry", exact: true }).click();
    const edit = page.getByRole("dialog", { name: `Edit ${txnNo(saved.id)}`, exact: true });
    await edit.getByLabel("Gross amount (₹)", { exact: false }).fill("110000");
    await edit.getByRole("button", { name: "Save changes", exact: true }).click();
    await expect(edit).not.toBeVisible();
    await page.reload();
    detail = await openEntry(page, saved.id);
    await expect(detail.getByText("₹1,10,000", { exact: true })).toBeVisible();
    await expect(detail.getByText(/update.*Gross amount/)).toBeVisible();
    await detail.getByRole("button", { name: "Void entry", exact: true }).click();
    const reason = page.getByRole("dialog", { name: "Void this entry?", exact: true });
    const confirm = reason.getByRole("button", { name: "Void entry", exact: true });
    await confirm.click();
    await expect(reason).toBeVisible();
    await reason.getByLabel("Reason", { exact: false }).fill(`${data.prefix} deliberate correction`);
    await confirm.click();
    await expect(reason).not.toBeVisible();
    await page.goto("/ledger");
    await page.getByLabel("Search ledger").fill(data.prefix);
    await expect(page.getByRole("button", { name: txnNo(saved.id), exact: true })).toHaveCount(0);
    await page.getByRole("checkbox", { name: "Include void" }).check();
    await page.getByRole("button", { name: txnNo(saved.id), exact: true }).click();
    await expect(page.getByText(`Voided: ${data.prefix} deliberate correction`, { exact: true })).toBeVisible();
    snapshot = await state(page.request);
    expect(snapshot.txns.find(row => row.id === saved.id)?.status).toBe("VOID");
    expect(snapshot.audit.filter(row => row.entity === "txn" && row.entityId === saved.id).map(row => row.action)).toEqual(expect.arrayContaining(["CREATE", "UPDATE", "VOID"]));
  } finally { await cleanup(page.request, data); }
});

test("Excel preview reports five errors, imports fifteen ready rows once, and undoes the import", async ({ page }) => {
  await loginAPI(page.request);
  const data = await fixture(page.request);
  try {
    await page.goto("/imports");
    const downloaded = page.waitForEvent("download");
    await page.getByRole("link", { name: "Download template", exact: true }).click();
    const template = await downloaded;
    const path = await template.path();
    expect(path).not.toBeNull();
    const wb = new ExcelJS.Workbook(); await wb.xlsx.readFile(path!);
    expect(wb.getWorksheet("Instructions")!.getCell("B2").text).toBe("RLT-1");
    const sheet = wb.getWorksheet("Payments")!;
    for (let i = 0; i < 20; i++) sheet.getRow(i + 2).values = [new Date(`${TX_DATE}T00:00:00Z`), data.site.code, data.account.name, data.party.name, "SITE_COST", data.head.code, 1000 + i, 0, "", "ONLINE", "", `${data.prefix}-${i}`, `${data.prefix} imported row ${i}`, "", ""];
    sheet.getCell("B2").value = "E2E-UNKNOWN";
    sheet.getCell("G3").value = 0;
    sheet.getCell("H4").value = 9000;
    sheet.getCell("F5").value = "";
    sheet.getCell("A6").value = "31/02/2026";
    const buffer = Buffer.from(await wb.xlsx.writeBuffer());
    await page.getByLabel("Excel workbook").setInputFiles({ name: `${data.prefix}.xlsx`, mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", buffer });
    const previewResponse = page.waitForResponse(response => response.url().endsWith("/api/imports") && response.request().method() === "POST");
    await page.getByRole("button", { name: "Preview workbook", exact: true }).click();
    const previewBody = await (await previewResponse).json();
    const run = previewBody.result as ImportRun;
    expect(run.rowsTotal).toBe(20); expect(run.rowsError).toBe(5); expect(run.rowsOk).toBe(15);
    await expect(page.getByTestId("import-preview")).toBeVisible();
    const failedRows = await page.request.get(`/api/files?type=errors&id=${run.id}`);
    expect(failedRows.status()).toBe(200);
    const errorWorkbook = new ExcelJS.Workbook(); await errorWorkbook.xlsx.load(await failedRows.body() as unknown as Parameters<ExcelJS.Workbook["xlsx"]["load"]>[0]);
    expect(errorWorkbook.getWorksheet("Payments")!.getCell("P1").text).toBe("Error");
    await page.getByRole("button", { name: "Approve 15 ready rows", exact: true }).click();
    await expect(page.getByTestId("import-preview").getByText("approved", { exact: true })).toBeVisible();
    await command(page.request, { action: "approveImport", id: run.id });
    let snapshot = await state(page.request);
    expect(snapshot.txns.filter(row => row.importId === run.id)).toHaveLength(15);
    await page.getByRole("button", { name: "Undo import", exact: true }).click();
    const undo = page.getByRole("dialog", { name: /^Undo IM-/ });
    await undo.getByLabel("Reason", { exact: false }).fill(`${data.prefix} browser test import undo`);
    await undo.getByRole("button", { name: "Undo import", exact: true }).click();
    await expect(undo).not.toBeVisible();
    snapshot = await state(page.request);
    expect(snapshot.imports.find(row => row.id === run.id)?.status).toBe("UNDONE");
    expect(snapshot.txns.filter(row => row.importId === run.id).every(row => row.status === "VOID")).toBe(true);
  } finally { await cleanup(page.request, data); }
});

test("vendor statement reconciles a bill, part-payments, overpayment and vendor refund", async ({ page }) => {
  await loginAPI(page.request);
  const data = await fixture(page.request);
  try {
    const bill = await command<Obligation>(page.request, { action: "saveObligation", input: { kind: "AGREEMENT", siteId: data.site.id, partyId: data.party.id, costHeadId: data.head.id, amount: "350000", oblDate: "2025-11-01", reference: `${data.prefix}-AGR`, description: "Synthetic browser-test agreement" } });
    await command<Txn>(page.request, { action: "saveTxn", input: paymentInput(data, { gross: "100000", tds: "1000", obligationId: bill.id }) });
    await command<Txn>(page.request, { action: "saveTxn", input: paymentInput(data, { gross: "150000", tds: "1500", obligationId: bill.id }) });
    await page.goto(`/vendors/${data.party.id}`);
    await expect(page.getByRole("heading", { name: data.party.name, exact: true })).toBeVisible();
    const agreement = page.getByRole("row").filter({ hasText: `${data.prefix}-AGR` });
    await expect(agreement).toContainText("₹1,00,000");
    await expect(agreement).toContainText("part paid");
    await command<Txn>(page.request, { action: "saveTxn", input: paymentInput(data, { gross: "105000", obligationId: bill.id }) });
    await page.reload();
    await expect(agreement).toContainText("overpaid");
    await expect(agreement).toContainText("₹5,000");
    await command<Txn>(page.request, { action: "saveTxn", input: paymentInput(data, { kind: "RECEIPT", costNature: null, receiptType: "VENDOR_REFUND", gross: "5000", obligationId: bill.id, description: `${data.prefix} vendor refund` }) });
    await page.reload();
    await expect(agreement).toContainText("settled");
    await page.goto(`/sites/${data.site.id}`);
    await expect(page.getByText("₹3,50,000", { exact: true }).first()).toBeVisible();
    const snapshot = await state(page.request);
    const linked = snapshot.txns.filter(row => row.obligationId === bill.id && row.status === "ACTIVE");
    expect(linked.filter(row => row.kind === "PAYMENT").reduce((sum, row) => sum + row.grossPaise, 0) - linked.filter(row => row.receiptType === "VENDOR_REFUND").reduce((sum, row) => sum + row.grossPaise, 0)).toBe(35_000_000);
  } finally { await cleanup(page.request, data); }
});

test("CA handover freezes downloads and reports a confirmed-entry correction in the next batch", async ({ page }) => {
  await loginAPI(page.request);
  const data = await fixture(page.request);
  try {
    const original = await command<Txn>(page.request, { action: "saveTxn", input: paymentInput(data, { gross: "40000", tds: "400" }) });
    await page.goto("/exports");
    await page.getByRole("button", { name: "Create export batch", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Create CA export batch", exact: true });
    await expect(dialog).toBeVisible();
    await dialog.getByLabel("From date", { exact: false }).fill(TX_DATE);
    await dialog.getByLabel("To date", { exact: false }).fill(TX_DATE);
    await select(page, "export-site", data.site.name);
    const batchResponse = page.waitForResponse(response => response.url().endsWith("/api/command") && response.request().postDataJSON().action === "createBatch");
    await dialog.getByRole("button", { name: "Create and lock batch", exact: true }).click();
    const batch = (await (await batchResponse).json()).result as Batch;
    await expect(dialog).not.toBeVisible();
    const first = await page.request.get(`/api/files?type=batch&id=${batch.id}`);
    const firstBytes = await first.body();
    const secondBytes = await (await page.request.get(`/api/files?type=batch&id=${batch.id}`)).body();
    expect(firstBytes.equals(secondBytes)).toBe(true);
    expect(createHash("sha256").update(firstBytes).digest("hex")).toBe(batch.fileSha256);
    const workbook = new ExcelJS.Workbook(); await workbook.xlsx.load(firstBytes as unknown as Parameters<ExcelJS.Workbook["xlsx"]["load"]>[0]);
    expect(workbook.worksheets.map(sheet => sheet.name)).toEqual(["Summary", "Transactions", "Corrections", "Ledger map"]);
    const lockedAttempt = await page.request.post("/api/command", { headers: { Origin: baseURL }, data: { action: "saveTxn", id: original.id, input: { gross: "4000" } } });
    expect(lockedAttempt.status()).toBe(400);
    const batchRow = page.getByRole("row").filter({ hasText: batch.batchNo });
    await batchRow.getByRole("button", { name: "Confirm", exact: true }).click();
    const confirm = page.getByRole("dialog", { name: `Confirm ${batch.batchNo}`, exact: true });
    await confirm.getByRole("button", { name: "Record CA confirmation", exact: true }).click();
    await expect(confirm).not.toBeVisible();
    const immutableConfirmed = await (await page.request.get(`/api/files?type=batch&id=${batch.id}`)).body();
    expect(immutableConfirmed.equals(firstBytes)).toBe(true);
    await command(page.request, { action: "voidTxn", id: original.id, reason: `${data.prefix} wrong amount` });
    const replacement = await command<Txn>(page.request, { action: "saveTxn", input: paymentInput(data, { gross: "4000", tds: "40", description: `${data.prefix} corrected payment` }) });
    const correctionBatch = await command<Batch>(page.request, { action: "createBatch", input: { periodFrom: TX_DATE, periodTo: TX_DATE, siteId: data.site.id } });
    expect(correctionBatch.rowCount).toBe(1);
    expect(correctionBatch.correctionCount).toBeGreaterThanOrEqual(1);
    const correctionBytes = await (await page.request.get(`/api/files?type=batch&id=${correctionBatch.id}`)).body();
    const correctionWorkbook = new ExcelJS.Workbook(); await correctionWorkbook.xlsx.load(correctionBytes as unknown as Parameters<ExcelJS.Workbook["xlsx"]["load"]>[0]);
    expect(JSON.stringify(correctionWorkbook.getWorksheet("Transactions")!.getSheetValues())).toContain(txnNo(replacement.id));
    expect(JSON.stringify(correctionWorkbook.getWorksheet("Corrections")!.getSheetValues())).toContain(txnNo(original.id));
    await command(page.request, { action: "voidBatch", id: correctionBatch.id, reason: `${data.prefix} restore pending correction` });
    expect((await state(page.request)).txns.find(row => row.id === original.id)?.reversalBatchId).toBeNull();
    expect((await (await page.request.get(`/api/files?type=batch&id=${correctionBatch.id}`)).body()).equals(correctionBytes)).toBe(true);
  } finally { await cleanup(page.request, data); }
});

test("MD reads reports on a phone while accountant actions, screens and cross-origin changes are blocked", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await loginUI(page, "md@demo.local");
  await expect(page.getByRole("button", { name: "Add entry", exact: true })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Add entry", exact: true })).toHaveCount(0);
  const snapshot = await state(page.request);
  expect(snapshot.imports).toHaveLength(0); expect(snapshot.batches).toHaveLength(0);
  for (const action of ["saveTxn", "voidTxn", "saveObligation", "voidObligation", "saveMaster", "merge", "link", "approveImport", "undoImport", "discardImport", "decideParty", "createBatch", "confirmBatch", "voidBatch"]) {
    const response = await page.request.post("/api/command", { headers: { Origin: baseURL }, data: { action, input: {} } });
    expect(response.status(), action).toBe(403);
  }
  for (const type of ["template", "errors", "batch"]) expect((await page.request.get(`/api/files?type=${type}&id=1`)).status()).toBe(403);
  const blocked = await page.request.post("/api/command", { headers: { Origin: "https://untrusted.example" }, data: { action: "saveTxn", input: {} } });
  expect(blocked.status()).toBe(403);
  expect(await blocked.text()).toContain("verify");
  for (const path of ["/imports", "/exports", "/quality", "/settings", "/entry"]) {
    await page.goto(path);
    await expect(page.getByRole("heading", { name: /access|permission|accountant/i })).toBeVisible();
  }
  for (const path of ["/", "/sites", "/vendors", "/ledger", "/accounts"]) {
    await page.goto(path);
    await expect(page.locator("main h1")).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), `${path} has no horizontal page overflow`).toBe(true);
  }
  const site = snapshot.sites.find(row => row.code === "DEMO-A");
  if (site) { await page.goto(`/sites/${site.id}`); await expect(page.locator("main h1")).toBeVisible(); }
  const ledgerFile = await page.request.get("/api/files?type=ledger");
  expect(ledgerFile.status()).toBe(200);
  expect(ledgerFile.headers()["content-type"]).toContain("spreadsheetml");
});

test("login lockout persists five failed attempts and unauthenticated requests cannot read data", async ({ browser, request }) => {
  const denied = await request.get("/api/state"); expect(denied.status()).toBe(401);
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required for the owned login test fixture.");
  const db = postgres(process.env.DATABASE_URL, { max: 1, prepare: false });
  const email = `${prefix().toLowerCase()}@demo.local`, salt = randomBytes(16).toString("hex");
  const passwordHash = `${salt}:${scryptSync(PASSWORD, salt, 64).toString("hex")}`;
  const [user] = await db<{ id: number }[]>`insert into app_user(username,display_name,role,password_hash) values(${email},'Synthetic lockout test','accountant',${passwordHash}) returning id`;
  const context = await browser.newContext({ baseURL });
  try {
    const missingOrigin = await context.request.post("/api/auth", { data: { username: email, password: PASSWORD } });
    expect(missingOrigin.status()).toBe(403);
    for (let attempt = 0; attempt < 5; attempt++) {
      const response = await context.request.post("/api/auth", { headers: { Origin: baseURL }, data: { username: email, password: "incorrect-test-password" } });
      expect(response.status()).toBe(400);
    }
    const locked = await context.request.post("/api/auth", { headers: { Origin: baseURL }, data: { username: email, password: PASSWORD } });
    expect(locked.status()).toBe(400); expect(await locked.text()).toContain("locked");
    const [persisted] = await db<{ failed_attempts: number; locked_until: Date }[]>`select failed_attempts,locked_until from app_user where id=${user.id}`;
    expect(persisted.failed_attempts).toBe(5); expect(new Date(persisted.locked_until).getTime()).toBeGreaterThan(Date.now());
    const [audit] = await db<{ count: number }[]>`select count(*)::integer as count from audit_log where entity='user' and entity_id=${user.id} and action='LOGIN_FAILED'`;
    expect(audit.count).toBe(5);
  } finally {
    await db`update app_user set active=false where id=${user.id}`;
    await db.end(); await context.close();
  }
});

test("bill and cash drilldowns reconcile the precise clicked figure, including a bill with no payments", async ({ page }) => {
  await loginAPI(page.request);
  const snapshot = await state(page.request);
  const unpaid = snapshot.obligations.find(row => row.reference === "DEMO-BILL-006" && row.status === "ACTIVE");
  expect(unpaid, "The synthetic seed must include its deliberately unpaid sixth bill").toBeDefined();
  const bill = unpaid!;
  const linked = snapshot.txns.filter(row => row.status === "ACTIVE" && row.obligationId === bill.id);
  expect(linked).toHaveLength(0);

  await page.goto("/obligations");
  const unpaidRow = page.getByRole("row").filter({ hasText: bill.reference });
  const paid = unpaidRow.locator('td[data-label="Paid"]').getByRole("link");
  await expect(paid).toHaveText("₹0");
  await expect(paid).toHaveAttribute("href", new RegExp(`obligation=${bill.id}(?:&|$)`));
  await paid.click();
  await expect(page).toHaveURL(new RegExp(`obligation=${bill.id}(?:&|$)`));
  await expect(page.locator("table.data-table tbody tr")).toHaveCount(0);
  await expect(page.getByText("No records found", { exact: true })).toBeVisible();
  await expect(page.locator(".table-footer")).toContainText("0 entries");
  await expect(page.locator(".table-footer")).toContainText("Site cost paid ₹0");

  // This vendor has both an agreement and a bill. Each individual bill figure
  // must keep the obligation identifier instead of opening the whole vendor.
  const sameVendorBills = snapshot.obligations.filter(row => row.status === "ACTIVE" && row.partyId === bill.partyId);
  expect(sameVendorBills.length).toBeGreaterThan(1);
  for (const selector of ['td[data-label="Reference"]', 'td[data-label="Agreed / billed"]', 'td[data-label="Balance"]']) {
    await page.goto(`/vendors/${bill.partyId}`);
    const statementRow = page.getByRole("row").filter({ hasText: bill.reference });
    const detailLink = statementRow.locator(selector).getByRole("link");
    await expect(detailLink).toHaveAttribute("href", new RegExp(`obligation=${bill.id}(?:&|$)`));
    await detailLink.click();
    await expect(page.locator("table.data-table tbody tr")).toHaveCount(1);
    await expect(page.locator("table.data-table tbody tr")).toContainText(bill.reference);
  }

  const account = snapshot.accounts.find(row => row.active && row.name === "Demo Current");
  expect(account).toBeDefined();
  const payments = snapshot.txns.filter(row => row.status === "ACTIVE" && row.kind === "PAYMENT" && row.accountId === account!.id && row.txnDate >= account!.openingDate);
  const netPaid = payments.reduce((sum, row) => sum + row.netPaise, 0);
  const grossPaid = payments.reduce((sum, row) => sum + row.grossPaise, 0);
  expect(netPaid).toBeGreaterThan(0);
  expect(netPaid).not.toBe(grossPaid);
  await page.goto("/accounts");
  await page.getByRole("button", { name: account!.name, exact: true }).click();
  const breakdown = page.getByRole("dialog", { name: account!.name, exact: true });
  const outflowLink = breakdown.getByRole("row").filter({ hasText: "Payments, net of TDS" }).getByRole("link");
  const clickedAmount = await outflowLink.innerText();
  expect(clickedAmount).toBe(formatMoney(-netPaid));
  await expect(outflowLink).toHaveAttribute("href", /basis=net/);
  await expect(outflowLink).toHaveAttribute("href", /sign=minus/);
  await outflowLink.click();
  await expect(page.locator(".table-footer")).toContainText("Net cash movement");
  await expect(page.locator(".table-footer")).toContainText(clickedAmount);
  await expect(page.locator(".table-footer")).toContainText(`${payments.length} entries`);
});
