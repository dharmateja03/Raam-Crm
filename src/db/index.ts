import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./schema";
const globalDb = globalThis as unknown as { ledgerSql?: ReturnType<typeof postgres> };
export function getSql() {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required. Follow README to connect PostgreSQL.");
  if (!globalDb.ledgerSql) globalDb.ledgerSql = postgres(process.env.DATABASE_URL, { prepare: false, max: 3, idle_timeout: 20, connect_timeout: 10 });
  return globalDb.ledgerSql;
}
export function getDb() { return drizzle(getSql(), { schema }); }
export type Database = ReturnType<typeof getDb>;
export type DbTransaction = Parameters<Parameters<Database["transaction"]>[0]>[0];
