import test from "node:test";
import assert from "node:assert/strict";
import { availabilityOf, posCodesInStock } from "../lib/pos-stock.ts";

// Fake client that only knows how to read: any write attempt would throw.
function fakeDb(tables) {
  return { from: name => {
    const query = { select: () => query, eq: () => query, gt: () => query, order: () => query, range: async () => tables[name] };
    return query;
  } };
}

test("a code with stock is in stock; missing or empty codes are pre-order", async () => {
  const codes = await posCodesInStock(fakeDb({
    products: { data: [{ sku: " AB-1 " }, { sku: null }], error: null },
    product_variants: { data: [{ sku: "V-1", products: { sku: "MAIN" } }, { sku: "", products: { sku: null } }], error: null }
  }));
  assert.equal(availabilityOf("ab-1", codes), "in_stock");
  assert.equal(availabilityOf("V-1", codes), "in_stock");
  assert.equal(availabilityOf("main", codes), "in_stock");
  assert.equal(availabilityOf("P00001", codes), "preorder");
  assert.equal(availabilityOf(null, codes), "preorder");
});

test("no label when the POS cannot be read", async () => {
  const codes = await posCodesInStock(fakeDb({ products: { data: null, error: { message: "x" } }, product_variants: { data: [], error: null } }));
  assert.equal(codes, null);
  assert.equal(availabilityOf("ab-1", codes), null);
});
