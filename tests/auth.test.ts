import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { and, eq } from "drizzle-orm";
import type { Database } from "@/db";
import * as schema from "@/db/schema";

// Only the remote identity provider and request cookie container are mocked.
// Counters, row locks, transactions and audit records use real PostgreSQL.
const provider = vi.hoisted(() => ({ signIn: vi.fn(), signOut: vi.fn(), getUser: vi.fn() }));
const database = vi.hoisted(() => ({ current: undefined as unknown as Database }));
vi.mock("@/db", () => ({ getDb: () => database.current }));
vi.mock("@supabase/ssr", () => ({ createServerClient: () => ({ auth: { signInWithPassword: provider.signIn, signOut: provider.signOut, getUser: provider.getUser } }) }));
vi.mock("next/headers", () => ({ cookies: async () => ({ getAll: () => [], get: () => undefined, set: () => {}, delete: () => {} }) }));

import { getActor, login } from "@/lib/auth";

let admin: ReturnType<typeof postgres>;
let client: ReturnType<typeof postgres>;
const databaseName = `raam_auth_${randomUUID().replaceAll("-", "")}_test`;

beforeAll(async () => {
  const base = process.env.AUTH_TEST_ADMIN_DATABASE_URL || process.env.DATABASE_URL;
  if (!base) throw new Error("Authentication integration tests require local PostgreSQL DATABASE_URL.");
  if (!/^raam_auth_[a-f0-9]+_test$/.test(databaseName)) throw new Error("Refusing a database without the dedicated authentication-test suffix.");
  admin = postgres(base, { max: 1, prepare: false });
  await admin.unsafe(`create database "${databaseName}"`);
  const target = new URL(base); target.pathname = `/${databaseName}`;
  client = postgres(target.toString(), { max: 4, prepare: false });
  database.current = drizzle(client, { schema });
  await migrate(database.current, { migrationsFolder: resolve(process.cwd(), "drizzle") });
  vi.stubEnv("AUTH_PROVIDER", "supabase");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://synthetic-auth-test.supabase.co");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "synthetic-test-key-never-used-for-network");
});

afterAll(async () => {
  vi.unstubAllEnvs();
  if (client) await client.end();
  if (admin) { await admin.unsafe(`drop database if exists "${databaseName}" with (force)`); await admin.end(); }
});

beforeEach(() => {
  provider.signIn.mockReset(); provider.signOut.mockReset(); provider.getUser.mockReset();
  provider.signOut.mockResolvedValue({ error: null });
});

async function profile(values: Partial<typeof schema.users.$inferInsert> = {}) {
  const identity = randomUUID();
  const [user] = await database.current.insert(schema.users).values({ username: `auth-${identity}@synthetic.test`, authId: identity, displayName: "Synthetic authentication test", role: "accountant", ...values }).returning();
  return user;
}

async function persisted(id: number) {
  return (await database.current.select().from(schema.users).where(eq(schema.users.id, id)))[0];
}

async function audit(id: number, action: string) {
  return database.current.select().from(schema.auditLog).where(and(eq(schema.auditLog.entity, "user"), eq(schema.auditLog.entityId, id), eq(schema.auditLog.action, action)));
}

