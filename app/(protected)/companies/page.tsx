import { createCompanyAction } from "@/app/actions";
import { requireSourcingAccess } from "@/lib/auth";
import { CompanyEditForm } from "@/components/CompanyEditForm";
import { CompanyAccountControls } from "@/components/CompanyAccountControls";
import { adminDb } from "@/lib/admin-db";
import { companyLinkUrl, decryptShareToken, loginPageUrl } from "@/lib/share-link-crypto";

export default async function CompaniesPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const params = await searchParams;
  const { supabase } = await requireSourcingAccess();
  const { data } = await supabase.from("sourcing_companies").select("*").order("name");
  const companies = data ?? [];

  // Logins and old links (the tables are closed to browser clients, so they are read with the server key).
  const linkByCompany = new Map<string, { id: string; url: string | null }>();
  const accountByCompany = new Map<string, { username: string; active: boolean; lastLogin: string | null }>();
  let loginsMissing = false;
  try {
    const db = adminDb();
    const [{ data: links }, { data: accounts, error }] = await Promise.all([
      db.from("sourcing_company_links").select("id,company_id,token_encrypted").eq("active", true),
      db.from("sourcing_company_accounts").select("company_id,username,active,last_login_at")
    ]);
    if (error) loginsMissing = true;
    for (const account of accounts ?? []) accountByCompany.set(account.company_id, {
      username: account.username, active: account.active,
      lastLogin: account.last_login_at ? new Date(account.last_login_at).toLocaleString("en-GB", { timeZone: "Asia/Tbilisi", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }) : null
    });
    for (const link of links ?? []) {
      const token = decryptShareToken(link.token_encrypted);
      linkByCompany.set(link.company_id, { id: link.id, url: token ? companyLinkUrl(token) : null });
    }
  } catch { loginsMissing = true; }

  return (
    <>
      <div className="page-head"><div><h1>Companies</h1><div className="muted">Client companies</div></div></div>
      {params.error && <div className="notice">Unable to add company.</div>}
      <div className="two-col">
        <div className="card">
          <h2>New Company</h2><hr />
          <form action={createCompanyAction} className="form-grid">
            <label>Company Name *<input name="name" required /></label>
            <label>Contact Person<input name="contact_name" /></label>
            <label>Phone<input name="phone" /></label>
            <label>Email<input name="email" type="email" /></label>
            <label>Notes<textarea name="notes" /></label>
            <button className="btn" type="submit">Add</button>
          </form>
        </div>
        <div className="card">
          <h2>Companies ({companies.length})</h2><hr />
          {companies.length === 0 ? <div className="empty">No companies yet.</div> : (
            <div className="table-wrap"><table>
              <thead><tr><th>Company</th><th>Contact</th><th>Phone</th><th>Email</th><th>Actions</th></tr></thead>
              <tbody>{companies.map((c:any) => <tr key={c.id}>
                <td><strong>{c.name}</strong></td><td>{c.contact_name ?? "—"}</td><td>{c.phone ?? "—"}</td><td>{c.email ?? "—"}</td>
                <td><CompanyEditForm company={{ id: c.id, name: c.name, contact_name: c.contact_name, phone: c.phone, email: c.email, notes: c.notes }} /></td>
              </tr>)}</tbody>
            </table></div>
          )}
        </div>
      </div>
      <div className="card" style={{ marginTop: 14 }}>
        <h2>Company logins ({accountByCompany.size})</h2>
        <p className="small muted">Create a username and password and give them to the company. It signs in at {loginPageUrl()} and sees only the products you marked for it (with your sell price, never the supplier), its own orders and its own payments. If it forgets the password, set a new one here. In Products, open a product's "Companies &amp; sell price" to choose who sees it.</p>
        {loginsMissing ? <div className="notice">Run supabase/migrations/20261022_company_accounts.sql in the Supabase SQL Editor to enable company logins. Old links keep working until then.</div> : (
          <div className="stack">
            {companies.map((company: any) => {
              const account = accountByCompany.get(company.id) ?? null;
              return <CompanyAccountControls key={company.id} company={{ id: company.id, name: company.name }} account={account} oldLink={linkByCompany.get(company.id) ?? null} loginUrl={loginPageUrl()} />;
            })}
            {companies.length === 0 && <div className="muted">Add a company first.</div>}
          </div>
        )}
      </div>
    </>
  );
}
