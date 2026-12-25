import Link from "next/link";
import { companyLogoutAction } from "@/app/company-account-actions";
import { PendingButton } from "@/components/PendingButton";

export function CompanyNav({ token, active, companyName }: { token: string; active: "products" | "orders" | "propose"; companyName: string }) {
  return (
    <>
      <div className="company-head">
        <span className="muted">{companyName}</span>
        {token === "me" && <form action={companyLogoutAction}><PendingButton className="btn secondary sm" pendingText="Signing out…">Sign out</PendingButton></form>}
      </div>
      <nav className="badges" style={{ marginBottom: 16 }} aria-label="Company portal">
        <Link className={active === "products" ? "btn" : "btn secondary"} href={`/company/${token}`}>Products</Link>
        <Link className={active === "orders" ? "btn" : "btn secondary"} href={`/company/${token}/orders`}>My orders</Link>
        <Link className={active === "propose" ? "btn" : "btn secondary"} href={`/company/${token}/propose`}>Suggest a product</Link>
      </nav>
    </>
  );
}
