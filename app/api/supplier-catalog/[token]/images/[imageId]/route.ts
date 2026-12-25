import { catalogScope } from "@/lib/catalog-portal";
import { UUID_PATTERN } from "@/lib/catalog-validation";
import { photoResponse } from "@/lib/product-photo";
import { supplierDenied } from "@/lib/supplier-http";

export const dynamic = "force-dynamic";

// Streams a product photo after checking the link and the supplier scope. The supplier's own browser may keep it.
// Signed Storage URLs are never exposed to the supplier.
export async function GET(request: Request, { params }: { params: Promise<{ token: string; imageId: string }> }) {
  try {
    const { token, imageId } = await params;
    if (!UUID_PATTERN.test(imageId)) return supplierDenied();
    const { db, link } = await catalogScope(token);
    const { data: image, error } = await db.from("sourcing_product_images").select("object_path,mime_type")
      .eq("id", imageId).eq("supplier_id", link.supplier_id).eq("ready", true).maybeSingle();
    if (error || !image) return supplierDenied();
    const thumb = new URL(request.url).searchParams.get("size") === "thumb";
    return (await photoResponse(db, image, { thumb, maxAge: 7 * 86_400 })) ?? supplierDenied();
  } catch {
    return supplierDenied();
  }
}
