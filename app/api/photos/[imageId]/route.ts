import { requireSourcingAccess } from "@/lib/auth";
import { adminDb } from "@/lib/admin-db";
import { UUID_PATTERN } from "@/lib/catalog-validation";
import { photoResponse } from "@/lib/product-photo";

export const dynamic = "force-dynamic";

// Staff only. A permanent address per photo (unlike signed links, which change on every page load),
// so the browser can keep photos instead of downloading them again each time. ?size=thumb: the small copy.
export async function GET(request: Request, { params }: { params: Promise<{ imageId: string }> }) {
  await requireSourcingAccess();
  const { imageId } = await params;
  const missing = () => new Response("Not found", { status: 404, headers: { "Cache-Control": "no-store" } });
  if (!UUID_PATTERN.test(imageId)) return missing();
  const db = adminDb();
  const { data: image } = await db.from("sourcing_product_images").select("object_path,mime_type").eq("id", imageId).eq("ready", true).maybeSingle();
  if (!image) return missing();
  const thumb = new URL(request.url).searchParams.get("size") === "thumb";
  return (await photoResponse(db, image, { thumb, maxAge: 30 * 86_400 })) ?? missing();
}
