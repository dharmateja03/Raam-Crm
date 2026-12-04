import ExcelJS from "exceljs";
import { createHash } from "node:crypto";
import { eq, inArray } from "drizzle-orm";
import { caBatches, importRuns, obligations, parties, txns, type Actor, type AppState, type Batch, type ImportRun, type PreviewRow, type Txn } from "@/db/schema";
import { getDb, type DbTransaction } from "@/db";
import { financialYear, normalise, parseMoney, safeSum, todayInIndia } from "@/lib/money";
import { loadState, loadStateWith, recordAudit, validateObligation, validateTransaction, withWrite } from "./ledger";

const VERSION = "RLT-1";
const MAX_UPLOAD = 10 * 1024 * 1024;
const MODES = ["CASH", "CHEQUE", "ONLINE", "UPI", "DD", "OTHER"];
const NATURES = ["SITE_COST", "COMPANY_OVERHEAD", "FINANCING", "STATUTORY"];
const RECEIPTS = ["BUYER_INSTALMENT", "CONTRACT_RECEIPT", "PARTNER_FUNDING", "LOAN_DISBURSEMENT", "VENDOR_REFUND", "OTHER"];
export const TEMPLATE_COLUMNS = {
  Payments: ["Date", "Site code", "Account", "Payee", "Cost nature", "Cost head", "Gross amount", "TDS", "TDS section", "Payment mode", "Cheque or UTR no", "Voucher no", "Description", "Bill or agreement ref", "Remarks"],
  Receipts: ["Date", "Site code", "Account", "Received from", "Receipt type", "Gross amount", "TDS", "Payment mode", "Reference", "Flat ref", "Cost head", "Bill or agreement ref", "Description", "Remarks"],
  Transfers: ["Date", "From account", "To account", "Amount", "Reference", "RERA withdrawal", "Description"],
  "Bills and agreements": ["Date", "Kind", "Site code", "Vendor", "Cost head", "Amount", "Reference", "Description"]
} as const;
type SheetName = keyof typeof TEMPLATE_COLUMNS;
const SHEET_ORDER: SheetName[] = ["Bills and agreements", "Payments", "Receipts", "Transfers"];
const rupeeFormat = '#,##,##0.00;[Red]-#,##,##0.00';
const now = () => new Date().toISOString();
const hash = (b: Buffer) => createHash("sha256").update(b).digest("hex");
const serial = (id: number) => `TX-${String(id).padStart(6, "0")}`;
const text = (value: unknown) => String(value ?? "").trim();
const safeText = (value: unknown) => /^[=+\-@]/.test(String(value ?? "")) ? `'${String(value)}` : String(value ?? "");
const toBuffer = async (wb: ExcelJS.Workbook) => Buffer.from(await wb.xlsx.writeBuffer());

function styleSheet(sheet: ExcelJS.Worksheet, columns: readonly string[]) {
  sheet.columns = columns.map(header => ({ header, width: /description|narration|error|reason/i.test(header) ? 46 : Math.max(16, header.length + 3) }));
  sheet.views = [{ state: "frozen", ySplit: 1 }];
  sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: columns.length } };
  sheet.getRow(1).font = { bold: true, color: { argb: "FFFFFFFF" }, size: 11 };
  sheet.getRow(1).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF244B3F" } };
  sheet.getRow(1).height = 28;
}

async function templateWith(state: AppState) {
  const wb = new ExcelJS.Workbook();
  wb.creator = "RAAM Ledger";
  const instructions = wb.addWorksheet("Instructions");
  instructions.columns = [{ width: 30 }, { width: 105 }];
  instructions.addRows([["RAAM Ledger template", "Fill the four data sheets, then upload this workbook for review."], ["Version", VERSION], ["Dates", "Use real Excel dates. Display format is DD-MMM-YYYY."], ["Amounts", "Enter rupees with at most two decimal places. TDS is entered, never calculated."], ["Approval", "No transactions or bills are saved until an accountant approves the preview."], ["Parties", "New or unmatched parties require a decision in the preview."], ["Site", "A blank site may be inferred from the description; otherwise classify it after import."], ["Synthetic demo", "Synthetic demonstration data must not be presented as RAAM's real records."]]);
  instructions.getRow(1).font = { bold: true, size: 14 };
  for (const name of Object.keys(TEMPLATE_COLUMNS) as SheetName[]) styleSheet(wb.addWorksheet(name), TEMPLATE_COLUMNS[name]);
  const lists = wb.addWorksheet("Lists");
  const choices = [state.sites.filter(x => x.status !== "ARCHIVED").map(x => x.code), state.accounts.filter(x => x.active).map(x => x.name), state.costHeads.filter(x => x.active).map(x => x.code), NATURES, MODES, RECEIPTS, state.parties.filter(x => x.active).map(x => x.name), ["BILL", "AGREEMENT"], ["Y", "N"]];
  styleSheet(lists, ["Site codes", "Accounts", "Cost heads", "Cost natures", "Payment modes", "Receipt types", "Vendors", "Obligation kinds", "Yes or no"]);
  for (let c = 0; c < choices.length; c++) {
    choices[c].forEach((v, i) => { lists.getCell(i + 2, c + 1).value = safeText(v); });
    wb.definedNames.add(`Lists!$${String.fromCharCode(65 + c)}$2:$${String.fromCharCode(65 + c)}$${Math.max(choices[c].length + 1, 2)}`, `Choice${c}`);
  }
  const validations: Record<SheetName, Record<number, number>> = { Payments: { 2: 0, 3: 1, 4: 6, 5: 3, 6: 2, 10: 4 }, Receipts: { 2: 0, 3: 1, 4: 6, 5: 5, 8: 4, 11: 2 }, Transfers: { 2: 1, 3: 1, 6: 8 }, "Bills and agreements": { 2: 7, 3: 0, 4: 6, 5: 2 } };
  for (const name of SHEET_ORDER) {
    const sheet = wb.getWorksheet(name)!;
    sheet.getColumn(1).numFmt = "dd-mmm-yyyy";
    for (const [column, choice] of Object.entries(validations[name])) for (let row = 2; row <= 501; row++) sheet.getCell(row, Number(column)).dataValidation = { type: "list", allowBlank: true, formulae: [`Choice${choice}`], showErrorMessage: true, errorStyle: "warning", errorTitle: "Review this value", error: "Values outside this list will be checked on import." };
    TEMPLATE_COLUMNS[name].forEach((label, i) => { if (/amount|^TDS$/.test(label)) sheet.getColumn(i + 1).numFmt = rupeeFormat; });
  }
  return wb;
}

