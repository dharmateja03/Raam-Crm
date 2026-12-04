import { randomBytes, scryptSync } from "node:crypto";
import { and, eq, inArray, sql } from "drizzle-orm";
import { STANDARD_COST_HEADS } from "./install";
import { getDb, getSql } from "../src/db";
import { accounts, appSettings, auditLog, costHeads, obligations, parties, sites, txns, users, type Actor } from "../src/db/schema";

const SEED_KEY = "synthetic_seed_v1";
const DEMO_PASSWORD = "DemoLedger123!";
const fixedDate = "2026-12-03";
const normalise = (value: string) => value.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
const paise = (rupees: number) => rupees * 100;

function passwordHash() {
  const salt = randomBytes(16).toString("hex");
  return `${salt}:${scryptSync(DEMO_PASSWORD, salt, 64).toString("hex")}`;
}

async function seed() {
  if (process.env.DEMO_MODE !== "true") {
    throw new Error("Demo seed refused: DEMO_MODE must explicitly be true. No records changed.");
  }
  const db = getDb();
  const provider = process.env.AUTH_PROVIDER || "demo";
  if (provider !== "demo" && provider !== "supabase") throw new Error("AUTH_PROVIDER must be demo or supabase.");
  if (provider === "supabase" && (!process.env.ACCOUNTANT_AUTH_ID || !process.env.MD_AUTH_ID)) {
    throw new Error("Set ACCOUNTANT_AUTH_ID and MD_AUTH_ID to the two Supabase Auth user UUIDs before seeding.");
  }

  let seeded = false;
  let actor: Actor | undefined;
  await db.transaction(async (t) => {
    await t.execute(sql`select pg_advisory_xact_lock(73819541)`);
    const [existing] = await t.select().from(appSettings).where(eq(appSettings.key, SEED_KEY));
    if (existing) {
      const [accountant] = await t.select().from(users).where(eq(users.username, "accountant@demo.local"));
      actor = accountant;
      console.log("Synthetic seed is already present. Existing records and edits preserved.");
      return;
    }

    const existingRows = await t.select({ id: txns.id }).from(txns).limit(1);
    if (existingRows.length) throw new Error("Demo seed refused: transactions already exist without a demo-seed marker. Use a separate empty demo database.");

    const [accountant] = await t.insert(users).values({
      username: "accountant@demo.local", displayName: "Demo Accountant", role: "accountant",
      authId: provider === "supabase" ? process.env.ACCOUNTANT_AUTH_ID : null,
      passwordHash: provider === "demo" ? passwordHash() : null,
    }).onConflictDoUpdate({ target: users.username, set: {
      authId: provider === "supabase" ? process.env.ACCOUNTANT_AUTH_ID : null,
      displayName: "Demo Accountant", role: "accountant", active: true,
      passwordHash: provider === "demo" ? passwordHash() : null,
    } }).returning();
    await t.insert(users).values({
      username: "md@demo.local", displayName: "Demo Director", role: "md",
      authId: provider === "supabase" ? process.env.MD_AUTH_ID : null,
      passwordHash: provider === "demo" ? passwordHash() : null,
    }).onConflictDoUpdate({ target: users.username, set: {
      authId: provider === "supabase" ? process.env.MD_AUTH_ID : null,
      displayName: "Demo Director", role: "md", active: true,
      passwordHash: provider === "demo" ? passwordHash() : null,
    } });
    actor = accountant;

    await t.insert(sites).values([
      { code: "DEMO-A", name: "Demo Heights", type: "DEVELOPMENT", reraFlag: true, aliases: ["DA"] },
      { code: "DEMO-B", name: "Demo Contract Works", type: "CONTRACTING", aliases: ["DB"] },
      { code: "COMPANY", name: "Company", type: "COMPANY" },
    ]).onConflictDoNothing();
    const installedSites = await t.select().from(sites).where(inArray(sites.code, ["DEMO-A", "DEMO-B", "COMPANY"]));
    const siteRows = ["DEMO-A", "DEMO-B", "COMPANY"].map(code => installedSites.find(site => site.code === code)!);
    const [siteA, siteB, company] = siteRows;

    await t.insert(costHeads).values(STANDARD_COST_HEADS.map(([code, name, groupName, reraEligible], i) => ({
      code, name, groupName, reraEligible, sortOrder: i,
    }))).onConflictDoNothing();
    const installedHeads = await t.select().from(costHeads).where(inArray(costHeads.code, STANDARD_COST_HEADS.map(([code]) => code)));
    const headRows = STANDARD_COST_HEADS.map(([code]) => installedHeads.find(head => head.code === code)!);
    const civil = headRows.find((h) => h.code === "CIVIL")!;
    const steel = headRows.find((h) => h.code === "STEEL")!;
    const cement = headRows.find((h) => h.code === "CEMENT")!;
    const plumbing = headRows.find((h) => h.code === "PLUMB")!;

    const vendorNames = ["Aster Masonry", "Birch Steel Supply", "Cedar Cement Co", "Dune Plumbing", "Elm Electrical", "Fern Aggregates", "Grove Concrete", "Harbor Tiles", "Iris Painting", "Juniper Carpentry", "Kite Earthworks", "Linden Services", "Maple Site Supplies", "Northstar Bricks", "Oak Transport", "Pebble Hardware", "Quartz Fabrication", "Riverbend Materials", "Spruce Contractors", "Tamarind Works", "Umber Finishes", "Vale Equipment", "Willow Safety", "Yarrow Construction", "Zinnia Logistics"];
    const vendorRows = await t.insert(parties).values(vendorNames.map((name, i) => ({
      name, nameNorm: normalise(name), kind: i % 4 === 0 ? "CONTRACTOR" : "SUPPLIER",
      aliases: i === 0 ? ["astermasonryworks"] : [], tallyLedger: name, notes: "Invented party for synthetic demonstration.",
    }))).returning();
    const [buyer, client, partner, authority, staff] = await t.insert(parties).values([
      { name: "Demo Home Buyer", nameNorm: "demohomebuyer", kind: "BUYER" },
      { name: "Demo Contract Client", nameNorm: "democontractclient", kind: "CLIENT" },
      { name: "Demo Funding Partner", nameNorm: "demofundingpartner", kind: "PARTNER" },
      { name: "Demo Tax Authority", nameNorm: "demotaxauthority", kind: "AUTHORITY" },
      { name: "Demo Office Team", nameNorm: "demoofficeteam", kind: "STAFF" },
    ]).returning();

    const [current, other, cash, collection, designated, operating] = await t.insert(accounts).values([
      { name: "Demo Current", type: "BANK_CURRENT", openingBalancePaise: paise(1500000), openingDate: "2025-12-01", tallyLedger: "Demo Current Bank" },
      { name: "Demo Other Bank", type: "BANK_OTHER", openingBalancePaise: paise(700000), openingDate: "2025-12-01" },
      { name: "Demo Cash", type: "CASH", openingBalancePaise: paise(300000), openingDate: "2025-12-01", tallyLedger: "Cash" },
      { name: "Demo Collection", type: "BANK_CURRENT", siteId: siteA.id, reraRole: "COLLECTION", openingBalancePaise: 0, openingDate: "2025-12-01" },
      { name: "Demo Designated", type: "BANK_CURRENT", siteId: siteA.id, reraRole: "DESIGNATED", openingBalancePaise: 0, openingDate: "2025-12-01" },
      { name: "Demo Project Operating", type: "BANK_CURRENT", siteId: siteA.id, reraRole: "TRANSACTION", openingBalancePaise: 0, openingDate: "2025-12-01" },
    ]).returning();

    const billRows = await t.insert(obligations).values([
      { kind: "AGREEMENT", siteId: siteA.id, partyId: vendorRows[0].id, costHeadId: civil.id, amountPaise: paise(350000), oblDate: "2026-07-01", reference: "DEMO-AGR-001", description: "Civil work lump-sum agreement" },
      { kind: "BILL", siteId: siteA.id, partyId: vendorRows[1].id, costHeadId: steel.id, amountPaise: paise(180000), oblDate: "2026-07-03", reference: "DEMO-BILL-002", description: "Steel delivery, fully paid" },
      { kind: "BILL", siteId: siteA.id, partyId: vendorRows[2].id, costHeadId: cement.id, amountPaise: paise(120000), oblDate: "2026-08-02", reference: "DEMO-BILL-003", description: "Cement delivery, overpaid by 5,000" },
      { kind: "BILL", siteId: siteB.id, partyId: vendorRows[3].id, costHeadId: plumbing.id, amountPaise: paise(90000), oblDate: "2026-09-01", reference: "DEMO-BILL-004", description: "Plumbing contract, part paid" },
      { kind: "BILL", siteId: siteB.id, partyId: vendorRows[4].id, costHeadId: headRows.find((h) => h.code === "ELEC")!.id, amountPaise: paise(60000), oblDate: "2026-10-01", reference: "DEMO-BILL-005", description: "Electrical work awaiting payment" },
      { kind: "BILL", siteId: siteA.id, partyId: vendorRows[0].id, costHeadId: civil.id, amountPaise: paise(50000), oblDate: "2026-10-15", reference: "DEMO-BILL-006", description: "Deliberate agreement/bill overlap for quality review" },
    ].map((value) => ({ ...value, createdBy: accountant.id }))).returning();

    type NewTxn = typeof txns.$inferInsert;
    const entries: NewTxn[] = [];
    let rng = 42;
    const random = (max: number) => { rng = (Math.imul(rng, 1664525) + 1013904223) >>> 0; return rng % max; };
    const transaction = (value: Partial<NewTxn> & Pick<NewTxn, "kind" | "txnDate" | "accountId" | "grossPaise" | "description">): NewTxn => ({
      tdsPaise: 0, netPaise: value.grossPaise - (value.tdsPaise || 0), source: "MANUAL", booksStatus: "CLASSIFIED", paymentMode: "ONLINE",
      createdBy: accountant.id, updatedBy: accountant.id, ...value,
    });
    for (let i = 0; i < 220; i++) {
      const month = i % 12;
      const date = new Date(Date.UTC(2025, 11 + month, 2 + random(25))).toISOString().slice(0, 10);
      if (i % 10 === 0) {
        const isBuyer = i % 20 === 0;
        const gross = paise(220000 + random(2000) * 100);
        const tds = i % 40 === 0 ? gross / 100 : 0;
        entries.push(transaction({ kind: "RECEIPT", txnDate: date, siteId: isBuyer ? siteA.id : siteB.id, accountId: isBuyer ? collection.id : current.id,
          partyId: isBuyer ? buyer.id : client.id, payeeRaw: isBuyer ? buyer.name : client.name, receiptType: isBuyer ? "BUYER_INSTALMENT" : "CONTRACT_RECEIPT",
          grossPaise: gross, tdsPaise: tds, flatRef: isBuyer ? `D-${101 + random(25)}` : "", voucherNo: `DR-${i + 1}`, description: isBuyer ? "Synthetic buyer instalment" : "Synthetic contract milestone receipt" }));
      } else {
        const vendor = vendorRows[random(vendorRows.length)];
        const head = headRows[3 + random(12)];
        const companyItem = i % 23 === 0;
        const statutory = i % 46 === 0;
        const amount = paise(5000 + random(400) * 100);
        entries.push(transaction({ kind: "PAYMENT", txnDate: date, siteId: companyItem ? company.id : i % 3 === 0 ? siteB.id : siteA.id,
          accountId: i % 17 === 0 ? cash.id : i % 7 === 0 ? other.id : current.id,
          partyId: companyItem ? statutory ? authority.id : staff.id : vendor.id,
          payeeRaw: companyItem ? statutory ? authority.name : staff.name : vendor.name,
          costHeadId: companyItem ? null : head.id, costNature: companyItem ? statutory ? "STATUTORY" : "COMPANY_OVERHEAD" : "SITE_COST",
          grossPaise: amount, voucherNo: i < 5 ? "REPEATED-004" : `DP-${i + 1}`,
          description: companyItem ? statutory ? "Synthetic statutory payment" : "Synthetic office expenses" : `${head.name} for ${i % 3 === 0 ? "DEMO-B" : "DEMO-A"}`,
          remarks: i === 1 || i === 2 || i === 3 ? "Part payment out of 140000; check balance" : "" }));
      }
    }

    const linkedPayments = [
      [0, 100000, 1000, "2026-07-10"], [0, 150000, 1500, "2026-08-10"],
      [1, 180000, 0, "2026-07-12"], [2, 125000, 0, "2026-08-12"], [3, 30000, 300, "2026-09-12"],
    ] as const;
    for (const [billIndex, amount, tds, date] of linkedPayments) {
      const bill = billRows[billIndex];
      entries.push(transaction({ kind: "PAYMENT", txnDate: date, siteId: bill.siteId, partyId: bill.partyId, costHeadId: bill.costHeadId,
        accountId: current.id, obligationId: bill.id, costNature: "SITE_COST", grossPaise: paise(amount), tdsPaise: paise(tds),
        voucherNo: `LINK-${entries.length}`, description: `Payment linked to ${bill.reference}` }));
    }
    for (let i = 0; i < 5; i++) entries.push(transaction({
      kind: "PAYMENT", txnDate: `2026-11-${String(20 + i).padStart(2, "0")}`, siteId: null, accountId: current.id, partyId: vendorRows[10 + i].id,
      payeeRaw: vendorRows[10 + i].name, costHeadId: null, costNature: null, grossPaise: paise(10000 + i * 1500),
      booksStatus: "NOT_CLASSIFIED", description: "Synthetic entry awaiting site and cost classification", voucherNo: `UNC-${i + 1}`,
    }));
    for (let i = 0; i < 3; i++) for (let duplicate = 0; duplicate < 2; duplicate++) entries.push(transaction({
      kind: "PAYMENT", txnDate: `2026-11-${10 + i}`, siteId: siteA.id, accountId: current.id, partyId: vendorRows[15 + i].id,
      payeeRaw: vendorRows[15 + i].name, costHeadId: civil.id, costNature: "SITE_COST", grossPaise: paise(12000 + i * 1000),
      voucherNo: `DUP-${i}-${duplicate}`, description: "Deliberate possible duplicate for review",
    }));
    entries.push(transaction({ kind: "RECEIPT", txnDate: "2026-01-03", siteId: company.id, accountId: current.id, partyId: partner.id,
      receiptType: "PARTNER_FUNDING", grossPaise: paise(3000000), voucherNo: "FUND-001", description: "Synthetic partner funding" }));
    const buyerCollections = entries.filter((entry) => entry.receiptType === "BUYER_INSTALMENT").reduce((total, entry) => total + entry.netPaise, 0);
    const deposited = Number(BigInt(buyerCollections) * 68n / 100n);
    entries.push(transaction({ kind: "TRANSFER", txnDate: "2026-11-27", siteId: null, accountId: collection.id, toAccountId: designated.id,
      grossPaise: deposited, description: "Synthetic deposit to restricted designated account", instrumentRef: "DEMO-SWEEP-001" }));
    entries.push(transaction({ kind: "TRANSFER", txnDate: "2026-11-28", siteId: null, accountId: designated.id, toAccountId: operating.id,
      grossPaise: paise(500000), isReraWithdrawal: true, description: "Synthetic certified project withdrawal", instrumentRef: "DEMO-WITHDRAW-001" }));
    entries.push(transaction({ kind: "TRANSFER", txnDate: "2026-10-10", siteId: null, accountId: current.id, toAccountId: cash.id,
      grossPaise: paise(200000), description: "Cash withdrawal from company bank", instrumentRef: "DEMO-CASH-001" }));
    entries.push(transaction({ kind: "RECEIPT", txnDate: "2026-11-29", siteId: siteA.id, accountId: current.id, partyId: vendorRows[6].id,
      receiptType: "VENDOR_REFUND", costHeadId: headRows.find((head) => head.code === "RMC")!.id,
      grossPaise: paise(5000), voucherNo: "REFUND-001", description: "Synthetic supplier refund on direct material payment" }));
    entries.push(transaction({ kind: "PAYMENT", txnDate: "2026-11-29", siteId: company.id, accountId: current.id, partyId: partner.id,
      costNature: "FINANCING", grossPaise: paise(100000), voucherNo: "FIN-001", description: "Synthetic partner capital repayment" }));
    while (entries.length < 250) entries.push(transaction({ kind: "PAYMENT", txnDate: "2026-11-30", siteId: siteB.id, accountId: current.id,
      partyId: vendorRows[entries.length % vendorRows.length].id, costHeadId: headRows[15].id, costNature: "SITE_COST",
      grossPaise: paise(5000 + entries.length * 10), voucherNo: `TAIL-${entries.length}`, description: "Synthetic site running expense" }));

    const inserted = await t.insert(txns).values(entries).returning({ id: txns.id });
    await t.insert(appSettings).values([
      { key: SEED_KEY, value: { seed: 42, version: 1, fixedDate, transactions: inserted.length, synthetic: true } },
      { key: "future_date_days", value: 7 },
      { key: "fuzzy_min_score", value: "0.80" },
      { key: "nature_keywords", value: { PF: "STATUTORY", "income tax": "STATUTORY", TDS: "STATUTORY", loan: "FINANCING", salary: "COMPANY_OVERHEAD", rent: "COMPANY_OVERHEAD" } },
    ]).onConflictDoNothing();
    await t.insert(auditLog).values({ entity: "demo_seed", entityId: 1, action: "CREATE", userId: accountant.id,
      newValue: JSON.stringify({ seed: 42, transactionCount: inserted.length, sites: siteRows.length, vendors: vendorRows.length }), reason: "Synthetic demonstration dataset; not company records" });
    seeded = true;
    console.log(`Seeded ${inserted.length} synthetic transactions, ${billRows.length} obligations, ${siteRows.length} sites and ${vendorRows.length} vendors.`);
  });

  // Use the real export service to create genuine immutable batch files; never fake locks or files.
  if (actor && process.env.SEED_BATCHES !== "false") {
    const [{ caBatches }, { createBatch, confirmBatch }, { voidTransaction, saveTransaction }] = await Promise.all([
      import("../src/db/schema"), import("../src/services/workbooks"), import("../src/services/ledger"),
    ]);
    const [existingBatch] = await db.select({ id: caBatches.id }).from(caBatches).limit(1);
    if (!existingBatch) {
      const confirmed = await createBatch({ periodFrom: "2025-12-01", periodTo: "2026-01-31" }, actor);
      await confirmBatch(confirmed.id, actor);
      const [corrected] = await db.select().from(txns).where(and(eq(txns.batchId, confirmed.id), eq(txns.kind, "PAYMENT"))).limit(1);
      if (corrected) {
        await voidTransaction(corrected.id, "Synthetic correction: original amount entered incorrectly", actor);
        await saveTransaction({ ...corrected, id: undefined, batchId: null, reversalBatchId: null, status: "ACTIVE", booksStatus: "CLASSIFIED", voidReason: null, voidedAt: null, voidedBy: null, grossPaise: Number(BigInt(corrected.grossPaise) / 10n), tdsPaise: 0,
          voucherNo: "DEMO-CORRECTED-001", txnDate: "2026-11-30", description: "Corrected synthetic payment, awaiting next CA export" }, actor);
      }
      // This batch is created before the correction period; it includes the pending correction by design.
      // To retain one pending correction, create the open batch before voiding another confirmed row.
      await createBatch({ periodFrom: "2026-02-01", periodTo: "2026-03-31" }, actor);
      const [secondCorrection] = await db.select().from(txns).where(and(eq(txns.batchId, confirmed.id), eq(txns.status, "ACTIVE"), eq(txns.kind, "PAYMENT"))).limit(1);
      if (secondCorrection) await voidTransaction(secondCorrection.id, "Synthetic pending correction for the next CA handover", actor);
      console.log("Created genuine confirmed and open CA batches, plus one correction awaiting handover.");
    }
  }
  if (seeded && provider === "demo") console.log("Local demo sign-in: accountant@demo.local or md@demo.local, password DemoLedger123!");
}

seed().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "Demo seeding failed.");
  process.exitCode = 1;
}).finally(async () => { if (process.env.DATABASE_URL) await getSql().end(); });
