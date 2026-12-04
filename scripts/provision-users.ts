import { getDb, getSql } from "../src/db";
import { users } from "../src/db/schema";

async function main() {
  const accountantId = process.env.ACCOUNTANT_AUTH_ID;
  const mdId = process.env.MD_AUTH_ID;
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  if (!accountantId || !mdId || !uuid.test(accountantId) || !uuid.test(mdId) || accountantId === mdId) {
    throw new Error("Provide two distinct valid Supabase Auth UUIDs in ACCOUNTANT_AUTH_ID and MD_AUTH_ID.");
  }
  const db = getDb();
  if (process.env.DEMO_MODE !== "true" && (!process.env.ACCOUNTANT_EMAIL || !process.env.MD_EMAIL)) {
    throw new Error("Set ACCOUNTANT_EMAIL and MD_EMAIL explicitly when provisioning a real-data installation.");
  }
  const profiles = [
    { username: (process.env.ACCOUNTANT_EMAIL || "accountant@demo.local").trim().toLowerCase(), displayName: process.env.ACCOUNTANT_NAME || "Accountant", role: "accountant", authId: accountantId },
    { username: (process.env.MD_EMAIL || "md@demo.local").trim().toLowerCase(), displayName: process.env.MD_NAME || "Managing Director", role: "md", authId: mdId },
  ];
  if (profiles[0].username === profiles[1].username) throw new Error("Accountant and MD must have distinct email addresses.");
  await db.transaction(async (t) => {
    for (const profile of profiles) {
      await t.insert(users).values({ ...profile, passwordHash: null }).onConflictDoUpdate({
        target: users.username,
        set: { ...profile, passwordHash: null, active: true, failedAttempts: 0, lockedUntil: null, updatedAt: new Date().toISOString() },
      });
    }
  });
  console.log("Provisioned two Supabase-linked ledger profiles. Financial records preserved.");
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "Profile provisioning failed.");
  process.exitCode = 1;
}).finally(async () => { if (process.env.DATABASE_URL) await getSql().end(); });