export async function makeTemplate(): Promise<Buffer> { return toBuffer(await templateWith(await loadState())); }

// Reject a small compressed workbook that expands far beyond the expected input size.
function checkZipSize(buffer: Buffer) {
  const end = buffer.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (end < 0 || end + 22 > buffer.length) throw new Error("The file is not a valid .xlsx workbook.");
  let offset = buffer.readUInt32LE(end + 16), total = 0;
  const count = buffer.readUInt16LE(end + 10);
  if (count > 2000) throw new Error("Workbook has too many internal files.");
  for (let i = 0; i < count; i++) {
    if (offset + 46 > buffer.length || buffer.readUInt32LE(offset) !== 0x02014b50) throw new Error("Workbook archive is invalid.");
    total += buffer.readUInt32LE(offset + 24);
    if (total > 100 * 1024 * 1024) throw new Error("Workbook expands beyond the 100 MB safety limit.");
    offset += 46 + buffer.readUInt16LE(offset + 28) + buffer.readUInt16LE(offset + 30) + buffer.readUInt16LE(offset + 32);
  }
}

function dateCell(value: unknown): string | null {
  if (!(value instanceof Date) || !Number.isFinite(value.getTime())) return null;
  const date = value.toISOString().slice(0, 10);
  const max = new Date(`${todayInIndia()}T00:00:00Z`); max.setUTCDate(max.getUTCDate() + 7);
  return date >= "2015-04-01" && date <= max.toISOString().slice(0, 10) ? date : null;
}
function rawValue(value: ExcelJS.CellValue): unknown {
  if (value instanceof Date) return value;
  if (value && typeof value === "object") {
    if ("richText" in value) return value.richText.map(x => x.text).join("");
    if ("hyperlink" in value) return value.text;
    return "[Unsupported formula or cell value]";
  }
  return value ?? "";
}
function partyKey(data: Record<string, unknown>) { return data.partyId ? `id:${data.partyId}` : `name:${normalise(text(data.partyName))}`; }
function refKey(data: Record<string, unknown>) { return `${data.siteId}|${partyKey(data)}|${text(data.obligationRef || data.reference)}`; }
function warn(row: PreviewRow, message: string) { if (!row.warnings.includes(message)) row.warnings.push(message); }
function err(row: PreviewRow, message: string) { if (!row.errors.includes(message)) row.errors.push(message); }

function ratio(a: string, b: string) {
  const previous = new Uint16Array(b.length + 1);
  for (let i = 1; i <= a.length; i++) { let corner = 0; for (let j = 1; j <= b.length; j++) { const old = previous[j]; previous[j] = a[i - 1] === b[j - 1] ? corner + 1 : Math.max(previous[j], previous[j - 1]); corner = old; } }
  return a.length + b.length ? (2 * previous[b.length]) / (a.length + b.length) : 1;
}

function matchParty(row: PreviewRow, value: unknown, state: AppState) {
  const name = text(value).slice(0, 300), key = normalise(name);
  row.data.partyName = name; row.data.payeeRaw = name;
  if (!name) { err(row, "E01: Payee or vendor is required."); return; }
  const party = state.parties.find(p => p.active && (p.nameNorm === key || p.aliases.some(a => normalise(a) === key)));
  if (party) row.data.partyId = party.id;
  else {
    row.data.partyId = null;
    row.data.suggestions = state.parties.filter(p => p.active).map(p => ({ id: p.id, name: p.name, score: ratio(key, p.nameNorm) })).filter(p => p.score >= 0.8).sort((a, b) => b.score - a.score).slice(0, 3);
    warn(row, "W03: Choose an existing party, create a new party, or add an alias before approval.");
  }
}

function matchSite(row: PreviewRow, value: unknown, description: unknown, state: AppState) {
  const name = text(value).toUpperCase();
  if (name) {
    const site = state.sites.find(s => s.status !== "ARCHIVED" && (s.code === name || s.aliases.some(a => a.toUpperCase() === name)));
    if (!site) err(row, `E03: Unknown site code '${name}'. Add it in Settings, then upload again.`);
    row.data.siteId = site?.id ?? null;
    return;
  }
  const norm = (s: string) => s.toUpperCase().replace(/[^A-Z0-9/]/g, "");
  const tokens = text(description).split(/[\s,]+/).map(norm);
  const inferred = state.sites.filter(s => s.status !== "ARCHIVED" && [s.code, ...s.aliases].some(x => tokens.includes(norm(x))));
  row.data.siteId = inferred.length === 1 ? inferred[0].id : null;
  if (inferred.length === 1) warn(row, `W04: Site inferred as ${inferred[0].code} from the description.`);
  if (!row.data.siteId) warn(row, "Site is missing or ambiguous. This row will remain unclassified.");
}

