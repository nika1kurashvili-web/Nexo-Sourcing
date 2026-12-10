import Link from "next/link";
import { redirect } from "next/navigation";
import { requireSourcingAccess } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { BUCKET } from "@/lib/supplier-portal";
import { UUID_PATTERN } from "@/lib/catalog-validation";
import { decryptShareToken, catalogLinkUrl } from "@/lib/share-link-crypto";
import { decideSubmissionAction, deleteProductAction, deleteProductImageAction, moveProductSupplierAction } from "@/app/product-actions";
import { ProductEditor } from "@/components/ProductEditor";
import { ProductEditModal } from "@/components/ProductEditModal";
import { CatalogLinkControls } from "@/components/CatalogLinkControls";
import { ConfirmButton } from "@/components/ConfirmButton";
import { saveCostSettingsAction } from "@/app/cost-actions";
import { COST_DEFAULTS, COST_FIELDS, SHIPPING_METHODS, computeCost, settingKey, type CostSettings } from "@/lib/landed-cost";
import { ProductExcel } from "@/components/ProductExcel";
import { BulkPhotoUpload } from "@/components/BulkPhotoUpload";
import { ProductCompanies } from "@/components/ProductCompanies";

const PAGE_SIZE = 48;

export const dynamic = "force-dynamic";

const COMPARE_FIELDS: [string, string][] = [
  ["name", "Name"], ["description", "Description"], ["specifications", "Specifications"], ["price", "Price"],
  ["currency", "Currency"], ["moq", "MOQ"], ["lead_time_days", "Lead time (days)"],
  ["box_length_cm", "Box length (cm)"], ["box_width_cm", "Box width (cm)"], ["box_height_cm", "Box height (cm)"],
  ["weight_kg", "Weight (kg)"], ["qty_in_box", "Quantity in box"]
];

function number(value: unknown) {
  return Number(value).toLocaleString("en-GB", { maximumFractionDigits: 4 });
}

function same(a: unknown, b: unknown) {
  const empty = (value: unknown) => value === null || value === undefined || value === "";
  if (empty(a) || empty(b)) return empty(a) && empty(b);
  if (typeof a === "number" || typeof b === "number") return Number(a) === Number(b);
  return String(a).trim() === String(b).trim();
}

function show(value: unknown) {
  if (value === null || value === undefined || value === "") return "—";
  return typeof value === "number" ? number(value) : String(value);
}

function Specs({ product, settings }: { product: any; settings: CostSettings }) {
  const cost = computeCost(product, settings);
  const box = [product.box_length_cm, product.box_width_cm, product.box_height_cm];
  return (
    <dl className="spec-list">
      <dt>Code</dt><dd>{product.sku ?? "—"}</dd>
      <dt>Price</dt><dd>{product.price != null ? `${product.currency} ${number(product.price)}` : "—"}</dd>
      <dt>MOQ</dt><dd>{product.moq != null ? number(product.moq) : "—"}</dd>
      <dt>Lead time</dt><dd>{product.lead_time_days != null ? `${product.lead_time_days} days` : "—"}</dd>
      <dt>Box (L×W×H)</dt><dd>{box.some(value => value != null) ? `${box.map(value => (value != null ? number(value) : "?")).join(" × ")} cm` : "—"}</dd>
      <dt>Weight</dt><dd>{product.weight_kg != null ? `${number(product.weight_kg)} kg` : "—"}</dd>
      <dt>Qty in box</dt><dd>{product.qty_in_box != null ? number(product.qty_in_box) : "—"}</dd>
      {/* Staff only: this page is never shown to suppliers. */}
      <dt className="cost-row">Shipping</dt><dd className="cost-row">{product.shipping_method === "air" ? "✈ Air" : "🚚 Land"}</dd>
      <dt className="cost-row">Cost (GEL)</dt>
      <dd className="cost-row">{cost.ok
        ? <span title={`Price ${cost.price.toFixed(2)} + transport ${cost.transport.toFixed(2)} (${cost.method}, by ${cost.basis}) + customs ${cost.customs.toFixed(2)}`}>
            <strong>₾ {cost.total.toFixed(2)}</strong>
            <span className="small muted" style={{ display: "block" }}>{cost.price.toFixed(2)} + {cost.transport.toFixed(2)} ({cost.basis === "volume" ? "m³" : "kg"}) + {cost.customs.toFixed(2)}</span>
          </span>
        : <span className="muted small">{cost.reason}</span>}</dd>
    </dl>
  );
}

