"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireSourcingAccess } from "@/lib/auth";
import { adminDb } from "@/lib/admin-db";
import { UUID_PATTERN } from "@/lib/catalog-validation";
import { hashPassword, MAX_PASSWORD, MIN_PASSWORD, normalizeUsername, USERNAME_PATTERN } from "@/lib/company-password";
import { endCompanySession, startCompanySession } from "@/lib/company-session";

export type AccountResult = { error?: string; username?: string };

const USERNAME_HELP = "The username needs 3 to 40 characters: small Latin letters, numbers, dot, dash or underscore.";

// Creates the company's login, or changes it. An empty password keeps the current one.
export async function saveCompanyAccountAction(companyId: string, rawUsername: string, password: string): Promise<AccountResult> {
  const { user } = await requireSourcingAccess();
  if (!UUID_PATTERN.test(companyId)) return { error: "Invalid company." };
  const username = normalizeUsername(rawUsername);
  if (!USERNAME_PATTERN.test(username)) return { error: USERNAME_HELP };
  if (typeof password !== "string" || password.length > MAX_PASSWORD) return { error: "The password is too long." };
  if (password && password.length < MIN_PASSWORD) return { error: `The password needs at least ${MIN_PASSWORD} characters.` };
  try {
    const db = adminDb();
    const { data: existing, error: readError } = await db.from("sourcing_company_accounts").select("id").eq("company_id", companyId).maybeSingle();
    if (readError) return { error: "Run supabase/migrations/20261022_company_accounts.sql in the Supabase SQL Editor first." };
    if (!existing && !password) return { error: "Enter a password." };
    const values: Record<string, unknown> = { username, updated_at: new Date().toISOString() };
    if (password) values.password_hash = await hashPassword(password);
    const { error } = existing
      ? await db.from("sourcing_company_accounts").update(values).eq("id", existing.id)
      : await db.from("sourcing_company_accounts").insert({ ...values, company_id: companyId, created_by: user.id });
    if (error) return { error: error.code === "23505" ? "This username is already used. Choose another one." : "Unable to save the login. Please try again." };
    // A new password signs the company out everywhere.
    if (existing && password) {
      const { error: sessionError } = await db.from("sourcing_company_sessions").delete().eq("account_id", existing.id);
      if (sessionError) return { error: "The password was changed, but browsers that are already signed in could not be signed out. Save it again." };
    }
    if (password) await db.from("sourcing_company_login_attempts").delete().eq("username", username);
    revalidatePath("/companies");
    return { username };
  } catch {
    return { error: "Unable to save the login. Please try again." };
  }
}

// Blocking also turns off an old open link, otherwise the company would still get in.
export async function setCompanyAccountActiveAction(companyId: string, active: boolean): Promise<AccountResult> {
  await requireSourcingAccess();
  if (!UUID_PATTERN.test(companyId) || typeof active !== "boolean") return { error: "Invalid company." };
  try {
    const db = adminDb();
    const now = new Date().toISOString();
    const { data: account, error } = await db.from("sourcing_company_accounts").update({ active, updated_at: now }).eq("company_id", companyId).select("id").maybeSingle();
    if (error || !account) return { error: "Unable to change the access. Please try again." };
    if (!active) {
      const [sessions, links] = await Promise.all([
        db.from("sourcing_company_sessions").delete().eq("account_id", account.id),
        db.from("sourcing_company_links").update({ active: false, revoked_at: now }).eq("company_id", companyId).eq("active", true)
      ]);
      if (sessions.error || links.error) return { error: "The login is blocked, but the old link could not be turned off. Please try again." };
    }
    revalidatePath("/companies");
    return {};
  } catch {
    return { error: "Unable to change the access. Please try again." };
  }
}

// Lets staff see exactly what the company sees, without its password. The company's old link stays as it is.
export async function openAsCompanyAction(companyId: string) {
  await requireSourcingAccess();
  if (!UUID_PATTERN.test(companyId)) redirect("/companies");
  const db = adminDb();
  const { data: account } = await db.from("sourcing_company_accounts").select("id").eq("company_id", companyId).eq("active", true).maybeSingle();
  if (!account) redirect("/companies");
  await startCompanySession(db, account.id, 2);
  redirect("/company/me");
}

export async function companyLogoutAction() {
  await endCompanySession();
  redirect("/login");
}
