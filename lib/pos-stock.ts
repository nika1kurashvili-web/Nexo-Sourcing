// Which product codes the POS has in stock right now. Read only: nothing here (or in ordering) ever writes to the POS.
// Only a yes/no leaves this file, never the quantity.
import { fetchAll } from "./db-rows.ts";

export type Availability = "in_stock" | "preorder";

export function codeKey(code: string | null | undefined) {
  return (code ?? "").trim().toLowerCase();
}

// Returns the codes with stock, or null when the POS could not be read (then no label is shown, instead of a wrong one).
export async function posCodesInStock(db: any): Promise<Set<string> | null> {
  const [products, variants] = await Promise.all([
    fetchAll(() => db.from("products").select("id,sku").eq("active", true).gt("stock", 0).order("id")),
    fetchAll(() => db.from("product_variants").select("id,sku,products!inner(sku,active)")
      .eq("active", true).eq("products.active", true).gt("stock", 0).order("id"))
  ]);
  if (products.error || variants.error) {
    console.error("[pos-stock]", (products.error ?? variants.error)?.message);
    return null;
  }
  const codes = new Set<string>();
  const add = (code: string | null | undefined) => { const key = codeKey(code); if (key) codes.add(key); };
  for (const row of products.data) add(row.sku);
  // A variant in stock also counts for its main product's code.
  for (const row of variants.data) { add(row.sku); add(row.products?.sku); }
  return codes;
}

// Not in the POS at all, or in the POS with nothing left: both are pre-order.
export function availabilityOf(sku: string | null, codes: Set<string> | null): Availability | null {
  if (!codes) return null;
  return codes.has(codeKey(sku)) ? "in_stock" : "preorder";
}
