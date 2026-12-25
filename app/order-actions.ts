"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requireSourcingAccess } from "@/lib/auth";
import { adminDb } from "@/lib/admin-db";
import { UUID_PATTERN } from "@/lib/catalog-validation";
import { ORDER_CURRENCIES, parseAmount, validDate } from "@/lib/orders";

// All actions are staff-only (requireSourcingAccess runs first) and use the server-only
// service client, because the order tables are closed to browser clients.

function back(orderId: string, error?: string): never {
  revalidatePath(`/orders/${orderId}`);
  redirect(`/orders/${orderId}${error ? `?error=${encodeURIComponent(error)}` : ""}`);
}

// Nexo changed something the supplier can see: the supplier's "seen" mark turns into "changes not seen yet".
async function markChanged(db: any, orderId: string) {
  const now = new Date().toISOString();
  await db.from("sourcing_orders").update({ staff_changed_at: now, updated_at: now }).eq("id", orderId);
}

// Success: re-render the current page in place. (Redirecting to the same URL left the list stale until a manual reload.)
function done(orderId: string): void {
  revalidatePath(`/orders/${orderId}`);
  revalidatePath("/orders");
}

function text(formData: FormData, key: string) {
  return String(formData.get(key) ?? "").trim();
}

async function loadOrder(db: any, orderId: string) {
  if (!UUID_PATTERN.test(orderId)) redirect("/orders");
  const { data } = await db.from("sourcing_orders").select("id,supplier_id,currency,status").eq("id", orderId).maybeSingle();
  if (!data) redirect("/orders");
  return data as { id: string; supplier_id: string; currency: string; status: string };
}

export async function createOrderAction(formData: FormData) {
  const { user } = await requireSourcingAccess();
  const supplierId = text(formData, "supplier_id");
  const currency = text(formData, "currency") || "USD";
  const note = text(formData, "note").slice(0, 5000) || null;
  if (!UUID_PATTERN.test(supplierId) || !(ORDER_CURRENCIES as readonly string[]).includes(currency)) {
    redirect("/orders?error=Select%20a%20supplier%20and%20currency.");
  }
  const db = adminDb();
  const { data: supplier } = await db.from("sourcing_suppliers").select("id").eq("id", supplierId).maybeSingle();
  if (!supplier) redirect("/orders?error=Supplier%20not%20found.");
  const { data, error } = await db.from("sourcing_orders")
    .insert({ supplier_id: supplierId, currency, note, created_by: user.id }).select("id").single();
  if (error || !data) redirect("/orders?error=Unable%20to%20create%20the%20order.");
  revalidatePath("/orders");
  redirect(`/orders/${data.id}`);
}

// Adds the ticked catalog products (approved products of this order's supplier only).
export async function addOrderItemsAction(formData: FormData) {
  await requireSourcingAccess();
  const orderId = text(formData, "order_id");
  const db = adminDb();
  const order = await loadOrder(db, orderId);
  if (!["draft", "sent"].includes(order.status)) back(orderId, "This order is locked. Reopen it to change products.");

  const picked = formData.getAll("product").map(String).filter(id => UUID_PATTERN.test(id)).slice(0, 300);
  if (!picked.length) back(orderId, "Tick at least one product.");
  const { data: products } = await db.from("sourcing_products")
    .select("id,sku,name,price,currency").eq("supplier_id", order.supplier_id).eq("status", "approved").in("id", picked);
  const { data: existing } = await db.from("sourcing_order_items").select("product_id").eq("order_id", orderId);
  const already = new Set((existing ?? []).map((row: any) => row.product_id));

  const rows: any[] = [];
  try {
    for (const product of products ?? []) {
      if (already.has(product.id)) continue;
      const quantity = parseAmount(formData.get(`qty_${product.id}`) || "1", "quantity", { min: 0.01 });
      rows.push({
        order_id: orderId, product_id: product.id, sku: product.sku, product_name: product.name, quantity,
        // The catalog price is a sensible starting point, but only in the order's currency.
        unit_price: product.price !== null && product.currency === order.currency ? product.price : null
      });
    }
  } catch (error) {
    back(orderId, error instanceof Error ? error.message : "Invalid quantity.");
  }
  if (!rows.length) back(orderId, "Those products are already in the order.");
  const { error } = await db.from("sourcing_order_items").insert(rows);
  if (error) back(orderId, "Unable to add the products.");
  await markChanged(db, orderId);
  done(orderId);
}