function parseRow(name: SheetName, number: number, values: unknown[], state: AppState): PreviewRow {
  const row: PreviewRow = { sheet: name, row: number, type: name === "Bills and agreements" ? "obligation" : "txn", data: { rawValues: values.map(v => v instanceof Date ? v.toISOString() : v) }, errors: [], warnings: [] };
  const v = (n: number) => values[n - 1];
  const date = dateCell(v(1));
  if (!date) err(row, "E02: Date must be a real Excel date, on or after 01-Apr-2015 and no more than seven days ahead.");
  row.data.txnDate = date ?? ""; row.data.oblDate = date ?? "";
  const amount = (column: number, target: string, allowZero = false) => { try { row.data[target] = parseMoney(text(v(column)) || (allowZero ? "0" : ""), allowZero); } catch { err(row, `E05: ${target === "tdsPaise" ? "TDS" : "Amount"} must ${allowZero ? "be zero or positive" : "be above zero"}, with at most two decimals.`); } };
  const account = (column: number, target: string) => { const found = state.accounts.find(a => a.active && a.name.toLowerCase() === text(v(column)).toLowerCase()); row.data[target] = found?.id ?? null; if (!found) err(row, `E04: Unknown account '${text(v(column))}'.`); };
  const head = (column: number) => { const value = text(v(column)); const found = state.costHeads.find(c => c.active && (c.code.toLowerCase() === value.toLowerCase() || c.name.toLowerCase() === value.toLowerCase())); row.data.costHeadId = found?.id ?? null; if (value && !found) err(row, `E07: Unknown cost head '${value}'.`); };
  if (name === "Bills and agreements") {
    row.data.kind = text(v(2)).toUpperCase(); matchSite(row, v(3), v(8), state); matchParty(row, v(4), state); head(5); amount(6, "amountPaise");
    row.data.reference = text(v(7)); row.data.description = text(v(8));
    if (!["BILL", "AGREEMENT"].includes(text(row.data.kind))) err(row, "E08: Kind must be BILL or AGREEMENT.");
    if (!row.data.siteId) err(row, "E01: A bill or agreement needs a site.");
    if (!row.data.costHeadId) err(row, "E07: Cost head is required for a bill or agreement.");
    if (!row.data.reference) err(row, "E01: Bill or agreement reference is required.");
  } else if (name === "Transfers") {
    row.data.kind = "TRANSFER"; account(2, "accountId"); account(3, "toAccountId"); amount(4, "grossPaise");
    row.data.tdsPaise = 0; row.data.description = text(v(7)); row.data.instrumentRef = text(v(5)); row.data.paymentMode = "ONLINE"; row.data.isReraWithdrawal = text(v(6)).toUpperCase() === "Y";
    if (text(v(6)) && !["Y", "N"].includes(text(v(6)).toUpperCase())) err(row, "E08: RERA withdrawal must be Y or N.");
    if (row.data.accountId && row.data.accountId === row.data.toAccountId) err(row, "E11: From and to accounts must differ.");
    if (row.data.isReraWithdrawal && state.accounts.find(a => a.id === row.data.accountId)?.reraRole !== "DESIGNATED") err(row, "E11: A RERA withdrawal must leave a DESIGNATED account.");
  } else {
    row.data.kind = name === "Payments" ? "PAYMENT" : "RECEIPT";
    row.data.description = text(v(13)); matchSite(row, v(2), v(13), state); account(3, "accountId"); matchParty(row, v(4), state);
    if (name === "Payments") {
      row.data.costNature = text(v(5)).toUpperCase() || "SITE_COST"; head(6); amount(7, "grossPaise"); amount(8, "tdsPaise", true);
      row.data.tdsSection = text(v(9)); row.data.paymentMode = text(v(10)).toUpperCase(); row.data.instrumentRef = text(v(11)); row.data.voucherNo = text(v(12)); row.data.obligationRef = text(v(14)); row.data.remarks = text(v(15));
      if (!NATURES.includes(text(row.data.costNature))) err(row, "E08: Cost nature is invalid.");
      if (!row.data.voucherNo) warn(row, "W05: No voucher number.");
    } else {
      row.data.receiptType = text(v(5)).toUpperCase(); amount(6, "grossPaise"); amount(7, "tdsPaise", true);
      row.data.paymentMode = text(v(8)).toUpperCase(); row.data.instrumentRef = text(v(9)); row.data.flatRef = text(v(10)); head(11); row.data.obligationRef = text(v(12)); row.data.remarks = text(v(14));
      if (!RECEIPTS.includes(text(row.data.receiptType))) err(row, "E08: Receipt type is invalid.");
      if (row.data.receiptType !== "VENDOR_REFUND" && (row.data.costHeadId || row.data.obligationRef)) err(row, "E08: Only vendor refunds may link to a cost head or obligation.");
    }
    if (!MODES.includes(text(row.data.paymentMode))) err(row, "E08: Payment mode is invalid.");
    if (typeof row.data.tdsPaise === "number" && typeof row.data.grossPaise === "number" && row.data.tdsPaise > row.data.grossPaise) err(row, "E06: TDS cannot exceed gross.");
    if (row.data.kind === "PAYMENT" && row.data.costNature !== "SITE_COST" && row.data.obligationRef) err(row, "E12: Only SITE_COST payments can link to a site obligation.");
    if ((row.data.costNature === "SITE_COST" || row.data.receiptType === "VENDOR_REFUND") && !row.data.costHeadId && !row.data.obligationRef) err(row, "E07: A cost head or bill reference is required.");
    if (/\bout of\s*\d|\bbal\b/i.test(text(row.data.remarks))) warn(row, "W06: Remark may describe a part-payment. Consider linking a bill or agreement.");
  }
  if (row.type === "txn" && !row.data.description) err(row, "E01: Description is required.");
  return row;
}

