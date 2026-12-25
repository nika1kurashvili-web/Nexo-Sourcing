import { loginAction } from "@/app/actions";
import { createClient } from "@/lib/supabase/server";
import { redirect } from "next/navigation";
import { readCompanySession } from "@/lib/company-session";
import { PendingButton } from "@/components/PendingButton";

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const params = await searchParams;
  const supabase = await createClient();
  const { data } = await supabase.auth.getUser();
  if (data.user) {
    const { data: access } = await supabase.from("sourcing_users").select("user_id").eq("user_id", data.user.id).eq("active", true).maybeSingle();
    if (access) redirect("/dashboard");
  }
  // The login page must open even when the company tables cannot be read.
  if (await readCompanySession().catch(() => null)) redirect("/company/me");
  const message = params.error === "no-access"
    ? "This account does not have access to Nexo Sourcing."
    : params.error === "busy" ? "Too many attempts. Please wait 15 minutes and try again."
    : params.error === "failed" ? "Unable to sign in right now. Please try again."
    : params.error ? "Incorrect username, email or password." : null;

  return (
    <main className="login-wrap">
      <div className="login-card">
        <h1>Nexo Sourcing</h1>
        <p className="muted">Sign in to your account</p>
        {message && <div className="notice">{message}</div>}
        <form action={loginAction} className="form-grid">
          <label>Username or email<input name="login" type="text" required autoComplete="username" autoCapitalize="none" autoCorrect="off" spellCheck={false} /></label>
          <label>Password<input name="password" type="password" required autoComplete="current-password" /></label>
          <PendingButton className="btn full" pendingText="Signing in…">Sign In</PendingButton>
        </form>
      </div>
    </main>
  );
}