// An extra line that is not a catalog product (shipping, a fee, packaging...). Works on any order of any supplier.
export async function addCustomLineAction(formData: FormData) {
  await requireSourcingAccess();
  const orderId = text(formData, "order_id");
  const db = adminDb();
  const order = await loadOrder(db, orderId);
  if (!["draft", "sent"].includes(order.status)) back(orderId, "This order is locked. Reopen it to change lines.");
  const name = text(formData, "name").slice(0, 200);
  if (!name) back(orderId, "Enter a name for the line (e.g. Shipping).");
  let quantity: number | null;
  let unitPrice: number | null;
  try {
    quantity = parseAmount(formData.get("quantity") || "1", "quantity", { min: 0.01, max: 9999999 });
    unitPrice = parseAmount(formData.get("unit_price"), "price", { min: 0, max: 9999999, allowEmpty: true });
  } catch (error) { back(orderId, error instanceof Error ? error.message : "Invalid number."); }
  const { error } = await db.from("sourcing_order_items").insert({ order_id: orderId, product_id: null, sku: null, product_name: name, quantity, unit_price: unitPrice });
  if (error) back(orderId, "Unable to add the line.");
  await markChanged(db, orderId);
  done(orderId);
}

// Saves quantity and price for every line in one go.
export async function saveOrderItemsAction(formData: FormData) {
  await requireSourcingAccess();
  const orderId = text(formData, "order_id");
  const db = adminDb();
  const order = await loadOrder(db, orderId);
  if (!["draft", "sent"].includes(order.status)) back(orderId, "This order is locked. Reopen it to change it.");
  const { data: items } = await db.from("sourcing_order_items").select("id,quantity,unit_price,proposed_price,proposed_quantity").eq("order_id", orderId);

  const updates: { id: string; patch: Record<string, unknown> }[] = [];
  try {
    for (const item of items ?? []) {
      if (!formData.has(`qty_${item.id}`)) continue;
      const quantity = parseAmount(formData.get(`qty_${item.id}`), "quantity", { min: 0.01 });
      const price = parseAmount(formData.get(`price_${item.id}`), "price", { allowEmpty: true });
      const patch: Record<string, unknown> = {};
      if (Number(item.quantity) !== quantity) { patch.quantity = quantity; patch.proposed_quantity = null; }
      if ((item.unit_price === null ? null : Number(item.unit_price)) !== price) {
        patch.unit_price = price;
        // Nexo typed the price itself, so an older supplier suggestion is obsolete.
        patch.proposed_price = null;
      }
      if (Object.keys(patch).length) updates.push({ id: item.id, patch: { ...patch, updated_at: new Date().toISOString() } });
    }
  } catch (error) {
    back(orderId, error instanceof Error ? error.message : "Invalid value.");
  }
  for (const update of updates) {
    const { error } = await db.from("sourcing_order_items").update(update.patch).eq("id", update.id).eq("order_id", orderId);
    if (error) back(orderId, "Some changes could not be saved.");
  }
  if (updates.length) await markChanged(db, orderId);
  done(orderId);
}

async function decideProposals(orderId: string, itemId: string, decision: "approve" | "reject") {
  await requireSourcingAccess();
  const db = adminDb();
  const order = await loadOrder(db, orderId);
  if (!["draft", "sent"].includes(order.status)) back(orderId, "This order is locked. Reopen it to change it.");
  let query = db.from("sourcing_order_items").select("id,product_id,proposed_price,proposed_quantity").eq("order_id", orderId)
    .or("proposed_price.not.is.null,proposed_quantity.not.is.null");
  if (itemId) {
    if (!UUID_PATTERN.test(itemId)) back(orderId);
    query = query.eq("id", itemId);
  }
  const { data: items } = await query;
  const now = new Date().toISOString();
  for (const item of items ?? []) {
    const patch: Record<string, unknown> = { proposed_price: null, proposed_quantity: null };
    if (decision === "approve") {
      if (item.proposed_price !== null) patch.unit_price = item.proposed_price;
      if (item.proposed_quantity !== null) patch.quantity = item.proposed_quantity;
    }
    const { error } = await db.from("sourcing_order_items").update({ ...patch, updated_at: now }).eq("id", item.id).eq("order_id", orderId);
    if (error) back(orderId, "Some suggestions could not be applied.");
    // An approved price also becomes the product's catalog price (in the order's currency).
    if (decision === "approve" && item.proposed_price !== null && item.product_id) {
      await db.from("sourcing_products").update({ price: item.proposed_price, currency: order.currency, updated_at: now })
        .eq("id", item.product_id).eq("supplier_id", order.supplier_id);
    }
  }
  if ((items ?? []).length) await markChanged(db, orderId);
  if (decision === "approve") revalidatePath("/products");
  done(orderId);
}
// "All" buttons read the order from the form; per-line buttons get the ids bound in (see ...ById), because the
// name/value of a server-action button is not reliable before the page is fully interactive.
export async function approveProposalAction(formData: FormData) { return decideProposals(text(formData, "order_id"), "", "approve"); }
export async function rejectProposalAction(formData: FormData) { return decideProposals(text(formData, "order_id"), "", "reject"); }
export async function approveProposalById(orderId: string, itemId: string) { return decideProposals(orderId, itemId, "approve"); }
export async function rejectProposalById(orderId: string, itemId: string) { return decideProposals(orderId, itemId, "reject"); }