function reconcilePreview(rows: PreviewRow[], state: AppState) {
  const bills = new Map<string, PreviewRow>();
  for (const row of rows) {
    row.errors = row.errors.filter(e => !/^(E09|E12|E13):/.test(e));
    row.warnings = row.warnings.filter(w => !/^(W01|W02|W07|W08):/.test(w));
    delete row.data.obligationId; delete row.data.obligationPreviewKey;
    if (row.type === "obligation") {
      const key = refKey(row.data);
      if (bills.has(key) || state.obligations.some(o => o.status === "ACTIVE" && o.siteId === row.data.siteId && o.partyId === row.data.partyId && o.reference === row.data.reference)) err(row, "E09: This active bill or agreement reference already exists for this vendor and site.");
      bills.set(key, row);
      const overlap = state.obligations.some(o => o.status === "ACTIVE" && o.siteId === row.data.siteId && o.partyId === row.data.partyId && o.costHeadId === row.data.costHeadId && o.kind !== row.data.kind) || rows.some(o => o !== row && o.type === "obligation" && o.data.siteId === row.data.siteId && partyKey(o.data) === partyKey(row.data) && o.data.costHeadId === row.data.costHeadId && o.data.kind !== row.data.kind);
      if (overlap) warn(row, "W08: Both a bill and an agreement exist for this vendor, site and cost head. Check for double counting.");
    }
  }
  for (const row of rows.filter(r => r.type === "txn")) {
    const d = row.data;
    if (d.obligationRef) {
      if (!(d.kind === "PAYMENT" && d.costNature === "SITE_COST") && !(d.kind === "RECEIPT" && d.receiptType === "VENDOR_REFUND")) { err(row, "E12: Only site-cost payments and vendor refunds can link to an obligation."); continue; }
      const obligation = state.obligations.find(o => o.status === "ACTIVE" && o.siteId === d.siteId && o.partyId === d.partyId && o.reference === d.obligationRef);
      const pending = bills.get(refKey(d));
      if (obligation) {
        d.obligationId = obligation.id;
        if (d.costHeadId && d.costHeadId !== obligation.costHeadId) err(row, "E13: Cost head differs from the linked bill or agreement.");
        else d.costHeadId = obligation.costHeadId;
      } else if (pending && !pending.errors.length) {
        d.obligationPreviewKey = refKey(d);
        if (d.costHeadId && d.costHeadId !== pending.data.costHeadId) err(row, "E13: Cost head differs from the linked bill or agreement.");
        else d.costHeadId = pending.data.costHeadId;
      } else if (state.obligations.some(o => o.status === "ACTIVE" && o.reference === d.obligationRef)) err(row, "E12: Bill or agreement reference belongs to a different vendor or site.");
      else err(row, "E09: Bill or agreement reference was not found, or its workbook row has errors.");
    }
    if (state.txns.some(t => t.status === "ACTIVE" && t.kind === d.kind && t.txnDate === d.txnDate && t.partyId === (d.partyId ?? null) && t.grossPaise === d.grossPaise && t.siteId === (d.siteId ?? null)) || rows.some(r => r !== row && r.type === "txn" && r.data.kind === d.kind && r.data.txnDate === d.txnDate && partyKey(r.data) === partyKey(d) && r.data.grossPaise === d.grossPaise && r.data.siteId === d.siteId)) warn(row, "W01: Possible duplicate with the same kind, date, party, gross and site.");
    if (d.voucherNo && (state.txns.some(t => t.status === "ACTIVE" && t.kind === d.kind && t.voucherNo === d.voucherNo && financialYear(t.txnDate) === financialYear(text(d.txnDate))) || rows.some(r => r !== row && r.type === "txn" && r.data.kind === d.kind && r.data.voucherNo === d.voucherNo && financialYear(text(r.data.txnDate)) === financialYear(text(d.txnDate))))) warn(row, "W02: Voucher number repeats within this financial year and kind.");
    if (d.kind === "PAYMENT" && !d.obligationRef && state.obligations.some(o => o.status === "ACTIVE" && o.siteId === d.siteId && o.partyId === d.partyId)) warn(row, "W07: This party has obligations at this site. Consider linking this payment.");
  }
  return rows;
}

function counts(rows: PreviewRow[]) {
  return { rowsTotal: rows.length, rowsOk: rows.filter(r => !r.errors.length).length, rowsWarning: rows.filter(r => !r.errors.length && r.warnings.length).length, rowsError: rows.filter(r => r.errors.length).length };
}

