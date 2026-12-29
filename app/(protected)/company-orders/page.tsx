import { requireSourcingAccess } from "@/lib/auth";
import { adminDb } from "@/lib/admin-db";
import { BUCKET } from "@/lib/supplier-portal";
import { lineProfit, lineTotals, paymentMethodLabel, paymentSummary, profitSummary, sortPayments } from "@/lib/company-orders";
import { loadCosts, photoUrlsFor } from "@/lib/company-order-data";
import { balanceTone } from "@/lib/orders";
import Link from "next/link";
import { PendingButton } from "@/components/PendingButton";
import { approveProposalAction, createCompanyOrderAction, saveDebtSyncAction, setCompanyOrderStatusById, setProposalHandledById } from "@/app/company-actions";

export const dynamic = "force-dynamic";

const fmt = (value: number) => value.toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const STATUS: Record<string, { label: string; badge: string }> = {
  new: { label: "New", badge: "warning" }, accepted: { label: "Accepted", badge: "success" }, cancelled: { label: "Cancelled", badge: "danger" }
};
const when = (value: string) => new Date(value).toLocaleString("en-GB", { timeZone: "Asia/Tbilisi", dateStyle: "medium", timeStyle: "short" });

export default async function CompanyOrdersPage({ searchParams }: { searchParams: Promise<{ error?: string; ok?: string }> }) {
  const { error: pageError, ok: pageOk } = await searchParams;
  await requireSourcingAccess();
  const db = adminDb();
  const itemColumns = (prepared: boolean) => `sourcing_company_order_items(id,sku,product_id,product_name,quantity,unit_price,currency${prepared ? ",prepared_at" : ""})`;
  const orderColumns = (prepared: boolean, payments: boolean) =>
    `id,order_no,status,note,created_at,sourcing_companies(name),${itemColumns(prepared)}${payments ? ",sourcing_company_payments(id,paid_on,amount,currency,method,note,status,entered_by,created_at)" : ""}`;
  const loadOrders = (prepared: boolean, payments: boolean) => db.from("sourcing_company_orders").select(orderColumns(prepared, payments))
    .order("created_at", { ascending: false }).limit(200);
  const loadProposals = (withProduct: boolean) => db.from("sourcing_company_proposals")
    .select(`id,name,description,link,quantity,status,created_at,${withProduct ? "product_id,sourcing_products(sku)," : ""}sourcing_companies(name),sourcing_company_proposal_images(id,object_path)`)
    .order("created_at", { ascending: false }).limit(200);
  const [companiesResult, firstOrdersResult, firstProposalsResult, suppliersResult, syncResult] = await Promise.all([
    db.from("sourcing_companies").select("id,name").order("name"),
    loadOrders(true, true),
    loadProposals(true),
    db.from("sourcing_suppliers").select("id,name").order("name"),
    db.from("sourcing_debt_sync").select("fire_url,fire_token,last_ok_at,last_error").maybeSingle()
  ]);
  // Missing until the debt-sync migration has been run. The token itself is never sent to the browser.
  const sync: any = syncResult.data;
  // Until the proposal-product migration has been run, the suggestions still load (just without the product link).
  const proposalsResult: any = firstProposalsResult.error ? await loadProposals(false) : firstProposalsResult;
  const suppliers: any[] = suppliersResult.data ?? [];
  // Until the payments / ready-mark migrations have been run, the orders still load (just without those parts).
  let ordersResult: any = firstOrdersResult;
  for (const [prepared, payments] of [[false, true], [true, false], [false, false]] as [boolean, boolean][]) {
    if (!ordersResult.error) break;
    ordersResult = await loadOrders(prepared, payments);
  }
  if (ordersResult.error || proposalsResult.error) {
    return (
      <>
        <div className="page-head"><div><h1>Company orders</h1></div></div>
        <div className="notice">The company portal is not set up yet. Run supabase/migrations/20261017_company_portal.sql in the Supabase SQL Editor, then reload this page.</div>
      </>
    );
  }
  const companies: any[] = companiesResult.data ?? [];
  const orders: any[] = ordersResult.data ?? [];
  const proposals: any[] = proposalsResult.data ?? [];

  const photoPaths = proposals.flatMap(proposal => (proposal.sourcing_company_proposal_images ?? []).map((image: any) => image.object_path as string));
  const urlByPath = new Map<string, string>();
  if (photoPaths.length) {
    const { data: signed } = await db.storage.from(BUCKET).createSignedUrls(photoPaths, 3600);
    photoPaths.forEach((path, index) => { if (signed?.[index]?.signedUrl) urlByPath.set(path, signed[index].signedUrl); });
  }
  const allProductIds = orders.flatMap(order => (order.sourcing_company_order_items ?? []).map((item: any) => item.product_id as string | null));
  const [photoUrl, { costOf, costReason, rates }] = await Promise.all([photoUrlsFor(db, allProductIds), loadCosts(db, allProductIds)]);
  const newOrders = orders.filter(order => order.status === "new").length;
  // "Handled" only closes a suggestion (Approve is what creates the product), so handled ones move to a fold instead of disappearing.
  const openProposals = proposals.filter(proposal => proposal.status !== "handled");
  const handledProposals = proposals.filter(proposal => proposal.status === "handled");
  const handledWithoutProduct = handledProposals.filter(proposal => !proposal.product_id).length;
  const newProposals = openProposals.length;
  const paymentsToConfirm = orders.reduce((sum, order) => sum + (order.sourcing_company_payments ?? []).filter((payment: any) => payment.status === "pending").length, 0);

  const proposalCard = (proposal: any) => {
    const photos: any[] = proposal.sourcing_company_proposal_images ?? [];
    return (
      <div className="card" key={proposal.id}>
        <div className="badges">
          <span className="badge">{proposal.sourcing_companies?.name ?? "Company"}</span>
          <span className={`badge ${proposal.status === "handled" ? "success" : "warning"}`}>{proposal.status === "handled" ? "Handled" : "New"}</span>
          {proposal.status === "handled" && !proposal.product_id && <span className="badge warning">Not in Products</span>}
          <span className="small muted">{when(proposal.created_at)}</span>
        </div>
        <div className="product-title" style={{ marginTop: 8 }}>{proposal.name}{proposal.quantity ? <span className="muted small"> · wants {Number(proposal.quantity).toLocaleString("en-GB")} pcs</span> : null}</div>
        {proposal.description && <p className="product-text" style={{ whiteSpace: "pre-wrap" }}>{proposal.description}</p>}
        {proposal.link && <p className="small"><a href={proposal.link} target="_blank" rel="noopener noreferrer nofollow">{proposal.link}</a></p>}
        {photos.length > 0 && <div className="badges">{photos.map(photo => urlByPath.get(photo.object_path)
          ? <a key={photo.id} href={urlByPath.get(photo.object_path)} target="_blank" rel="noopener noreferrer"><img className="order-thumb" loading="lazy" src={urlByPath.get(photo.object_path)} alt={proposal.name} /></a> : null)}</div>}
        {proposal.product_id ? (
          <p className="small" style={{ marginTop: 10 }}>
            <span className="badge success">✓ In Products</span>{" "}
            <Link href={`/products?q=${encodeURIComponent(proposal.sourcing_products?.sku ?? "")}`}>{proposal.sourcing_products?.sku ?? "Open Products"}</Link>
          </p>
        ) : (
          <form action={approveProposalAction.bind(null, proposal.id)} className="product-actions" style={{ marginTop: 10 }}>
            <select name="supplier_id" defaultValue="" aria-label="Supplier">
              <option value="">No supplier (choose later)</option>
              {suppliers.map(supplier => <option key={supplier.id} value={supplier.id}>{supplier.name}</option>)}
            </select>
            <PendingButton className="btn sm" pendingText="Adding… (copying photos)">Approve → add to Products</PendingButton>
          </form>
        )}
        <div className="product-actions" style={{ marginTop: 10 }}>
          <form action={setProposalHandledById.bind(null, proposal.id, proposal.status !== "handled")}>
            <button className="btn secondary sm" type="submit">{proposal.status === "handled" ? "Mark as new" : "Mark as handled"}</button>
          </form>
        </div>
      </div>
    );
  };

  return (
    <>
      <div className="page-head">
        <div><h1>Company orders</h1><div className="muted">Orders and product suggestions sent by your companies</div></div>
        <div className="badges">
          <span className={`badge ${newOrders ? "warning" : ""}`}>{newOrders} new order{newOrders === 1 ? "" : "s"}</span>
          <span className={`badge ${newProposals ? "warning" : ""}`}>{newProposals} new suggestion{newProposals === 1 ? "" : "s"}</span>
          <span className={`badge ${paymentsToConfirm ? "warning" : ""}`}>{paymentsToConfirm} payment{paymentsToConfirm === 1 ? "" : "s"} to confirm</span>
        </div>
      </div>

      {pageError && <div className="notice">{pageError}</div>}
      {pageOk && <div className="notice success">{pageOk}</div>}
      <details className="card" style={{ marginBottom: 14 }}>
        <summary>+ New order for a company</summary>
        <form action={createCompanyOrderAction} className="form-grid" style={{ marginTop: 12 }}>
          <label>Company *
            <select name="company_id" required defaultValue="">
              <option value="" disabled>Select a company</option>
              {companies.map(company => <option key={company.id} value={company.id}>{company.name}</option>)}
            </select>
          </label>
          <label>Note (optional)<input name="note" maxLength={2000} /></label>
          <div><button className="btn" type="submit">Create and add products</button></div>
        </form>
      </details>

      <h2>Orders ({orders.length})</h2>
      {orders.length === 0 ? <div className="card empty" style={{ marginBottom: 20 }}>No orders from companies yet.</div> : (
        <div className="stack" style={{ marginBottom: 24 }}>
          {orders.map(order => {
            const items: any[] = order.sourcing_company_order_items ?? [];
            const totals = lineTotals(items.map(item => ({ quantity: Number(item.quantity), unit_price: item.unit_price === null ? null : Number(item.unit_price), currency: item.currency })));
            const status = STATUS[order.status] ?? STATUS.new;
            const orderPayments: any[] = sortPayments(order.sourcing_company_payments);
            const summary = paymentSummary(items.map(item => ({ quantity: Number(item.quantity), unit_price: item.unit_price === null ? null : Number(item.unit_price), currency: item.currency })), orderPayments);
            const readyCount = items.filter(item => item.prepared_at).length;
            const profit = profitSummary(items.map(item => ({ quantity: Number(item.quantity), unit_price: item.unit_price === null ? null : Number(item.unit_price), currency: item.currency, costGel: item.product_id ? costOf.get(item.product_id) : null })), rates);
            const toConfirm = orderPayments.filter(payment => payment.status === "pending").length;
            return (
              <details className="card order-fold" key={order.id} open={order.status === "new"}>
                <summary className="order-fold-head">
                  <span className="order-fold-title"><strong>{order.order_no} · {order.sourcing_companies?.name ?? "Company"}</strong>
                    <span className="muted small">{when(order.created_at)} · {items.length} product{items.length === 1 ? "" : "s"} · {totals.totalQuantity.toLocaleString("en-GB")} pcs</span></span>
                  <span className="order-fold-end">
                    <strong>{totals.byCurrency.map(item => `${item.currency} ${fmt(item.total)}`).join(" + ") || "—"}</strong>
                    <span className={`badge ${status.badge}`}>{status.label}</span>
                    {items.length > 0 && <span className={`badge ${readyCount === items.length ? "success" : ""}`}>{readyCount === items.length ? "✓ All ready" : `${readyCount} of ${items.length} ready`}</span>}
                    {profit.counted > 0 && <span className={`badge ${profit.profit >= 0 ? "success" : "danger"}`} title="Sell price minus landed cost, in GEL">Profit GEL {fmt(profit.profit)}</span>}
                    {summary.filter(row => row.paid > 0).map(row => <span key={`paid-${row.currency}`} className="badge success">Paid {row.currency} {fmt(row.paid)}</span>)}
                    {summary.map(row => {
                      const tone = balanceTone(row);
                      return <span key={row.currency} className={`balance-pill ${tone}`}>{tone === "paid" ? `✓ ${row.currency} paid` : tone === "over" ? `▲ ${row.currency} ${fmt(Math.abs(row.balance))} over` : `${row.currency} ${fmt(row.balance)} to pay`}</span>;
                    })}
                    {toConfirm > 0 && <span className="badge warning">{toConfirm} payment{toConfirm === 1 ? "" : "s"} to confirm</span>}
                  </span>
                </summary>
                <div className="order-fold-payments">
                  <h3>Payments</h3>
                  {orderPayments.length === 0 ? <div className="muted small">No payments recorded.</div> : (
                    <div className="table-wrap order-table"><table>
                      <thead><tr><th>Date</th><th>Amount</th><th>How</th><th>Note</th><th>Recorded by</th><th>Status</th></tr></thead>
                      <tbody>{orderPayments.map(payment => (
                        <tr key={payment.id}>
                          <td>{payment.paid_on}</td>
                          <td className="num">{payment.currency} {fmt(Number(payment.amount))}</td>
                          <td>{paymentMethodLabel(payment.method)}</td>
                          <td>{payment.note ?? "—"}</td>
                          <td>{payment.entered_by === "company" ? "Company" : "You"}</td>
                          <td><span className={`badge ${payment.status === "confirmed" ? "success" : "warning"}`}>{payment.status === "confirmed" ? "Confirmed" : "Waiting for you"}</span></td>
                        </tr>
                      ))}</tbody>
                    </table></div>
                  )}
                  {summary.map(row => (
                    <p className="small" key={row.currency}>{row.currency}: total {fmt(row.total)} − paid {fmt(row.paid)} = <strong>{fmt(row.balance)} left</strong>{row.pending ? <span className="muted"> · {fmt(row.pending)} waiting for confirmation</span> : null}</p>
                  ))}
                </div>
                <div className="table-wrap order-table"><table>
                  <thead><tr><th></th><th>Code</th><th>Product</th><th>Quantity</th><th>Sell price</th><th>Total</th><th>Profit (GEL)</th><th>Ready</th></tr></thead>
                  <tbody>{items.map(item => (
                    <tr key={item.id}>
                      <td className="thumb-cell">{item.product_id && photoUrl.get(item.product_id)
                        ? <a href={photoUrl.get(item.product_id)} target="_blank" rel="noopener noreferrer"><img className="order-thumb" src={`${photoUrl.get(item.product_id)}?size=thumb`} alt={item.product_name} loading="lazy" /></a>
                        : <div className="order-thumb empty">—</div>}</td>
                      <td className="code-cell">{item.sku ?? "—"}</td><td>{item.product_name}</td>
                      <td>{Number(item.quantity).toLocaleString("en-GB")}</td>
                      <td>{item.unit_price === null ? <span className="muted">no price</span> : `${item.currency} ${fmt(Number(item.unit_price))}`}</td>
                      <td className="num">{item.unit_price === null ? "—" : `${item.currency} ${fmt(Number(item.quantity) * Number(item.unit_price))}`}</td>
                      <td className="num">{(() => {
                        const result = lineProfit({ quantity: Number(item.quantity), unit_price: item.unit_price === null ? null : Number(item.unit_price), currency: item.currency }, item.product_id ? costOf.get(item.product_id) : null, rates);
                        return result ? <span title={`Cost GEL ${fmt(result.cost)}`} style={{ color: result.profit < 0 ? "var(--danger, #b42318)" : undefined }}>{fmt(result.profit)}</span>
                          : <span className="muted small">{item.unit_price === null ? "no sell price" : !item.product_id ? "product removed" : costReason.get(item.product_id) ?? "—"}</span>;
                      })()}</td>
                      <td>{item.prepared_at ? <span className="badge success">✓ Ready</span> : <span className="muted">—</span>}</td>
                    </tr>
                  ))}</tbody>
                  <tfoot><tr>
                    <td colSpan={3}><strong>Total</strong></td>
                    <td><strong>{totals.totalQuantity.toLocaleString("en-GB")}</strong></td>
                    <td></td>
                    <td className="num"><strong>{totals.byCurrency.map(item => `${item.currency} ${fmt(item.total)}`).join(" + ") || "—"}</strong></td>
                    <td className="num"><strong>{profit.counted > 0 ? fmt(profit.profit) : "—"}</strong></td>
                    <td><strong>{readyCount}/{items.length}</strong></td>
                  </tr></tfoot>
                </table></div>
                {profit.counted > 0 && (
                  <p className="small" style={{ margin: "8px 0 0" }}>
                    <strong>Profit (GEL):</strong> revenue {fmt(profit.revenue)} − cost {fmt(profit.cost)} = <strong>{fmt(profit.profit)}</strong>
                    {profit.revenue > 0 && <span className="muted"> ({fmt(profit.profit / profit.revenue * 100)}% of revenue)</span>}
                    {profit.skipped > 0 && <span className="muted"> · {profit.skipped} line{profit.skipped === 1 ? "" : "s"} not counted</span>}
                  </p>
                )}
                {order.note && <p className="small"><strong>Company note:</strong> {order.note}</p>}
                <div className="product-actions" style={{ marginTop: 10 }}>
                  <Link className="btn secondary sm" href={`/company-orders/${order.id}`}>Edit</Link>
                  {order.status !== "accepted" && <form action={setCompanyOrderStatusById.bind(null, order.id, "accepted")}><button className="btn sm" type="submit">Accept</button></form>}
                  {order.status !== "cancelled" && <form action={setCompanyOrderStatusById.bind(null, order.id, "cancelled")}><button className="btn danger sm" type="submit">Cancel</button></form>}
                  {order.status !== "new" && <form action={setCompanyOrderStatusById.bind(null, order.id, "new")}><button className="btn secondary sm" type="submit">Back to new</button></form>}
                </div>
              </details>
            );
          })}
        </div>
      )}

      <h2>Product suggestions ({openProposals.length})</h2>
      {openProposals.length === 0 ? <div className="card empty">No new suggestions.</div> : <div className="stack">{openProposals.map(proposalCard)}</div>}
      {handledProposals.length > 0 && (
        <details className="card" style={{ marginTop: 14 }}>
          <summary>Handled suggestions ({handledProposals.length}){handledWithoutProduct > 0 && <span className="badge warning" style={{ marginLeft: 8 }}>{handledWithoutProduct} not in Products</span>}</summary>
          <div className="stack">{handledProposals.map(proposalCard)}</div>
        </details>
      )}

      {sync && (
        <details className="card" style={{ marginTop: 14 }}>
          <summary>Money sheet updates {sync.last_error ? <span className="badge danger">Problem</span> : sync.fire_url && sync.fire_token ? <span className="badge success">On</span> : <span className="badge">Off</span>}</summary>
          <p className="small muted">Accepted orders and confirmed payments are sent to Claude a minute or two after a change, to update the debt in the money sheet.</p>
          {sync.last_ok_at && <p className="small">Last sent: {when(sync.last_ok_at)}</p>}
          {sync.last_error && <p className="small">Last try failed: {sync.last_error}. It will be tried again by itself.</p>}
          <form action={saveDebtSyncAction} className="stack">
            <label>Address<input name="fire_url" defaultValue={sync.fire_url ?? ""} autoComplete="off" placeholder="https://api.anthropic.com/v1/claude_code/routines/…/fire" /></label>
            <label>Token<input name="fire_token" type="password" autoComplete="new-password" placeholder={sync.fire_token ? "Saved (leave empty to keep it)" : ""} /></label>
            <div><PendingButton className="btn sm" pendingText="Saving…">Save</PendingButton></div>
          </form>
        </details>
      )}
    </>
  );
}