async function removeItem(orderId: string, itemId: string) {
  await requireSourcingAccess();
  const db = adminDb();
  const order = await loadOrder(db, orderId);
  if (!["draft", "sent"].includes(order.status)) back(orderId, "This order is locked. Reopen it to change it.");
  if (!UUID_PATTERN.test(itemId)) back(orderId, "Unable to remove: the product was not identified. Reload the page and try again.");
  const { data, error } = await db.from("sourcing_order_items").delete().eq("id", itemId).eq("order_id", orderId).select("id");
  if (error) back(orderId, "Unable to remove the product.");
  if (!data?.length) back(orderId, "That product was already removed.");
  await markChanged(db, orderId);
  done(orderId);
}
export async function removeOrderItemAction(formData: FormData) { return removeItem(text(formData, "order_id"), text(formData, "item")); }
export async function removeOrderItemById(orderId: string, itemId: string) { return removeItem(orderId, itemId); }

// Nexo staff can mark a line as prepared (or undo it), the same flag the supplier sets from their catalog link.
async function setItemReady(orderId: string, itemId: string, ready: boolean) {
  await requireSourcingAccess();
  const db = adminDb();
  const order = await loadOrder(db, orderId);
  if (order.status === "cancelled") back(orderId, "This order is cancelled.");
  if (!UUID_PATTERN.test(itemId)) back(orderId, "Unable to update: the product was not identified. Reload the page and try again.");
  const { data, error } = await db.from("sourcing_order_items")
    .update({ prepared_at: ready ? new Date().toISOString() : null })
    .eq("id", itemId).eq("order_id", orderId).select("id");
  if (error || !data?.length) back(orderId, "Unable to update the prepared mark.");
  await markChanged(db, orderId);
  done(orderId);
}
export async function setItemReadyById(orderId: string, itemId: string, ready: boolean) { return setItemReady(orderId, itemId, ready); }

// Marks every line prepared (or clears all marks) in one go.
async function setAllReady(orderId: string, ready: boolean) {
  await requireSourcingAccess();
  const db = adminDb();
  const order = await loadOrder(db, orderId);
  if (order.status === "cancelled") back(orderId, "This order is cancelled.");
  const { error } = await db.from("sourcing_order_items")
    .update({ prepared_at: ready ? new Date().toISOString() : null }).eq("order_id", orderId);
  if (error) back(orderId, "Unable to update the prepared marks.");
  await markChanged(db, orderId);
  done(orderId);
}
export async function setAllReadyById(orderId: string, ready: boolean) { return setAllReady(orderId, ready); }

// draft -> sent -> confirmed, plus cancel / reopen. Confirming needs every line priced and no open suggestions.
export async function setOrderStatusAction(formData: FormData) {
  await requireSourcingAccess();
  const orderId = text(formData, "order_id");
  const target = text(formData, "to");
  const db = adminDb();
  const order = await loadOrder(db, orderId);
  const allowed: Record<string, string[]> = {
    draft: ["sent", "confirmed", "cancelled"],
    sent: ["draft", "confirmed", "cancelled"],
    confirmed: ["sent", "cancelled"],
    cancelled: ["draft"]
  };
  if (!allowed[order.status]?.includes(target)) back(orderId, "That change is not possible.");

  const now = new Date().toISOString();
  const patch: Record<string, unknown> = { status: target, updated_at: now, staff_changed_at: now };
  if (target === "sent") patch.sent_at = now;
  if (target === "confirmed") {
    const { data: items } = await db.from("sourcing_order_items").select("unit_price,proposed_price,proposed_quantity").eq("order_id", orderId);
    if (!items?.length) back(orderId, "Add at least one product first.");
    if (items.some((item: any) => item.unit_price === null)) back(orderId, "Every product needs an approved price before you confirm.");
    if (items.some((item: any) => item.proposed_price !== null || item.proposed_quantity !== null)) back(orderId, "Approve or reject the supplier's suggestions first.");
    patch.confirmed_at = now;
  } else {
    patch.confirmed_at = null;
  }
  const { data: changed, error } = await db.from("sourcing_orders").update(patch).eq("id", orderId).eq("status", order.status).select("id");
  if (error) back(orderId, "Unable to change the status.");
  if (!changed?.length) back(orderId, "The status was changed in another window. Check it and try again.");
  revalidatePath("/orders");
  done(orderId);
}