export async function previewImport(buffer: Buffer, filename: string, actor: Actor): Promise<ImportRun> {
  if (!/\.xlsx$/i.test(filename)) throw new Error("Only .xlsx files are accepted.");
  if (!buffer.length || buffer.length > MAX_UPLOAD) throw new Error("Upload an .xlsx workbook no larger than 10 MB.");
  checkZipSize(buffer);
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer as unknown as Parameters<ExcelJS.Workbook["xlsx"]["load"]>[0]);
  if (workbook.getWorksheet("Instructions")?.getCell("B2").text !== VERSION) throw new Error("E10: Template version must be RLT-1. Download the current template.");
  for (const name of SHEET_ORDER) {
    const sheet = workbook.getWorksheet(name);
    if (!sheet) throw new Error(`E01: Required worksheet '${name}' is missing.`);
    TEMPLATE_COLUMNS[name].forEach((column, i) => { if (sheet.getRow(1).getCell(i + 1).text !== column) throw new Error(`E01: The '${name}' columns do not match the template. Download the current template.`); });
  }
  return withWrite(actor, async db => {
    const state = await loadStateWith(db);
    const rows: PreviewRow[] = []; let skipped = 0;
    for (const name of SHEET_ORDER) {
      const sheet = workbook.getWorksheet(name)!;
      let last = 1; sheet.eachRow((r, n) => { if (n > 1 && r.hasValues) last = n; });
      if (last > 20001) throw new Error("Each worksheet is limited to 20,000 data rows.");
      for (let n = 2; n <= last; n++) {
        const values = TEMPLATE_COLUMNS[name].map((_, c) => rawValue(sheet.getRow(n).getCell(c + 1).value));
        if (values.every(v => v === "" || v === null)) { skipped++; continue; }
        rows.push(parseRow(name, n, values, state));
      }
    }
    if (!rows.length) throw new Error("The workbook contains no data rows. Fill at least one of the four data sheets.");
    reconcilePreview(rows, state);
    const fileSha256 = hash(buffer);
    const duplicate = state.imports.find(r => r.fileSha256 === fileSha256 && r.status === "APPROVED");
    if (duplicate) warn(rows[0], `W01: This file was already approved as IM-${String(duplicate.id).padStart(4, "0")}. Approving again imports its ready rows again.`);
    const [run] = await db.insert(importRuns).values({ filename: filename.slice(0, 250), fileSha256, preview: rows, ...counts(rows), rowsSkipped: skipped, createdBy: actor.id }).returning();
    await recordAudit(db, "import_run", run.id, "IMPORT", actor, undefined, { filename: run.filename, rows: run.rowsTotal, status: "PREVIEW" });
    return run;
  });
}

export async function decideImportParty(importId: number, rowIndex: number, decision: { action: "existing" | "create" | "alias"; partyId?: number }, actor: Actor): Promise<ImportRun> {
  return withWrite(actor, async db => {
    const [run] = await db.select().from(importRuns).where(eq(importRuns.id, importId)).for("update");
    if (!run || run.status !== "PREVIEW") throw new Error("Only a preview import can be changed.");
    const selected = run.preview[rowIndex];
    if (!selected || !selected.data.partyName) throw new Error("Select a valid unmatched party row.");
    const state = await loadStateWith(db);
    if (!["existing", "create", "alias"].includes(decision.action)) throw new Error("Choose an existing party, create new, or add alias.");
    const target = decision.partyId ? state.parties.find(p => p.id === decision.partyId && p.active) : undefined;
    if (decision.action !== "create" && !target) throw new Error("Choose an active target party.");
    const key = normalise(text(selected.data.partyName));
    if (decision.action === "create" && state.parties.some(p => p.nameNorm === key || p.aliases.some(a => normalise(a) === key))) throw new Error("That name is already used. Choose the existing party.");
    for (const row of run.preview) if (normalise(text(row.data.partyName)) === key) {
      row.data.partyId = target?.id ?? null; row.data.partyAction = decision.action; row.partyDecision = decision.action;
      row.warnings = row.warnings.filter(w => !w.startsWith("W03:"));
    }
    reconcilePreview(run.preview, state);
    const [updated] = await db.update(importRuns).set({ preview: run.preview, ...counts(run.preview), updatedAt: now() }).where(eq(importRuns.id, importId)).returning();
    return updated;
  });
}

async function resolvePreviewParties(rows: PreviewRow[], state: AppState, db: DbTransaction, actor: Actor) {
  const created = new Map<string, number>();
  for (const row of rows) {
    const name = text(row.data.partyName); if (!name) continue;
    const key = normalise(name);
    if (row.data.partyAction === "create") {
      let id = created.get(key);
      if (!id) {
        const collision = state.parties.find(p => p.nameNorm === key || p.aliases.some(a => normalise(a) === key));
        if (collision) throw new Error(`Party '${name}' changed since preview. Review the import again.`);
        const [party] = await db.insert(parties).values({ name, nameNorm: key, kind: row.sheet === "Receipts" && row.data.receiptType !== "VENDOR_REFUND" ? "OTHER" : "SUPPLIER" }).returning();
        state.parties.push(party); id = party.id; created.set(key, id);
        await recordAudit(db, "party", party.id, "CREATE", actor, undefined, party);
      }
      row.data.partyId = id;
    } else if (row.data.partyAction === "alias") {
      const party = state.parties.find(p => p.id === row.data.partyId && p.active);
      if (!party) throw new Error(`Target party for '${name}' is no longer active.`);
      if (state.parties.some(p => p.id !== party.id && (p.nameNorm === key || p.aliases.some(a => normalise(a) === key)))) throw new Error(`Alias '${name}' belongs to another party.`);
      if (!party.aliases.some(a => normalise(a) === key) && party.nameNorm !== key) {
        const before = { ...party, aliases: [...party.aliases] }; party.aliases.push(name);
        await db.update(parties).set({ aliases: party.aliases, updatedAt: now() }).where(eq(parties.id, party.id));
        await recordAudit(db, "party", party.id, "UPDATE", actor, before, party);
      }
    }
  }
}

