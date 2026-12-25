"use client";

import { useState, useTransition, type FormEvent } from "react";
import { saveProductCompaniesAction } from "@/app/company-actions";

type Company = { id: string; name: string };
type Assignment = { company_id: string; sell_price: number | string | null; currency: string };

// Nexo only: which companies see this product in their portal, and at what sell price.
export function ProductCompanies({ productId, companies, assigned }: { productId: string; companies: Company[]; assigned: Assignment[] }) {
  const [saving, startSaving] = useTransition();
  const [message, setMessage] = useState<{ text: string; ok: boolean } | null>(null);
  const byCompany = new Map(assigned.map(row => [row.company_id, row]));
  if (companies.length === 0) return <div className="small muted">Add a company first (Companies page).</div>;

  // onSubmit instead of a form action: React clears a form after its action, which would throw away the typed prices on an error.
  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    const formData = new FormData(event.currentTarget);
    const count = companies.filter(company => formData.get(`use_${company.id}`)).length;
    setMessage(null);
    startSaving(async () => {
      let next: { text: string; ok: boolean };
      try {
        const result = await saveProductCompaniesAction(productId, formData);
        next = result.error ? { text: result.error, ok: false } : { text: `✓ Saved · ${count === 0 ? "no company sees this product" : `visible to ${count} compan${count === 1 ? "y" : "ies"}`}`, ok: true };
      } catch {
        next = { text: "Unable to save. Reload the page and try again.", ok: false };
      }
      startSaving(() => setMessage(next));
    });
  }

  return (
    <form onSubmit={save} onChange={() => setMessage(null)} className="stack" style={{ gap: 8 }}>
      {companies.map(company => {
        const row = byCompany.get(company.id);
        return (
          <div key={company.id} className="company-assign">
            <label className="company-assign-name"><input type="checkbox" name={`use_${company.id}`} defaultChecked={!!row} /> {company.name}</label>
            <input name={`price_${company.id}`} defaultValue={row?.sell_price === null || row?.sell_price === undefined ? "" : String(Number(row.sell_price))} inputMode="decimal" placeholder="Sell price" aria-label={`Sell price for ${company.name}`} />
            <select name={`cur_${company.id}`} defaultValue={row?.currency ?? "GEL"} aria-label="Currency">
              {["GEL", "USD", "EUR", "CNY"].map(currency => <option key={currency} value={currency}>{currency}</option>)}
            </select>
          </div>
        );
      })}
      <div><button className="btn sm" type="submit" disabled={saving} aria-busy={saving}>{saving ? "Saving…" : "Save companies"}</button></div>
      {message && <div className={message.ok ? "notice success" : "notice"} role="status">{message.text}</div>}
    </form>
  );
}