// The order name (shown to the supplier too). Must be unique; ORD-0007 style names are only the default.
export async function updateOrderNameAction(formData: FormData) {
  await requireSourcingAccess();
  const orderId = text(formData, "order_id");
  const db = adminDb();
  await loadOrder(db, orderId);
  const name = text(formData, "order_no").replace(/\s+/g, " ");
  if (!name) back(orderId, "The order name cannot be empty.");
  if (name.length > 60) back(orderId, "The order name must be 60 characters or fewer.");
  const { error } = await db.from("sourcing_orders").update({ order_no: name, updated_at: new Date().toISOString(), staff_changed_at: new Date().toISOString() }).eq("id", orderId);
  if (error) back(orderId, error.code === "23505" ? "Another order already has this name." : "Unable to rename the order.");
  revalidatePath("/orders");
  done(orderId);
}

export async function updateOrderNoteAction(formData: FormData) {
  await requireSourcingAccess();
  const orderId = text(formData, "order_id");
  const db = adminDb();
  await loadOrder(db, orderId);
  await db.from("sourcing_orders").update({ note: text(formData, "note").slice(0, 5000) || null, updated_at: new Date().toISOString() }).eq("id", orderId);
  done(orderId);
}

// Nexo only: when the order should be finished / delivered. Empty clears it. Suppliers have no way to change it.
export async function setCompletionDateAction(formData: FormData) {
  await requireSourcingAccess();
  const orderId = text(formData, "order_id");
  const db = adminDb();
  await loadOrder(db, orderId);
  const date = text(formData, "completion_date");
  if (date && !validDate(date)) back(orderId, "Enter a valid completion date.");
  const { error } = await db.from("sourcing_orders").update({ completion_date: date || null, updated_at: new Date().toISOString(), staff_changed_at: new Date().toISOString() }).eq("id", orderId);
  if (error) back(orderId, "Unable to save the completion date. Run the latest SQL migration (20261015_order_completion_date.sql) first.");
  revalidatePath("/orders");
  done(orderId);
}

export async function deleteOrderAction(formData: FormData) {
  await requireSourcingAccess();
  const orderId = text(formData, "order_id");
  const db = adminDb();
  const order = await loadOrder(db, orderId);
  if (!["draft", "cancelled"].includes(order.status)) back(orderId, "Only a draft or cancelled order can be deleted.");
  const { count } = await db.from("sourcing_order_payments").select("id", { count: "exact", head: true }).eq("order_id", orderId);
  if (count) back(orderId, "This order has recorded payments. Delete them first.");
  const { error } = await db.from("sourcing_orders").delete().eq("id", orderId);
  if (error) back(orderId, "Unable to delete the order.");
  revalidatePath("/orders");
  redirect("/orders");
}

export async function addPaymentAction(formData: FormData) {
  const { user } = await requireSourcingAccess();
  const orderId = text(formData, "order_id");
  const db = adminDb();
  await loadOrder(db, orderId);
  let amount: number | null;
  // A negative amount takes money back out of an overpaid balance (e.g. -200 after it was used on another order).
  try { amount = parseAmount(formData.get("amount"), "amount", { min: -999999999, max: 999999999, allowNegative: true }); }
  catch (error) { back(orderId, error instanceof Error ? error.message : "Invalid amount."); }
  if (amount === 0) back(orderId, "The amount cannot be 0.");
  const paidOn = text(formData, "paid_on");
  if (!validDate(paidOn)) back(orderId, "Enter a valid payment date.");
  const { error } = await db.from("sourcing_order_payments").insert({
    order_id: orderId, paid_on: paidOn, amount, note: text(formData, "note").slice(0, 1000) || null, created_by: user.id
  });
  if (error) back(orderId, "Unable to record the payment.");
  done(orderId);
}

export async function deletePaymentAction(formData: FormData) {
  await requireSourcingAccess();
  const orderId = text(formData, "order_id");
  const paymentId = text(formData, "payment");
  const db = adminDb();
  await loadOrder(db, orderId);
  if (!UUID_PATTERN.test(paymentId)) back(orderId, "Unable to delete the payment. Reload the page and try again.");
  const { error } = await db.from("sourcing_order_payments").delete().eq("id", paymentId).eq("order_id", orderId);
  if (error) back(orderId, "Unable to delete the payment.");
  done(orderId);
}