export async function approveImport(id: number, actor: Actor): Promise<ImportRun> {
  return withWrite(actor, async db => {
    const [run] = await db.select().from(importRuns).where(eq(importRuns.id, id)).for("update");
    if (!run) throw new Error("Import not found.");
    if (run.status === "APPROVED") return run;
    if (run.status !== "PREVIEW") throw new Error("Only a preview import can be approved.");
    const ready = structuredClone(run.preview.filter(row => !row.errors.length));
    if (!ready.length) throw new Error("There are no ready rows to approve.");
    if (ready.some(row => row.warnings.some(w => w.startsWith("W03:")))) throw new Error("Choose a party decision for every unmatched ready row before approval.");
    const state = await loadStateWith(db);
    await resolvePreviewParties(ready, state, db, actor);
    // Resolve workbook references only after the active obligations have been inserted.
    for (const row of ready.filter(r => r.type === "obligation")) {
      const valid = validateObligation(row.data, state);
      const [saved] = await db.insert(obligations).values({ ...valid, createdBy: actor.id, importId: id, importSheet: row.sheet, importRow: row.row }).returning();
      state.obligations.push(saved); row.data.savedId = saved.id;
      await recordAudit(db, "obligation", saved.id, "CREATE", actor, undefined, saved);
    }
    for (const row of ready.filter(r => r.type === "txn")) {
      if (row.data.obligationRef) {
        const linked = state.obligations.find(o => o.status === "ACTIVE" && o.siteId === row.data.siteId && o.partyId === row.data.partyId && o.reference === row.data.obligationRef);
        if (!linked) throw new Error(`E09: ${row.sheet} row ${row.row}: referenced bill is no longer available. Upload a fresh preview.`);
        row.data.obligationId = linked.id;
      }
      const valid = validateTransaction(row.data, state);
      const [saved] = await db.insert(txns).values({ ...valid, createdBy: actor.id, updatedBy: actor.id, source: "TEMPLATE", importId: id, importSheet: row.sheet, importRow: row.row }).returning();
      state.txns.push(saved); row.data.savedId = saved.id;
      await recordAudit(db, "txn", saved.id, "CREATE", actor, undefined, saved);
    }
    const bySource = new Map(ready.map(r => [`${r.sheet}:${r.row}`, r]));
    const preview = run.preview.map(r => bySource.get(`${r.sheet}:${r.row}`) ?? r);
    const [approved] = await db.update(importRuns).set({ status: "APPROVED", approvedAt: now(), preview, updatedAt: now() }).where(eq(importRuns.id, id)).returning();
    await recordAudit(db, "import_run", id, "IMPORT", actor, run, approved, `Approved ${ready.length} ready rows; ${run.rowsError} error rows were not saved.`);
    return approved;
  });
}

export async function undoImport(id: number, reason: string, actor: Actor): Promise<void> {
  if (!text(reason)) throw new Error("A reason is required to undo an import.");
  await withWrite(actor, async db => {
    const [run] = await db.select().from(importRuns).where(eq(importRuns.id, id)).for("update");
    if (!run || run.status !== "APPROVED") throw new Error("Only an approved import can be undone.");
    const state = await loadStateWith(db);
    const importedTxns = state.txns.filter(t => t.importId === id && t.status === "ACTIVE");
    const importedBills = state.obligations.filter(o => o.importId === id && o.status === "ACTIVE");
    const open = importedTxns.find(t => t.batchId && state.batches.find(b => b.id === t.batchId)?.status === "OPEN");
    if (open) throw new Error(`${serial(open.id)} is in an open CA batch. Void that batch first.`);
    const external = state.txns.filter(t => t.status === "ACTIVE" && t.importId !== id && importedBills.some(o => o.id === t.obligationId));
    if (external.length) throw new Error(`Cannot undo: imported bills have active payments from outside this import (${external.map(t => serial(t.id)).join(", ")}). Unlink or void them first.`);
    for (const txn of importedTxns) {
      const changes = { status: "VOID", voidReason: text(reason), voidedAt: now(), voidedBy: actor.id, updatedBy: actor.id, updatedAt: now() };
      await db.update(txns).set(changes).where(eq(txns.id, txn.id));
      await recordAudit(db, "txn", txn.id, "VOID", actor, txn, { ...txn, ...changes }, reason);
    }
    for (const bill of importedBills) {
      const changes = { status: "VOID", voidReason: text(reason), updatedAt: now() };
      await db.update(obligations).set(changes).where(eq(obligations.id, bill.id));
      await recordAudit(db, "obligation", bill.id, "VOID", actor, bill, { ...bill, ...changes }, reason);
    }
    await db.update(importRuns).set({ status: "UNDONE", undoReason: text(reason), updatedAt: now() }).where(eq(importRuns.id, id));
    await recordAudit(db, "import_run", id, "UNDO", actor, run, { status: "UNDONE" }, reason);
  });
}

export async function discardImport(id: number, actor: Actor): Promise<void> {
  await withWrite(actor, async db => {
    const [run] = await db.select().from(importRuns).where(eq(importRuns.id, id)).for("update");
    if (!run || run.status !== "PREVIEW") throw new Error("Only a preview import can be discarded.");
    await db.update(importRuns).set({ status: "DISCARDED", updatedAt: now() }).where(eq(importRuns.id, id));
    await recordAudit(db, "import_run", id, "UPDATE", actor, run, { status: "DISCARDED" });
  });
}

export async function importErrors(id: number): Promise<Buffer> {
  const [run] = await getDb().select().from(importRuns).where(eq(importRuns.id, id));
  if (!run) throw new Error("Import not found.");
  const wb = await templateWith(await loadState());
  for (const name of SHEET_ORDER) wb.getWorksheet(name)!.getRow(1).getCell(TEMPLATE_COLUMNS[name].length + 1).value = "Error";
  for (const row of run.preview.filter(r => r.errors.length)) {
    const values = [...(row.data.rawValues as unknown[] ?? [])];
    if (typeof values[0] === "string" && /^\d{4}-\d{2}-\d{2}T/.test(values[0])) values[0] = new Date(values[0]);
    const sheet = wb.getWorksheet(row.sheet)!;
    let target = 2; while (sheet.getRow(target).hasValues) target++;
    const cells = values.map(v => typeof v === "string" ? safeText(v) : v);
    sheet.getRow(target).values = [...cells, safeText(row.errors.join("; "))] as ExcelJS.CellValue[];
  }
  return toBuffer(wb);
}