function Photos({ images, urls, removable }: { images: any[]; urls: Record<string, string>; removable: boolean }) {
  const first = images.find(image => urls[image.id]);
  return (
    <div className="stack" style={{ gap: 8 }}>
      {first ? <a href={urls[first.id]} target="_blank" rel="noopener noreferrer"><img className="product-photo" src={urls[first.id]} alt="Product photo" loading="lazy" /></a>
        : <div className="product-photo-empty">No photo</div>}
      {images.length > 0 && (
        <div className="product-thumbs">
          {images.filter(image => urls[image.id]).map(image => (
            <div className="product-thumb" key={image.id}>
              <a href={urls[image.id]} target="_blank" rel="noopener noreferrer" title={image.approved ? "Photo" : "Photo waiting for approval"}>
                <img src={urls[image.id]} alt="Product thumbnail" loading="lazy" style={image.approved ? undefined : { outline: "2px solid #efd9a7" }} />
              </a>
              {removable && (
                <form action={deleteProductImageAction}>
                  <input type="hidden" name="imageId" value={image.id} />
                  <ConfirmButton message="Remove this photo?" className="thumb-remove">×</ConfirmButton>
                </form>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function DecisionForms({ kind, id, approveLabel, rejectLabel }: { kind: "product" | "change"; id: string; approveLabel: string; rejectLabel: string }) {
  return (
    <div className="product-actions">
      <form action={decideSubmissionAction}>
        <input type="hidden" name="kind" value={kind} /><input type="hidden" name="id" value={id} /><input type="hidden" name="decision" value="approve" />
        <button className="btn" type="submit">{approveLabel}</button>
      </form>
      <form action={decideSubmissionAction}>
        <input type="hidden" name="kind" value={kind} /><input type="hidden" name="id" value={id} /><input type="hidden" name="decision" value="reject" />
        <ConfirmButton message="Are you sure? This cannot be undone." className="btn danger">{rejectLabel}</ConfirmButton>
      </form>
    </div>
  );
}

export default async function ProductsPage({ searchParams }: {
  searchParams: Promise<{ supplier?: string; status?: string; q?: string; page?: string; company?: string; cost_error?: string; company_error?: string }>;
}) {
  const params = await searchParams;
  await requireSourcingAccess();

  if (!process.env.SUPABASE_SERVICE_ROLE_KEY) {
    return (
      <>
        <div className="page-head"><div><h1>Products</h1></div></div>
        <div className="notice">The product catalog needs SUPABASE_SERVICE_ROLE_KEY on the server. Add it in Vercel and redeploy.</div>
      </>
    );
  }

  const db: any = createAdminClient();
  const settingsPromise = db.from("sourcing_settings").select("key,value");
  const supplierFilter = params.supplier && UUID_PATTERN.test(params.supplier) ? params.supplier : "";
  const companyFilter = params.company && UUID_PATTERN.test(params.company) ? params.company : "";
  const statusFilter = params.status === "approved" || params.status === "pending" ? params.status : "";
  const search = (params.q ?? "").replace(/[%_,()*\\]/g, " ").trim().slice(0, 80);

  const page = Math.max(1, Math.min(1000, parseInt(params.page ?? "1", 10) || 1));
  // With a company filter the products are joined to the companies they are marked for (inner join: only matches are kept).
  let productQuery = db.from("sourcing_products").select(companyFilter ? "*, sourcing_suppliers(name), sourcing_company_products!inner(company_id)" : "*, sourcing_suppliers(name)", { count: "exact" })
    .order("created_at", { ascending: false }).range((page - 1) * PAGE_SIZE, page * PAGE_SIZE - 1);
  if (supplierFilter) productQuery = productQuery.eq("supplier_id", supplierFilter);
  if (statusFilter) productQuery = productQuery.eq("status", statusFilter);
  if (companyFilter) productQuery = productQuery.eq("sourcing_company_products.company_id", companyFilter);
  if (search) productQuery = productQuery.or(`name.ilike.%${search}%,sku.ilike.%${search}%`);

  // Approvals are loaded in full (not filtered or paged) on the first page, so nothing can hide from you.
  // Later pages skip them: they are the heaviest queries and are not shown there anyway.
  const noRows = { data: [] as any[], error: null };
  const [suppliersResult, productsResult, changesResult, linksResult, pendingResult, companiesResult] = await Promise.all([
    db.from("sourcing_suppliers").select("id,name").order("name"),
    productQuery,
    page === 1 ? db.from("sourcing_product_changes").select("id,product_id,kind,payload,created_at, sourcing_products(*, sourcing_suppliers(name))").eq("status", "pending").order("created_at").limit(200) : noRows,
    db.from("sourcing_catalog_links").select("id,supplier_id,token_encrypted").eq("active", true),
    page === 1 ? db.from("sourcing_products").select("*, sourcing_suppliers(name)").eq("status", "pending").order("created_at").limit(200) : noRows,
    db.from("sourcing_companies").select("id,name").order("name")
  ]);

  if (productsResult.error?.code === "PGRST103") redirect("/products"); // page number beyond the last page
  const setupMissing = !!(productsResult.error || changesResult.error || linksResult.error || pendingResult.error);
  if (setupMissing) {
    return (
      <>
        <div className="page-head"><div><h1>Products</h1></div></div>
        <div className="notice">The product catalog is not set up yet. Run supabase/migrations/20261007_product_catalog.sql, 20261008_catalog_qty_in_box.sql and 20261010_orders_and_sku.sql (in this order, skipping any already run) in the Supabase SQL Editor, then reload this page.</div>
      </>
    );
  }

  const suppliers: any[] = suppliersResult.data ?? [];
  const allProducts: any[] = productsResult.data ?? [];
  const totalProducts: number = productsResult.count ?? allProducts.length;
  const pendingProducts: any[] = pendingResult.data ?? [];
  const changes: any[] = (changesResult.data ?? []).filter((change: any) => change.sourcing_products);
  const productById = new Map<string, any>();
  for (const change of changes) productById.set(change.product_id, change.sourcing_products);
  const changeByProduct = new Map<string, any>(changes.map(change => [change.product_id, change]));

  const ids = Array.from(new Set<string>([...allProducts, ...pendingProducts, ...changes.map(change => change.sourcing_products)].map(product => product.id as string)));
  // Photos and company marks for these products, fetched together.
  const [imageResult, assignedResult] = await Promise.all([
    ids.length ? db.from("sourcing_product_images").select("id,product_id,object_path,approved").eq("ready", true).in("product_id", ids).order("created_at") : Promise.resolve({ data: [] }),
    allProducts.length ? db.from("sourcing_company_products").select("product_id,company_id,sell_price,currency").in("product_id", allProducts.map(product => product.id)) : Promise.resolve({ data: [], error: null })
  ]);
  const images: any[] = imageResult.data ?? [];
  const settingsResult = await settingsPromise;
  const costSettings: CostSettings = { land: { ...COST_DEFAULTS.land }, air: { ...COST_DEFAULTS.air } };
  const stored = new Map<string, number>((settingsResult.data ?? []).map((row: any) => [row.key as string, Number(row.value)]));
  for (const method of SHIPPING_METHODS) for (const field of COST_FIELDS) {
    const value = stored.get(settingKey(method.value, field.key));
    if (value !== undefined && Number.isFinite(value)) costSettings[method.value][field.key] = value;
  }
  const costTableMissing = !!settingsResult.error;

  const urls: Record<string, string> = {};
  if (images.length) {
    const { data: signed } = await db.storage.from(BUCKET).createSignedUrls(images.map(image => image.object_path), 3600);
    images.forEach((image, index) => { if (signed?.[index]?.signedUrl) urls[image.id] = signed[index].signedUrl; });
  }
  const imagesOf = (productId: string) => images.filter(image => image.product_id === productId);

  const linkBySupplier = new Map<string, { id: string; url: string | null }>();
  for (const link of linksResult.data ?? []) {
    const token = decryptShareToken(link.token_encrypted);
    linkBySupplier.set(link.supplier_id, { id: link.id, url: token ? catalogLinkUrl(token) : null });
  }

  const visible = allProducts;
  // Which companies see each product (Nexo only). A missing table just hides this editor.
  const companyPortalReady = !companiesResult.error && !assignedResult.error;
  const companyList: any[] = companiesResult.data ?? [];
  const assignedByProduct = new Map<string, any[]>();
  for (const row of (assignedResult.data ?? []) as any[]) assignedByProduct.set(row.product_id, [...(assignedByProduct.get(row.product_id) ?? []), row]);
  const pageCount = Math.max(1, Math.ceil(totalProducts / PAGE_SIZE));
  const pageHref = (target: number) => {
    const query = new URLSearchParams();
    if (supplierFilter) query.set("supplier", supplierFilter);
    if (statusFilter) query.set("status", statusFilter);
    if (companyFilter) query.set("company", companyFilter);
    if (search) query.set("q", params.q ?? "");
    if (target > 1) query.set("page", String(target));
    const text = query.toString();
    return text ? `/products?${text}` : "/products";
  };
  const waiting = pendingProducts.length + changes.length;

  return (
    <>
      <div className="page-head">
        <div><h1>Products</h1><div className="muted">Supplier catalog: what each supplier offers, with photos and full details</div></div>
      </div>

      {params.company_error && <div className="notice">{params.company_error}</div>}
      <form method="get" className="card filter-bar">
        <label>Supplier
          <select name="supplier" defaultValue={supplierFilter}>
            <option value="">All suppliers</option>
            {suppliers.map(supplier => <option key={supplier.id} value={supplier.id}>{supplier.name}</option>)}
          </select>
        </label>
        {companyPortalReady && companyList.length > 0 && (
          <label>Company
            <select name="company" defaultValue={companyFilter}>
              <option value="">All companies</option>
              {companyList.map(company => <option key={company.id} value={company.id}>{company.name}</option>)}
            </select>
          </label>
        )}
        <label>Status
          <select name="status" defaultValue={statusFilter}>
            <option value="">All</option><option value="approved">Approved</option><option value="pending">Waiting for approval</option>
          </select>
        </label>
        <label>Search by name or code<input name="q" defaultValue={params.q ?? ""} placeholder="Name or code" /></label>
        <div className="filter-actions"><button className="btn" type="submit">Filter</button><Link className="btn secondary" href="/products">Reset</Link></div>
      </form>

      {waiting > 0 && (
        <section style={{ marginBottom: 20 }}>
          <h2 style={{ marginBottom: 12 }}>Waiting for your confirmation ({waiting})</h2>
          {pendingProducts.map(product => (
            <div className="approval-card" key={product.id}>
              <div className="badges"><span className="badge warning">New product from supplier</span><span className="badge">{product.sourcing_suppliers?.name ?? "Supplier"}</span></div>
              <div className="product-title">{product.name}</div>
              <Photos images={imagesOf(product.id)} urls={urls} removable={false} />
              <Specs product={product} settings={costSettings} />
              {product.description && <p className="product-text">{product.description}</p>}
              {product.specifications && <p className="product-text">{product.specifications}</p>}
              <DecisionForms kind="product" id={product.id} approveLabel="Approve product" rejectLabel="Reject & delete" />
            </div>
          ))}
          {changes.map(change => {
            const product = productById.get(change.product_id);
            const pendingPhotos = imagesOf(product.id).filter(image => !image.approved);
            return (
              <div className="approval-card" key={change.id}>
                <div className="badges">
                  <span className="badge warning">{change.kind === "delete" ? "Deletion requested" : "Edit requested"}</span>
                  <span className="badge">{product.sourcing_suppliers?.name ?? "Supplier"}</span>
                </div>
                <div className="product-title">{product.name}</div>
                {change.kind === "delete" ? (
                  <p className="small muted" style={{ margin: 0 }}>The supplier asked to remove this product. It stays in the catalog unless you approve.</p>
                ) : (
                  <div className="table-wrap">
                    <table className="diff-table">
                      <thead><tr><th>Field</th><th>Current</th><th>Requested</th></tr></thead>
                      <tbody>
                        {COMPARE_FIELDS.filter(([key]) => !same(product[key], change.payload?.[key])).map(([key, label]) => (
                          <tr key={key}><td>{label}</td><td className="diff-old">{show(product[key])}</td><td className="diff-new">{show(change.payload?.[key])}</td></tr>
                        ))}
                        {COMPARE_FIELDS.every(([key]) => same(product[key], change.payload?.[key])) && (
                          <tr><td colSpan={3} className="muted">No field values changed{pendingPhotos.length ? "; new photos only" : ""}.</td></tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                )}
                {pendingPhotos.length > 0 && <>
                  <div className="small muted">New photos from the supplier ({pendingPhotos.length}):</div>
                  <Photos images={pendingPhotos} urls={urls} removable={false} />
                </>}
                <DecisionForms kind="change" id={change.id}
                  approveLabel={change.kind === "delete" ? "Approve deletion" : "Approve changes"}
                  rejectLabel={change.kind === "delete" ? "Keep product" : "Reject changes"} />
              </div>
            );
          })}
        </section>
      )}

      <details className="card" style={{ marginBottom: 14 }}>
        <summary>+ New Product</summary>
        <ProductEditor mode="create" suppliers={suppliers} defaultSupplierId={supplierFilter} />
      </details>

      <details className="card" style={{ marginBottom: 14 }} open={!!params.cost_error}>
        <summary>Cost formula numbers (only you see them)</summary>
        {params.cost_error && <div className="notice" style={{ marginTop: 10 }}>{params.cost_error}</div>}
        {costTableMissing && <div className="notice" style={{ marginTop: 10 }}>Default numbers are used. To change them, run supabase/migrations/20261013_cost_settings.sql and 20261014_shipping_method.sql in the Supabase SQL Editor.</div>}
        <p className="small muted">Each product has a Shipping method (Land or Air, chosen in the product editor); its cost uses that method's numbers. Cost per piece in GEL = price (CNY: price × coefficient ÷ rate, USD: price × coefficient × rate) + transport (the larger of volume and weight) + customs on (price + transport). The product cards show it under "Qty in box".</p>
        <form action={saveCostSettingsAction} style={{ marginTop: 10 }}>
          <div className="form-grid two">
            {SHIPPING_METHODS.map(method => (
              <fieldset key={method.value} className="cost-set">
                <legend>{method.value === "air" ? "✈ " : "🚚 "}{method.label}</legend>
                <div className="form-grid">
                  {COST_FIELDS.map(field => (
                    <label key={field.key}>{field.label}
                      <input name={`${method.value}__${field.key}`} defaultValue={String(costSettings[method.value][field.key])} inputMode="decimal" required />
                    </label>
                  ))}
                </div>
              </fieldset>
            ))}
          </div>
          <div style={{ marginTop: 12 }}><button className="btn" type="submit">Save numbers</button></div>
        </form>
      </details>

      <details className="card" style={{ marginBottom: 14 }}>
        <summary>Excel and bulk photos</summary>
        <div className="stack" style={{ marginTop: 12 }}>
          <ProductExcel suppliers={suppliers} defaultSupplierId={supplierFilter} />
          <hr />
          <BulkPhotoUpload suppliers={suppliers} defaultSupplierId={supplierFilter} />
        </div>
      </details>

      <details className="card" style={{ marginBottom: 18 }}>
        <summary>Supplier catalog links ({linkBySupplier.size} active)</summary>
        <p className="small muted">Give a supplier its link so it can add products and request changes. Suppliers only ever see their own products.</p>
        <div className="stack">
          {suppliers.map(supplier => <CatalogLinkControls key={supplier.id} supplier={supplier} link={linkBySupplier.get(supplier.id) ?? null} />)}
          {suppliers.length === 0 && <div className="muted">Add a supplier first.</div>}
        </div>
      </details>

      <div className="small muted" style={{ marginBottom: 10 }}>{totalProducts} product{totalProducts === 1 ? "" : "s"} · page {Math.min(page, pageCount)} of {pageCount}</div>
      {visible.length === 0 ? <div className="card empty">No products found.</div> : (
        <div className="product-grid">
          {visible.map(product => {
            const change = changeByProduct.get(product.id);
            const productImages = imagesOf(product.id);
            return (
              <div className="product-card" key={product.id}>
                <Photos images={productImages} urls={urls} removable />
                <div className="badges">
                  <span className="badge">{product.sourcing_suppliers?.name ?? "Supplier"}</span>
                  {product.status === "pending" ? <span className="badge warning">Waiting for approval</span> : <span className="badge success">Approved</span>}
                  {change && <span className="badge warning">{change.kind === "delete" ? "Deletion requested" : "Edit requested"}</span>}
                </div>
                <div className="product-title">{product.name}</div>
                <Specs product={product} settings={costSettings} />
                {product.description && <p className="product-text">{product.description}</p>}
                {product.specifications && <p className="product-text muted">{product.specifications}</p>}
                {product.internal_note && <p className="product-text"><strong>Internal:</strong> {product.internal_note}</p>}
                <div className="product-actions">
                  {companyPortalReady && product.status === "approved" && (
                    <details style={{ width: "100%" }}>
                      <summary className="btn secondary" style={{ display: "inline-flex" }}>Companies &amp; sell price ({(assignedByProduct.get(product.id) ?? []).length})</summary>
                      <div style={{ marginTop: 12 }}><ProductCompanies productId={product.id} companies={companyList} assigned={assignedByProduct.get(product.id) ?? []} /></div>
                    </details>
                  )}
                  <ProductEditModal product={product} photoCount={productImages.length} />
                  <details style={{ width: "100%" }}>
                    <summary className="btn secondary" style={{ display: "inline-flex" }}>Supplier</summary>
                    <form action={moveProductSupplierAction.bind(null, product.id)} className="product-actions" style={{ marginTop: 12 }}>
                      <select name="supplier_id" defaultValue={product.supplier_id}>
                        {suppliers.map(supplier => <option key={supplier.id} value={supplier.id}>{supplier.name}</option>)}
                      </select>
                      <button className="btn sm" type="submit">Change supplier</button>
                    </form>
                  </details>
                  <form action={deleteProductAction}>
                    <input type="hidden" name="id" value={product.id} />
                    <ConfirmButton message="Delete this product and its photos permanently?" className="btn danger">Delete</ConfirmButton>
                  </form>
                </div>
              </div>
            );
          })}
        </div>
      )}
      {pageCount > 1 && (
        <div className="product-actions" style={{ justifyContent: "center", margin: "18px 0" }}>
          {page > 1 && <Link className="btn secondary" href={pageHref(page - 1)}>← Previous</Link>}
          <span className="small muted" style={{ alignSelf: "center" }}>Page {Math.min(page, pageCount)} of {pageCount}</span>
          {page < pageCount && <Link className="btn secondary" href={pageHref(page + 1)}>Next →</Link>}
        </div>
      )}
    </>
  );
}
