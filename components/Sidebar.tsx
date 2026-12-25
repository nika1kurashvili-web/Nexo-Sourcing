import Link from "next/link";
import { logoutAction } from "@/app/actions";
import { LinkPending } from "@/components/LinkPending";

export function Sidebar({ email }: { email: string }) {
  return (
    <aside className="sidebar">
      <div className="brand">Nexo Sourcing<small>Simple sourcing CRM</small></div>
      <nav className="nav">
        <Link href="/companies">Companies<LinkPending /></Link>
        <Link href="/suppliers">Suppliers<LinkPending /></Link>
        <Link href="/products">Products<LinkPending /></Link>
        <Link href="/orders">Orders<LinkPending /></Link>
        <Link href="/company-orders">Company orders<LinkPending /></Link>
      </nav>
      <div className="sidebar-bottom">
        <div className="user-email">{email}</div>
        <form action={logoutAction}><button className="btn secondary full" type="submit">Sign Out</button></form>
      </div>
    </aside>
  );
}