const LEDGER_COLUMNS = ["Sr no", "Date", "RAAM voucher no", "Txn ID", "Kind", "Account", "Account type", "Payee or source", "Site code", "Site name", "Cost head", "Cost nature or receipt type", "Payment mode", "Cheque or UTR no", "Gross", "TDS", "TDS section", "Net", "Narration", "Tally voucher type", "Tally ledger (suggested)", "Books status"];
function writeLedger(sheet: ExcelJS.Worksheet, rows: Txn[], state: AppState, frozen = false) {
  styleSheet(sheet, LEDGER_COLUMNS);
  rows.forEach((txn, i) => {
    const account = state.accounts.find(a => a.id === txn.accountId), party = state.parties.find(p => p.id === txn.partyId), site = state.sites.find(s => s.id === txn.siteId), head = state.costHeads.find(c => c.id === txn.costHeadId);
    const values = [i + 1, new Date(`${txn.txnDate}T00:00:00.000Z`), safeText(txn.voucherNo), serial(txn.id), txn.kind, safeText(account?.name), account?.type ?? "", safeText(party?.name ?? txn.payeeRaw), safeText(site?.code), safeText(site?.name), safeText(head?.code), txn.costNature ?? txn.receiptType ?? "", txn.paymentMode, safeText(txn.instrumentRef), txn.grossPaise / 100, txn.tdsPaise / 100, safeText(txn.tdsSection), txn.netPaise / 100, safeText(txn.description), txn.kind === "TRANSFER" ? "Contra" : txn.kind === "RECEIPT" ? "Receipt" : "Payment", safeText(party?.tallyLedger), frozen ? "IN_EXPORT_BATCH" : txn.booksStatus];
    sheet.addRow(values);
  });
  sheet.getColumn(2).numFmt = "dd-mmm-yyyy";
  [15, 16, 18].forEach(c => { sheet.getColumn(c).numFmt = rupeeFormat; });
}

export async function ledgerWorkbook(rows: Txn[], state: AppState): Promise<Buffer> {
  const wb = new ExcelJS.Workbook(); wb.creator = "RAAM Ledger";
  writeLedger(wb.addWorksheet("Ledger"), rows, state);
  return toBuffer(wb);
}

function validIso(value: string) { return /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value; }

export async function createBatch(input: { periodFrom: string; periodTo: string; siteId?: number; accountId?: number }, actor: Actor): Promise<Batch> {
  if (!validIso(input.periodFrom) || !validIso(input.periodTo) || input.periodFrom > input.periodTo) throw new Error("Choose a valid start and end date in order.");
  return withWrite(actor, async db => {
    const state = await loadStateWith(db);
    if (input.siteId && !state.sites.some(s => s.id === input.siteId)) throw new Error("Site not found.");
    if (input.accountId && !state.accounts.some(a => a.id === input.accountId)) throw new Error("Account not found.");
    const rows = state.txns.filter(t => t.status === "ACTIVE" && t.booksStatus === "CLASSIFIED" && !t.batchId && t.txnDate >= input.periodFrom && t.txnDate <= input.periodTo && (!input.siteId || t.siteId === input.siteId) && (!input.accountId || t.accountId === input.accountId || t.toAccountId === input.accountId)).sort((a, b) => a.txnDate.localeCompare(b.txnDate) || a.id - b.id);
    // Corrections deliberately ignore period/site/account filters so none can be hidden.
    const corrections = state.txns.filter(t => t.status === "VOID" && t.batchId && !t.reversalBatchId && state.batches.find(b => b.id === t.batchId)?.status === "CONFIRMED");
    if (!rows.length && !corrections.length) throw new Error("There are no classified transactions or pending corrections for this batch.");
    const year = new Date().getUTCFullYear();
    const seq = Math.max(0, ...state.batches.filter(b => b.batchNo.startsWith(`CA-${year}-`)).map(b => Number(b.batchNo.split("-")[2]))) + 1;
    const batchNo = `CA-${year}-${String(seq).padStart(3, "0")}`;
    const wb = new ExcelJS.Workbook(); wb.creator = "RAAM Ledger"; wb.created = new Date();
    const summary = wb.addWorksheet("Summary"); summary.columns = [{ width: 42 }, { width: 58 }, { width: 20 }, { width: 20 }, { width: 20 }];
    const selected = new Set(rows.map(r => r.id));
    summary.addRows([["CA export batch", batchNo], ["Period from", input.periodFrom], ["Period to", input.periodTo], ["Site filter", safeText(state.sites.find(s => s.id === input.siteId)?.code ?? "All sites")], ["Account filter", safeText(state.accounts.find(a => a.id === input.accountId)?.name ?? "All accounts")], ["Generated at (UTC)", now()], ["Generated by", safeText(actor.displayName)], ["Transaction count", rows.length], ["Correction count", corrections.length], ["Correction gross amount", safeSum(corrections.map(t => t.grossPaise)) / 100], ["Classified transactions not yet in a batch", state.txns.filter(t => t.status === "ACTIVE" && t.booksStatus === "CLASSIFIED" && !t.batchId && !selected.has(t.id)).length], ["Unclassified transactions (not exported)", state.txns.filter(t => t.status === "ACTIVE" && t.booksStatus === "NOT_CLASSIFIED").length], ["File checksum", "SHA-256 is stored on the batch page, outside this immutable workbook."], [], ["Kind", "Account type", "Gross", "TDS", "Net"]]);
    const groups = new Map<string, Txn[]>();
    for (const txn of rows) { const key = `${txn.kind}|${state.accounts.find(a => a.id === txn.accountId)?.type ?? ""}`; groups.set(key, [...groups.get(key) ?? [], txn]); }
    for (const [key, group] of groups) summary.addRow([...key.split("|"), safeSum(group.map(t => t.grossPaise)) / 100, safeSum(group.map(t => t.tdsPaise)) / 100, safeSum(group.map(t => t.netPaise)) / 100]);
    summary.getCell("B10").numFmt = rupeeFormat; [3, 4, 5].forEach(c => { summary.getColumn(c).numFmt = rupeeFormat; }); summary.getRow(1).font = { bold: true, size: 14 }; summary.getRow(15).font = { bold: true };
    writeLedger(wb.addWorksheet("Transactions"), rows, state, true);
    const correctionSheet = wb.addWorksheet("Corrections");
    styleSheet(correctionSheet, ["Txn ID", "Original batch number", "Original date", "Account", "Payee", "Gross", "TDS", "Net", "Void reason", "Voided on", "Voided by"]);
    for (const txn of corrections) correctionSheet.addRow([serial(txn.id), state.batches.find(b => b.id === txn.batchId)?.batchNo, new Date(`${txn.txnDate}T00:00:00.000Z`), safeText(state.accounts.find(a => a.id === txn.accountId)?.name), safeText(state.parties.find(p => p.id === txn.partyId)?.name ?? txn.payeeRaw), txn.grossPaise / 100, txn.tdsPaise / 100, txn.netPaise / 100, safeText(txn.voidReason), txn.voidedAt, safeText(state.users.find(u => u.id === txn.voidedBy)?.displayName)]);
    if (!corrections.length) correctionSheet.addRow(["No corrections in this batch"]);
    correctionSheet.getColumn(3).numFmt = "dd-mmm-yyyy"; [6, 7, 8].forEach(c => { correctionSheet.getColumn(c).numFmt = rupeeFormat; });
    const ledgerMap = wb.addWorksheet("Ledger map"); styleSheet(ledgerMap, ["Type", "Name", "Tally ledger", "Mapping status"]);
    const allRows = [...rows, ...corrections];
    const partyIds = new Set(allRows.map(t => t.partyId)), headIds = new Set(allRows.map(t => t.costHeadId)), accountIds = new Set(allRows.flatMap(t => [t.accountId, t.toAccountId]));
    for (const [kind, entities] of [["Party", state.parties.filter(p => partyIds.has(p.id))], ["Cost head", state.costHeads.filter(c => headIds.has(c.id))], ["Account", state.accounts.filter(a => accountIds.has(a.id))]] as const) for (const entity of entities) ledgerMap.addRow([kind, safeText(entity.name), safeText(entity.tallyLedger), entity.tallyLedger ? "Mapped" : "to be mapped"]);
    const buffer = await toBuffer(wb);
    const [batch] = await db.insert(caBatches).values({ batchNo, periodFrom: input.periodFrom, periodTo: input.periodTo, siteId: input.siteId ?? null, accountId: input.accountId ?? null, status: "OPEN", fileSha256: hash(buffer), fileBase64: buffer.toString("base64"), rowCount: rows.length, correctionCount: corrections.length, grossPaise: safeSum(rows.map(t => t.grossPaise)), createdBy: actor.id }).returning();
    if (rows.length) await db.update(txns).set({ batchId: batch.id, booksStatus: "IN_EXPORT_BATCH", updatedAt: now() }).where(inArray(txns.id, rows.map(t => t.id)));
    if (corrections.length) await db.update(txns).set({ reversalBatchId: batch.id, updatedAt: now() }).where(inArray(txns.id, corrections.map(t => t.id)));
    await recordAudit(db, "ca_batch", batch.id, "EXPORT", actor, undefined, { batchNo, rowCount: rows.length, correctionCount: corrections.length, fileSha256: batch.fileSha256 });
    return batch;
  });
}

