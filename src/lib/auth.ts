import { createHmac, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { createServerClient } from "@supabase/ssr";
import { eq, sql } from "drizzle-orm";
import { getDb } from "@/db";
import { users, auditLog, type Actor } from "@/db/schema";

const COOKIE = "ledger-session";
function secret() {
  const value = process.env.SESSION_SECRET;
  if (!value || value.length < 32) throw new Error("Set SESSION_SECRET to at least 32 random characters.");
  return value;
}
export function isDemo() { return process.env.DEMO_MODE === "true"; }
export function isSupabase() { return process.env.AUTH_PROVIDER === "supabase"; }
function sign(value: string) { return createHmac("sha256", secret()).update(value).digest("base64url"); }
function actorFrom(user: typeof users.$inferSelect): Actor { return { id: user.id, username: user.username, displayName: user.displayName, role: user.role }; }
export async function supabaseServer() {
  const jar = await cookies();
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) throw new Error("Supabase URL and publishable key are required for hosted sign-in.");
  return createServerClient(url, key, { cookies: { getAll: () => jar.getAll(), setAll: values => { try { values.forEach(({ name, value, options }) => jar.set(name, value, options)); } catch { /* Server components cannot write refresh cookies. Route handlers can. */ } } } });
}
export async function getActor(): Promise<Actor | null> {
  if (isSupabase()) {
    const client = await supabaseServer();
    const { data: { user }, error } = await client.auth.getUser();
    if (error || !user) return null;
    const [profile] = await getDb().select().from(users).where(eq(users.authId, user.id));
    return profile?.active ? actorFrom(profile) : null;
  }
  if (!isDemo()) throw new Error("Configure AUTH_PROVIDER=supabase, or enable DEMO_MODE for local synthetic data.");
  const token = (await cookies()).get(COOKIE)?.value;
  if (!token) return null;
  try {
    const [body, signature] = token.split(".");
    const expected = sign(body);
    if (!signature || signature.length !== expected.length || !timingSafeEqual(Buffer.from(signature), Buffer.from(expected))) return null;
    const payload = JSON.parse(Buffer.from(body, "base64url").toString()) as { id: number; exp: number };
    if (!Number.isInteger(payload.id) || payload.exp < Date.now()) return null;
    const [user] = await getDb().select().from(users).where(eq(users.id, payload.id));
    return user?.active ? actorFrom(user) : null;
  } catch { return null; }
}
export function assertOrigin(request: Request) {
  const origin = request.headers.get("origin");
  const host = request.headers.get("x-forwarded-host") || request.headers.get("host") || new URL(request.url).host;
  const protocol = request.headers.get("x-forwarded-proto") || new URL(request.url).protocol.replace(":", "");
  let valid = false;
  try { const parsed = new URL(origin || ""); valid = parsed.host === host && parsed.protocol === `${protocol}:`; } catch { /* A missing or malformed Origin is rejected. */ }
  if (!valid) throw new Error("403: Your session could not verify this request. Refresh and try again.");
}
export async function requireActor(accountant = false): Promise<Actor> {
  const actor = await getActor();
  if (!actor) throw new Error("401: Sign in to continue.");
  if (accountant && actor.role !== "accountant") throw new Error("403: Only the accountant can change records or use this screen.");
  return actor;
}
export async function login(username: string, password: string): Promise<Actor> {
  if (isSupabase()) {
    const client = await supabaseServer();
    const result = await getDb().transaction(async tx => {
      const [profile] = await tx.select().from(users).where(eq(users.username, username.trim().toLowerCase())).for("update");
      if (!profile?.active || !profile.authId) return { error: "Email or password is incorrect." };
      if (profile.lockedUntil && new Date(profile.lockedUntil).getTime() > Date.now()) return { error: "Account is locked for 15 minutes after five unsuccessful attempts." };
      const { data, error } = await client.auth.signInWithPassword({ email: username.trim().toLowerCase(), password });
      if (error || !data.user || data.user.id !== profile.authId) {
        if (data.user) await client.auth.signOut();
        const count = profile.lockedUntil ? 1 : profile.failedAttempts + 1;
        await tx.update(users).set({ failedAttempts: count, lockedUntil: count >= 5 ? new Date(Date.now() + 15 * 60_000).toISOString() : null }).where(eq(users.id, profile.id));
        await tx.insert(auditLog).values({ entity: "user", entityId: profile.id, action: "LOGIN_FAILED", userId: profile.id });
        return { error: count >= 5 ? "Account is locked for 15 minutes after five unsuccessful attempts." : "Email or password is incorrect." };
      }
      await tx.update(users).set({ failedAttempts: 0, lockedUntil: null, updatedAt: sql`now()` }).where(eq(users.id, profile.id));
      await tx.insert(auditLog).values({ entity: "user", entityId: profile.id, action: "LOGIN", userId: profile.id });
      return { actor: actorFrom(profile) };
    });
    if (result.error) throw new Error(result.error);
    return result.actor!;
  }
  if (!isDemo()) throw new Error("Demo sign-in is disabled. Configure Supabase authentication.");
  const db = getDb();
  const result = await db.transaction(async tx => {
    const [user] = await tx.select().from(users).where(eq(users.username, username.trim().toLowerCase())).for("update");
    if (!user || !user.active) { scryptSync(password, "ledger-dummy-salt", 64); return { error: "Email or password is incorrect." }; }
    if (user.lockedUntil && new Date(user.lockedUntil).getTime() > Date.now()) return { error: "Account is locked for 15 minutes after five unsuccessful attempts." };
    const [salt, hash] = (user.passwordHash || "").split(":");
    const candidate = scryptSync(password, salt || "ledger-dummy-salt", 64);
    const valid = !!hash && hash.length === 128 && timingSafeEqual(candidate, Buffer.from(hash, "hex"));
    if (!valid) {
      const count = user.lockedUntil ? 1 : user.failedAttempts + 1;
      await tx.update(users).set({ failedAttempts: count, lockedUntil: count >= 5 ? new Date(Date.now() + 15 * 60_000).toISOString() : null }).where(eq(users.id, user.id));
      await tx.insert(auditLog).values({ entity: "user", entityId: user.id, action: "LOGIN_FAILED", userId: user.id });
      return { error: count >= 5 ? "Account is locked for 15 minutes after five unsuccessful attempts." : "Email or password is incorrect." };
    }
    await tx.update(users).set({ failedAttempts: 0, lockedUntil: null, updatedAt: sql`now()` }).where(eq(users.id, user.id));
    await tx.insert(auditLog).values({ entity: "user", entityId: user.id, action: "LOGIN", userId: user.id });
    return { actor: actorFrom(user) };
  });
  if (result.error) throw new Error(result.error);
  const actor = result.actor!;
  const body = Buffer.from(JSON.stringify({ id: actor.id, exp: Date.now() + 8 * 60 * 60_000, nonce: randomBytes(16).toString("hex") })).toString("base64url");
  (await cookies()).set(COOKIE, `${body}.${sign(body)}`, { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/", maxAge: 8 * 60 * 60 });
  return actor;
}
export async function logout() {
  if (isSupabase()) await (await supabaseServer()).auth.signOut();
  (await cookies()).delete(COOKIE);
}
