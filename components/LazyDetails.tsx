"use client";

import { PendingButton } from "@/components/PendingButton";
import { useState, type ReactNode } from "react";
import { ProductCompanies } from "@/components/ProductCompanies";
import { moveProductSupplierAction } from "@/app/product-actions";

// A fold whose content is only built when it is opened for the first time. With 48 products on a page
// the hidden forms used to be most of the page's weight.
export function LazyDetails({ summary, children }: { summary: string; children: () => ReactNode }) {
  const [opened, setOpened] = useState(false);
  return (
    <details style={{ width: "100%" }} onToggle={event => { if (event.currentTarget.open) setOpened(true); }}>
      <summary className="btn secondary" style={{ display: "inline-flex" }}>{summary}</summary>
      {opened && <div style={{ marginTop: 12 }}>{children()}</div>}
    </details>
  );
}

export function ProductCompaniesFold(props: Parameters<typeof ProductCompanies>[0]) {
  return <LazyDetails summary={`Companies & sell price (${props.assigned.length})`}>{() => <ProductCompanies {...props} />}</LazyDetails>;
}

export function ProductSupplierFold({ productId, supplierId, suppliers }: { productId: string; supplierId: string; suppliers: { id: string; name: string }[] }) {
  return (
    <LazyDetails summary="Supplier">{() => (
      <form key={supplierId} action={moveProductSupplierAction.bind(null, productId)} className="product-actions">
        <select name="supplier_id" defaultValue={supplierId} aria-label="Supplier">
          {suppliers.map(supplier => <option key={supplier.id} value={supplier.id}>{supplier.name}</option>)}
        </select>
        <PendingButton className="btn sm" pendingText="Saving…">Change supplier</PendingButton>
      </form>
    )}</LazyDetails>
  );
}