export async function confirmBatch(id: number, actor: Actor): Promise<void> {
  await withWrite(actor, async db => {
    const [batch] = await db.select().from(caBatches).where(eq(caBatches.id, id)).for("update");
    if (!batch || batch.status !== "OPEN") throw new Error("Only an open batch can be confirmed.");
    await db.update(caBatches).set({ status: "CONFIRMED", confirmedAt: now(), confirmedBy: actor.id, updatedAt: now() }).where(eq(caBatches.id, id));
    await db.update(txns).set({ booksStatus: "CONFIRMED_BY_CA", updatedAt: now() }).where(eq(txns.batchId, id));
    await recordAudit(db, "ca_batch", id, "CONFIRM", actor, { status: batch.status }, { status: "CONFIRMED" });
  });
}

export async function voidBatch(id: number, reason: string, actor: Actor): Promise<void> {
  if (!text(reason)) throw new Error("A reason is required to void a batch.");
  await withWrite(actor, async db => {
    const [batch] = await db.select().from(caBatches).where(eq(caBatches.id, id)).for("update");
    if (!batch || batch.status !== "OPEN") throw new Error("Only an open batch can be voided. Confirmed batches are permanent.");
    await db.update(caBatches).set({ status: "VOID", voidReason: text(reason), updatedAt: now() }).where(eq(caBatches.id, id));
    await db.update(txns).set({ batchId: null, booksStatus: "CLASSIFIED", updatedAt: now() }).where(eq(txns.batchId, id));
    await db.update(txns).set({ reversalBatchId: null, updatedAt: now() }).where(eq(txns.reversalBatchId, id));
    await recordAudit(db, "ca_batch", id, "VOID", actor, { status: batch.status }, { status: "VOID" }, reason);
  });
}

export async function downloadBatch(id: number): Promise<Buffer> {
  const [batch] = await getDb().select().from(caBatches).where(eq(caBatches.id, id));
  if (!batch?.fileBase64) throw new Error("Export file not found.");
  const buffer = Buffer.from(batch.fileBase64, "base64");
  if (hash(buffer) !== batch.fileSha256) throw new Error("The stored export failed its integrity check. Contact the administrator.");
  return buffer;
}
