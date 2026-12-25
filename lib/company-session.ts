import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { cookies, headers } from "next/headers";
import { createAdminClient } from "@/lib/supabase/admin";
import { MAX_PASSWORD, USERNAME_PATTERN, verifyPassword } from "@/lib/company-password";
import { TOKEN_PATTERN } from "@/lib/supplier-validation";

// Company logins are separate from staff logins on purpose: staff use Supabase Auth, which is shared with the
// orders and POS apps, and a company must never get an identity there.
const COOKIE = "nexo_company";
const SESSION_DAYS = 30;
const WINDOW_MINUTES = 15;
const MAX_PER_USERNAME = 10;
const MAX_PER_ADDRESS = 40;

const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");

// The company this browser is signed in for, or null. Throws when the database cannot be read,
// so a temporary fault is never mistaken for a sign-out.
export async function readCompanySession(db: any = createAdminClient()): Promise<{ accountId: string; companyId: string } | null> {
  const token = (await cookies()).get(COOKIE)?.value ?? "";
  if (!TOKEN_PATTERN.test(token)) return null;
  const { data, error } = await db.from("sourcing_company_sessions")
    .select("account_id,sourcing_company_accounts!inner(company_id,active)")
    .eq("token_hash", sha256(token)).gt("expires_at", new Date().toISOString())
    .eq("sourcing_company_accounts.active", true).maybeSingle();
  if (error) throw new Error("Unable to check the sign-in.");
  return data ? { accountId: data.account_id, companyId: data.sourcing_company_accounts.company_id } : null;
}

export async function startCompanySession(db: any, accountId: string, hours = SESSION_DAYS * 24) {
  const token = randomBytes(32).toString("hex");
  const expires = new Date(Date.now() + hours * 3_600_000);
  await db.from("sourcing_company_sessions").delete().lt("expires_at", new Date().toISOString());
  const { error } = await db.from("sourcing_company_sessions")
    .insert({ account_id: accountId, token_hash: sha256(token), expires_at: expires.toISOString() });
  if (error) throw new Error("Unable to sign in.");
  (await cookies()).set(COOKIE, token, { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/", expires });
}

export async function endCompanySession() {
  const store = await cookies();
  const token = store.get(COOKIE)?.value ?? "";
  if (TOKEN_PATTERN.test(token)) await (createAdminClient() as any).from("sourcing_company_sessions").delete().eq("token_hash", sha256(token));
  store.delete(COOKIE);
}

export async function signInCompany(username: string, password: string): Promise<"ok" | "invalid" | "busy" | "failed"> {
  if (!USERNAME_PATTERN.test(username) || !password || password.length > MAX_PASSWORD) return "invalid";
  const db: any = createAdminClient();
  const list = await headers();
  const address = list.get("x-real-ip") ?? list.get("x-forwarded-for")?.split(",")[0].trim() ?? "unknown";
  const ipHash = sha256(address);

  // The attempt is written before it is counted, so many parallel guesses cannot slip under the limit.
  const attempts = () => db.from("sourcing_company_login_attempts");
  const { error: logError } = await attempts().insert({ username, ip_hash: ipHash });
  if (logError) return "failed";
  const since = new Date(Date.now() - WINDOW_MINUTES * 60_000).toISOString();
  const [byName, byAddress] = await Promise.all([
    attempts().select("id", { count: "exact", head: true }).eq("username", username).gte("created_at", since),
    attempts().select("id", { count: "exact", head: true }).eq("ip_hash", ipHash).gte("created_at", since)
  ]);
  if (byName.error || byAddress.error) return "failed";
  if ((byName.count ?? 0) > MAX_PER_USERNAME || (byAddress.count ?? 0) > MAX_PER_ADDRESS) return "busy";

  const { data: account, error } = await db.from("sourcing_company_accounts")
    .select("id,company_id,password_hash,active").eq("username", username).maybeSingle();
  if (error) return "failed";
  const correct = await verifyPassword(password, account?.password_hash);
  if (!account || !correct || !account.active) return "invalid";

  try { await startCompanySession(db, account.id); } catch { return "failed"; }
  const now = new Date().toISOString();
  await Promise.all([
    db.from("sourcing_company_accounts").update({ last_login_at: now }).eq("id", account.id),
    // The company has its login now, so its old open link stops working.
    db.from("sourcing_company_links").update({ active: false, revoked_at: now }).eq("company_id", account.company_id).eq("active", true),
    attempts().delete().eq("username", username),
    attempts().delete().lt("created_at", new Date(Date.now() - 86_400_000).toISOString())
  ]);
  return "ok";
}