describe("Supabase hosted-login policy with durable PostgreSQL state", () => {
  it("normalises email, resets prior failures, and commits one successful login audit", async () => {
    const user = await profile({ failedAttempts: 3 });
    provider.signIn.mockResolvedValue({ data: { user: { id: user.authId } }, error: null });
    const actor = await login(`  ${user.username.toUpperCase()}  `, "synthetic-password");
    expect(actor).toMatchObject({ id: user.id, username: user.username, role: "accountant" });
    expect(provider.signIn).toHaveBeenCalledWith({ email: user.username, password: "synthetic-password" });
    expect(await persisted(user.id)).toMatchObject({ failedAttempts: 0, lockedUntil: null });
    expect(await audit(user.id, "LOGIN")).toHaveLength(1);
    expect("passwordHash" in actor).toBe(false);
  });

  it("commits five failed attempts and refuses even a correct password without contacting the provider during lockout", async () => {
    const user = await profile();
    provider.signIn.mockResolvedValue({ data: { user: null }, error: { message: "Synthetic wrong password" } });
    for (let index = 0; index < 5; index++) await expect(login(user.username, "wrong-password")).rejects.toThrow(index === 4 ? "locked" : "incorrect");
    const locked = await persisted(user.id);
    expect(locked.failedAttempts).toBe(5);
    expect(new Date(locked.lockedUntil!).getTime()).toBeGreaterThan(Date.now() + 14 * 60_000);
    expect(await audit(user.id, "LOGIN_FAILED")).toHaveLength(5);
    provider.signIn.mockResolvedValue({ data: { user: { id: user.authId } }, error: null });
    await expect(login(user.username, "correct-password")).rejects.toThrow("locked");
    expect(provider.signIn).toHaveBeenCalledTimes(5);
    expect(await audit(user.id, "LOGIN")).toHaveLength(0);
  });

  it("serialises concurrent failures so retries cannot lose increments", async () => {
    const user = await profile();
    provider.signIn.mockResolvedValue({ data: { user: null }, error: { message: "Synthetic wrong password" } });
    const outcomes = await Promise.allSettled(Array.from({ length: 5 }, () => login(user.username, "wrong-password")));
    expect(outcomes.every(result => result.status === "rejected")).toBe(true);
    expect((await persisted(user.id)).failedAttempts).toBe(5);
    expect(await audit(user.id, "LOGIN_FAILED")).toHaveLength(5);
  });

  it("starts a fresh attempt window after an expired lock and permits a subsequent valid login", async () => {
    const user = await profile({ failedAttempts: 5, lockedUntil: new Date(Date.now() - 60_000).toISOString() });
    provider.signIn.mockResolvedValueOnce({ data: { user: null }, error: { message: "Wrong password" } });
    await expect(login(user.username, "wrong-password")).rejects.toThrow("incorrect");
    expect(await persisted(user.id)).toMatchObject({ failedAttempts: 1, lockedUntil: null });
    provider.signIn.mockResolvedValueOnce({ data: { user: { id: user.authId } }, error: null });
    await expect(login(user.username, "correct-password")).resolves.toMatchObject({ id: user.id });
    expect(await persisted(user.id)).toMatchObject({ failedAttempts: 0, lockedUntil: null });
  });

  it("refuses inactive, unprovisioned and unknown profiles before contacting the identity provider", async () => {
    const inactive = await profile({ active: false });
    const unprovisioned = await profile({ authId: null });
    for (const email of [inactive.username, unprovisioned.username, "unknown@synthetic.test"]) await expect(login(email, "password")).rejects.toThrow("incorrect");
    expect(provider.signIn).not.toHaveBeenCalled();
  });

  it("signs out a mismatched provider identity and records the failed attempt", async () => {
    const user = await profile();
    provider.signIn.mockResolvedValue({ data: { user: { id: randomUUID() } }, error: null });
    await expect(login(user.username, "password")).rejects.toThrow("incorrect");
    expect(provider.signOut).toHaveBeenCalledTimes(1);
    expect((await persisted(user.id)).failedAttempts).toBe(1);
    expect(await audit(user.id, "LOGIN_FAILED")).toHaveLength(1);
  });

  it("resolves the live database role and rejects an inactive hosted session", async () => {
    const user = await profile({ role: "md" });
    provider.getUser.mockResolvedValue({ data: { user: { id: user.authId } }, error: null });
    expect(await getActor()).toMatchObject({ id: user.id, role: "md" });
    await database.current.update(schema.users).set({ active: false }).where(eq(schema.users.id, user.id));
    expect(await getActor()).toBeNull();
  });
});
