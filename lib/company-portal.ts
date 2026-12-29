import "server-only";
import { redirect } from "next/navigation";
import { createAdminClient } from "@/lib/supabase/admin";
import { fetchAll, fetchAllIn } from "@/lib/db-rows";
import { hideStaffNotes } from "@/lib/company-orders";
import { availabilityOf, posCodesInStock, type Availability } from "@/lib/pos-stock";
import { readCompanySession } from "@/lib/company-session";
import { supplierDenied, supplierJson } from "@/lib/supplier-http";
import { BUCKET, hashToken } from "@/lib/supplier-portal";
import { TOKEN_PATTERN } from "@/lib/supplier-validation";

export const INVALID_COMPANY_LINK = "This link is invalid or no longer active.";
export { BUCKET };

// A signed-in company uses the same pages as an old link, at /company/me instead of /company/<secret>.
export const SIGNED_IN = "me";
class SignedOutError extends Error {}

// What a page does when its data cannot be read: a signed-out company goes to the login page,
// while a temporary fault or a dead link only shows a message.
export function companyPageError(token: string, error: unknown) {
  if (error instanceof SignedOutError) redirect("/login");
  return token === SIGNED_IN ? "The page could not be loaded. Please reload it." : INVALID_COMPANY_LINK;
}

export function companyDenied(error: unknown) {
  if (error instanceof SignedOutError) return supplierJson({ error: "You are signed out. Please sign in again." }, 401);
  return supplierDenied();
}

// Checks the sign-in or the old link on every request (a blocked login or revoked link stops working immediately).
export async function companyScope(token: string) {
  if (token === SIGNED_IN) {
    const db: any = createAdminClient();
    const session = await readCompanySession(db);
    if (!session) throw new SignedOutError();
    return { db, link: { id: null, company_id: session.companyId } };
  }
  if (!TOKEN_PATTERN.test(token)) throw new Error(INVALID_COMPANY_LINK);
  const db: any = createAdminClient();
  const hash = hashToken(token);
  const { data: link, error } = await db.from("sourcing_company_links")
    .select("id,company_id").eq("token_hash", hash).eq("active", true).is("revoked_at", null).maybeSingle();
  if (error || !link) throw new Error(INVALID_COMPANY_LINK);
  return { db, link: link as { id: string | null; company_id: string } };
}

export type CatalogProduct = {
  id: string; sku: string | null; name: string; price: number | null; currency: string; hasPhoto: boolean;
  availability: Availability | null;
};

async function companyName(db: any, companyId: string) {
  const { data, error } = await db.from("sourcing_companies").select("name").eq("id", companyId).single();
  if (error || !data) throw new Error(INVALID_COMPANY_LINK);
  return data.name as string;
}

// Deliberate projection: only name, code, photo and Nexo's sell price. The description and specifications hold the
// supplier's own notes (often in Chinese), so they are never selected, like the supplier, their price and internal fields.
export async function readCompanyCatalog(token: string) {
  const { db, link } = await companyScope(token);
  const [name, result, inStock] = await Promise.all([
    companyName(db, link.company_id),
    fetchAll(() => db.from("sourcing_company_products")
      .select("product_id,sell_price,currency,sourcing_products!inner(id,sku,name,status,sourcing_product_images(id,approved,ready))")
      .eq("company_id", link.company_id).eq("sourcing_products.status", "approved").order("product_id")),
    posCodesInStock(db)
  ]);
  if (result.error) throw new Error(INVALID_COMPANY_LINK);
  const products: CatalogProduct[] = ((result.data ?? []) as any[]).map(row => {
    const product = row.sourcing_products;
    const photos: any[] = product.sourcing_product_images ?? [];
    return {
      id: product.id as string, sku: product.sku as string | null, name: product.name as string,
      price: row.sell_price === null ? null : Number(row.sell_price), currency: row.currency as string,
      hasPhoto: photos.some(photo => photo.approved && photo.ready),
      availability: availabilityOf(product.sku, inStock)
    };
  }).sort((a, b) => a.name.localeCompare(b.name));
  if (link.id) await db.from("sourcing_company_links").update({ last_accessed_at: new Date().toISOString() }).eq("id", link.id).eq("active", true);
  return { companyName: name, products };
}

