// Pure helpers shared by pages, actions and tests. No server-only imports here.
export const ORDER_STATUSES = ["draft", "sent", "confirmed", "cancelled"] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];
export const ORDER_CURRENCIES = ["USD", "CNY", "EUR", "GEL"] as const;

export const STATUS_LABELS: Record<OrderStatus, string> = {
  draft: "Draft", sent: "Sent to supplier", confirmed: "Confirmed", cancelled: "Cancelled"
};

export type OrderLine = { quantity: number | string; unit_price: number | string | null; proposed_price?: number | string | null; proposed_quantity?: number | string | null };

const cents = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100;

export function lineTotal(quantity: unknown, price: unknown): number | null {
  if (price === null || price === undefined || price === "") return null;
  const q = Number(quantity), p = Number(price);
  if (!Number.isFinite(q) || !Number.isFinite(p)) return null;
  return cents(q * p);
}

// total counts only prices Nexo approved. proposedTotal shows what the total would be if
// every supplier proposal were approved (proposal wins over the approved price on a line).
export function orderTotals(lines: OrderLine[], paidAmounts: (number | string)[]) {
  let total = 0, proposedTotal = 0, unpriced = 0, proposals = 0, totalQuantity = 0;
  for (const line of lines) {
    const approved = lineTotal(line.quantity, line.unit_price);
    const hasPrice = line.proposed_price !== null && line.proposed_price !== undefined && line.proposed_price !== "";
    const hasQty = line.proposed_quantity !== null && line.proposed_quantity !== undefined && line.proposed_quantity !== "";
    // What the line would be worth if the supplier's suggestions (price and/or quantity) were approved.
    const proposed = lineTotal(hasQty ? line.proposed_quantity : line.quantity, hasPrice ? line.proposed_price : line.unit_price);
    totalQuantity += Number(line.quantity) || 0;
    if (approved === null) unpriced++;
    if (hasPrice || hasQty) proposals++;
    total += approved ?? 0;
    proposedTotal += proposed ?? approved ?? 0;
  }
  const paid = cents(paidAmounts.reduce<number>((sum, amount) => sum + Number(amount || 0), 0));
  total = cents(total);
  return { total, proposedTotal: cents(proposedTotal), paid, balance: cents(total - paid), unpriced, proposals, totalQuantity: cents(totalQuantity) };
}

export function money(value: number | string | null | undefined, currency: string) {
  if (value === null || value === undefined || value === "") return "—";
  return `${currency} ${Number(value).toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 4 })}`;
}

// "" -> null, otherwise a finite number in range. Throws a readable error.
export function parseAmount(raw: unknown, label: string, opts: { min?: number; max?: number; allowEmpty?: boolean; allowNegative?: boolean } = {}) {
  const text = String(raw ?? "").trim().replace(",", ".");
  if (text === "") {
    if (opts.allowEmpty) return null;
    throw new Error(`Enter ${label}.`);
  }
  if (!(opts.allowNegative ? /^-?\d+(\.\d+)?$/ : /^\d+(\.\d+)?$/).test(text)) throw new Error(`Invalid ${label}.`);
  const value = Number(text);
  const min = opts.min ?? 0, max = opts.max ?? 9999999;
  if (!Number.isFinite(value) || value < min || value > max) throw new Error(`Invalid ${label}.`);
  return value;
}

export const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
export function validDate(text: string) {
  if (!DATE_PATTERN.test(text)) return false;
  const date = new Date(`${text}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === text;
}

// How an order's payment stands, for colouring: paid = balance exactly 0 (green), due = still to pay (yellow),
// over = paid more than the total (red), none = nothing priced or paid yet.
export type BalanceTone = "paid" | "due" | "over" | "none";
export function balanceTone(totals: { total: number; paid: number; balance: number }): BalanceTone {
  if (totals.balance < 0) return "over";
  if (totals.balance > 0) return "due";
  return totals.total > 0 || totals.paid > 0 ? "paid" : "none";
}

// Completion date helpers. Dates are plain YYYY-MM-DD strings (Tbilisi calendar days).
export function formatDate(date: string | null | undefined) {
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return "—";
  return new Date(`${date}T00:00:00Z`).toLocaleDateString("en-GB", { timeZone: "UTC", day: "2-digit", month: "short", year: "numeric" });
}

export function todayInTbilisi() {
  return new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Tbilisi" });
}

export type CompletionTone = "ok" | "soon" | "late" | "done";
// How far the completion date is: "in 5 days", "today", "3 days overdue".
// allReady: every product in the order is marked prepared. Then the order is simply done, so no "overdue" warning.
export function completionInfo(date: string | null | undefined, today: string, allReady = false): { text: string; tone: CompletionTone } | null {
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  if (allReady) return { text: "all ready", tone: "done" };
  const days = Math.round((Date.parse(`${date}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);
  if (days < 0) return { text: `${-days} day${days === -1 ? "" : "s"} overdue`, tone: "late" };
  if (days === 0) return { text: "today", tone: "soon" };
  return { text: `in ${days} day${days === 1 ? "" : "s"}`, tone: days <= 3 ? "soon" : "ok" };
}

export type SeenTone = "unseen" | "changed" | "seen";
// What Nexo sees about a supplier's view of an order. Only orders the supplier can see (sent / confirmed) have a mark.
export function seenState(order: { status: string; supplier_seen_at?: string | null; staff_changed_at?: string | null }): { tone: SeenTone; text: string } | null {
  if (order.status !== "sent" && order.status !== "confirmed") return null;
  const seen = order.supplier_seen_at ? Date.parse(order.supplier_seen_at) : NaN;
  if (!Number.isFinite(seen)) return { tone: "unseen", text: "Not opened yet" };
  const changed = order.staff_changed_at ? Date.parse(order.staff_changed_at) : NaN;
  if (Number.isFinite(changed) && changed > seen) return { tone: "changed", text: "Changes not seen yet" };
  return { tone: "seen", text: "Seen by supplier" };
}
