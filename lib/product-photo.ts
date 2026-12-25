import "server-only";
import sharp from "sharp";
import { BUCKET } from "@/lib/supplier-portal";
import { IMAGE_TYPES } from "@/lib/supplier-validation";
import { thumbPath } from "@/lib/photo-paths";

const THUMB_WIDTH = 480; // twice the width of a product card, so it stays sharp on phones

// Sends a private product photo to a reader the caller has already checked.
// thumb: a small WebP copy, made once on first use and kept next to the original.
export async function photoResponse(db: any, image: { object_path: string; mime_type: string }, options: { thumb: boolean; maxAge: number }) {
  if (!(IMAGE_TYPES as readonly string[]).includes(image.mime_type)) return null;
  const storage = db.storage.from(BUCKET);
  const send = (body: ArrayBuffer | Uint8Array, type: string) => new Response(body as BodyInit, {
    headers: {
      "Content-Type": type, "Content-Disposition": "inline",
      // A photo never changes under the same id, so the browser may keep it. "private": no shared cache stores it.
      "Cache-Control": `private, max-age=${options.maxAge}, immutable`,
      "Referrer-Policy": "no-referrer", "X-Content-Type-Options": "nosniff", "X-Robots-Tag": "noindex, nofollow, noarchive"
    }
  });

  if (options.thumb) {
    const { data: ready } = await storage.download(thumbPath(image.object_path));
    if (ready) return send(await ready.arrayBuffer(), "image/webp");
  }
  const { data: original, error } = await storage.download(image.object_path);
  if (error || !original) return null;
  const bytes = await original.arrayBuffer();
  if (options.thumb) {
    try {
      const small = new Uint8Array(await sharp(Buffer.from(bytes)).rotate().resize({ width: THUMB_WIDTH, height: THUMB_WIDTH, fit: "inside", withoutEnlargement: true }).webp({ quality: 76 }).toBuffer());
      // Best effort: if the copy cannot be stored it is simply made again next time.
      await storage.upload(thumbPath(image.object_path), small, { contentType: "image/webp", upsert: true }).catch(() => undefined);
      return send(small, "image/webp");
    } catch { /* not readable by the resizer: send the original */ }
  }
  return send(bytes, image.mime_type);
}