export async function readCompanyOrders(token: string) {
  const { db, link } = await companyScope(token);
  const payments = ",sourcing_company_payments(id,paid_on,amount,currency,method,note,status,entered_by,created_at)";
  const lines = (prepared: boolean) => `id,order_no,status,note,created_at,sourcing_company_order_items(id,sku,product_id,product_name,quantity,unit_price,currency${prepared ? ",prepared_at" : ""})`;
  const query = (columns: string) => db.from("sourcing_company_orders").select(columns)
    .eq("company_id", link.company_id).order("created_at", { ascending: false }).limit(100);
  const name = await companyName(db, link.company_id);
  // Until the payments / ready-mark migrations have been run, the orders still load (just without those parts).
  let result: any = null;
  for (const columns of [lines(true) + payments, lines(false) + payments, lines(true), lines(false)]) {
    result = await query(columns);
    if (!result.error) break;
  }
  if (result.error) throw new Error(INVALID_COMPANY_LINK);
  const orders = (result.data ?? []) as any[];
  // A line shows a photo only for products that are still marked for this company and have an approved, ready photo
  // (exactly what the image route will serve).
  const ids = Array.from(new Set(orders.flatMap(order => (order.sourcing_company_order_items ?? []).map((item: any) => item.product_id as string | null)).filter((value): value is string => !!value)));
  const withPhoto = new Set<string>();
  if (ids.length) {
    const [assigned, photos] = await Promise.all([
      fetchAllIn(ids, chunk => db.from("sourcing_company_products").select("product_id").eq("company_id", link.company_id).in("product_id", chunk).order("product_id")),
      fetchAllIn(ids, chunk => db.from("sourcing_product_images").select("product_id").eq("ready", true).eq("approved", true).in("product_id", chunk).order("id"))
    ]);
    const allowed = new Set<string>((assigned.data ?? []).map((row: any) => row.product_id as string));
    for (const row of photos.data ?? []) if (allowed.has(row.product_id)) withPhoto.add(row.product_id as string);
  }
  for (const order of orders) for (const item of order.sourcing_company_order_items ?? []) item.has_photo = !!item.product_id && withPhoto.has(item.product_id);
  for (const order of orders) if (order.sourcing_company_payments) order.sourcing_company_payments = hideStaffNotes(order.sourcing_company_payments);
  return { companyName: name, orders };
}

export async function readCompanyProposals(token: string) {
  const { db, link } = await companyScope(token);
  const query = (columns: string) => db.from("sourcing_company_proposals").select(columns)
    .eq("company_id", link.company_id).order("created_at", { ascending: false }).limit(50);
  const [name, first] = await Promise.all([companyName(db, link.company_id), query("id,name,status,created_at,product_id")]);
  // Until the proposal-product migration has been run, the suggestions still load (all of them).
  const result: any = first.error ? await query("id,name,status,created_at") : first;
  if (result.error) throw new Error(INVALID_COMPANY_LINK);
  const rows = (result.data ?? []) as { id: string; name: string; status: string; created_at: string; product_id?: string | null }[];
  // A suggestion leaves this list once the company can see its product under Products (same rule as readCompanyCatalog).
  // One without a visible product stays, because the company would find it nowhere else.
  const ids = rows.flatMap(row => row.status === "handled" && row.product_id ? [row.product_id] : []);
  const visible = new Set<string>();
  if (ids.length) {
    const shown = await db.from("sourcing_company_products").select("product_id,sourcing_products!inner(status)")
      .eq("company_id", link.company_id).eq("sourcing_products.status", "approved").in("product_id", ids);
    for (const row of shown.data ?? []) visible.add(row.product_id as string);
  }
  const proposals = rows.filter(row => !(row.product_id && visible.has(row.product_id)))
    .map(({ id, name, status, created_at }) => ({ id, name, status, created_at }));
  return { companyName: name, proposals };
}
