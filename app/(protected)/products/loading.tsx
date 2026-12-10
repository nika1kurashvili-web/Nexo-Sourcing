// Shown right away while the products page loads, so a click on a page number or filter gives instant feedback.
export default function Loading() {
  return (
    <>
      <div className="page-head"><div><h1>Products</h1><div className="muted">Loading…</div></div></div>
      <div className="card"><div className="muted">Loading products, please wait a moment…</div></div>
    </>
  );
}
