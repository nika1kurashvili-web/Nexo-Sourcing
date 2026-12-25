import { companyScope } from "@/lib/company-portal";
import { UUID_PATTERN } from "@/lib/catalog-validation";
import { photoResponse } from "@/lib/product-photo";
import { supplierDenied } from "@/lib/supplier-http";

export const dynamic = "force-dynamic";

// First approved photo of a product, only if Nexo marked the product for this company.
export async function GET(_request: Request, { params }: { params: Promise<{ token: string; productId: string }> }) {
  try {
    const { token, productId } = await params;
    if (!UUID_PATTERN.test(productId)) return supplierDenied();
    const { db, link } = await companyScope(token);
    const { data: assigned } = await db.from("sourcing_company_products").select("product_id,sourcing_products!inner(status)")
      .eq("company_id", link.company_id).eq("product_id", productId).eq("sourcing_products.status", "approved").maybeSingle();
    if (!assigned) return supplierDenied();
    const { data: image } = await db.from("sourcing_product_images").select("object_path,mime_type")
      .eq("product_id", productId).eq("ready", true).eq("approved", true).order("created_at").limit(1).maybeSingle();
    if (!image) return supplierDenied();
    // The address belongs to the product, not to one photo, so it is only kept for an hour.
    return (await photoResponse(db, image, { thumb: true, maxAge: 3600 })) ?? supplierDenied();
  } catch {
    return supplierDenied();
  }
}
