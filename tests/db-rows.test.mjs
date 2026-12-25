import test from "node:test";
import assert from "node:assert/strict";
import { fetchAll, fetchAllIn } from "../lib/db-rows.ts";
import { thumbPath, withThumbs } from "../lib/photo-paths.ts";
import { parseOrderSheet } from "../lib/order-import.ts";

// Behaves like Supabase: never more than 1000 rows per request.
const table = rows => ({ range: async (from, to) => ({ data: rows.slice(from, Math.min(to + 1, from + 1000)), error: null }) });

test("fetchAll reads past the 1000-row limit", async () => {
  for (const size of [0, 999, 1000, 1001, 2500]) {
    const rows = Array.from({ length: size }, (_, id) => ({ id }));
    assert.deepEqual((await fetchAll(() => table(rows))).data, rows);
  }
});

test("fetchAllIn splits long id lists and keeps every row", async () => {
  const ids = Array.from({ length: 250 }, (_, index) => `id${index}`);
  const sizes = [];
  const result = await fetchAllIn(ids, chunk => { sizes.push(chunk.length); return table(chunk.flatMap(id => [{ id, n: 1 }, { id, n: 2 }])); });
  assert.deepEqual(sizes, [100, 100, 50]);
  assert.equal(result.data.length, 500);
  assert.equal((await fetchAllIn([], () => { throw new Error("no query"); })).data.length, 0);
});

test("a failed part is reported, not hidden", async () => {
  const result = await fetchAllIn(["a"], () => ({ range: async () => ({ data: null, error: { message: "x" } }) }));
  assert.equal(result.error.message, "x");
});

test("small photo copies are removed together with the original", () => {
  assert.equal(thumbPath("catalog/a/b/c"), "thumbs/catalog/a/b/c.webp");
  assert.deepEqual(withThumbs(["x"]), ["x", "thumbs/x.webp"]);
});

test("order Excel: 1,500 is refused instead of becoming 1.5; 1,5 still works", () => {
  const parse = quantity => parseOrderSheet([["Barcode", "Quantity"], ["A1", quantity]]);
  assert.match(parse("1,500").errors[0], /without a comma/);
  assert.equal(parse("1,5").lines[0].quantity, 1.5);
  assert.equal(parse("0,125").lines[0].quantity, 0.125);
  assert.equal(parse("1500").lines[0].quantity, 1500);
});
