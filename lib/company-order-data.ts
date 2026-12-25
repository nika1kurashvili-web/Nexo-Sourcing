import "server-only";
import { fetchAllIn } from "@/lib/db-rows";
import { COST_DEFAULTS, COST_FIELDS, SHIPPING_METHODS, computeCost, settingKey, type CostSettings } from "@/lib/landed-cost";

// Staff-only helpers for the company order pages (they use the service client and signed links).

// First ready photo of each product, as the photo's permanent staff-only address (see app/api/photos).
export async function photoUrlsFor(db: any, productIds: (string | null | undefined)[]) {
  const urls = new Map<string, string>();
  const ids = Array.from(new Set(productIds.filter((value): value is string => !!value)));
  if (!ids.length) return urls;
  const { data: photos } = await fetchAllIn(ids, chunk => db.from("sourcing_product_images").select("id,product_id")
    .eq("ready", true).in("product_id", chunk).order("created_at").order("id"));
  for (const photo of photos) if (!urls.has(photo.product_id)) urls.set(photo.product_id, `/api/photos/${photo.id}`);
  return urls;
}

// Landed cost per piece in GEL for each product (same numbers as the Products page), plus the land-transport rates.
export async function loadCosts(db: any, productIds: (string | null | undefined)[]) {
  const ids = Array.from(new Set(productIds.filter((value): value is string => !!value)));
  const [products, settingsResult] = await Promise.all([
    ids.length
      ? fetchAllIn(ids, chunk => db.from("sourcing_products").select("id,price,currency,shipping_method,qty_in_box,weight_kg,box_length_cm,box_width_cm,box_height_cm").in("id", chunk).order("id"))
      : Promise.resolve({ data: [] as any[] }),
    db.from("sourcing_settings").select("key,value")
  ]);
  const settings: CostSettings = { land: { ...COST_DEFAULTS.land }, air: { ...COST_DEFAULTS.air } };
  const stored = new Map<string, number>((settingsResult.data ?? []).map((row: any) => [row.key as string, Number(row.value)]));
  for (const method of SHIPPING_METHODS) for (const field of COST_FIELDS) {
    const value = stored.get(settingKey(method.value, field.key));
    if (value !== undefined && Number.isFinite(value)) settings[method.value][field.key] = value;
  }
  const costOf = new Map<string, number | null>();
  const costReason = new Map<string, string>();
  for (const row of products.data ?? []) {
    const result = computeCost(row, settings);
    costOf.set(row.id as string, result.ok ? result.total : null);
    if (!result.ok) costReason.set(row.id as string, result.reason);
  }
  return { costOf, costReason, rates: { usd_gel: settings.land.usd_gel, cny_per_gel: settings.land.cny_per_gel } };
}
