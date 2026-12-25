import test from "node:test";
import assert from "node:assert/strict";
import { hashPassword, normalizeUsername, USERNAME_PATTERN, verifyPassword } from "../lib/company-password.ts";

test("only the right password matches, and equal passwords get different hashes", async () => {
  const [first, second] = await Promise.all([hashPassword("test-only-pass"), hashPassword("test-only-pass")]);
  assert.notEqual(first, second);
  assert.ok(!first.includes("test-only-pass"));
  assert.equal(await verifyPassword("test-only-pass", first), true);
  assert.equal(await verifyPassword("Test-only-pass", first), false);
});

test("a missing or damaged hash never matches", async () => {
  for (const stored of [null, undefined, "", "scrypt$32768$$", "plain"]) assert.equal(await verifyPassword("", stored), false);
});

test("usernames are lower case and can never look like a staff email", () => {
  assert.equal(normalizeUsername("  Car.Customer "), "car.customer");
  for (const good of ["abc", "car.customer", "shop_1"]) assert.ok(USERNAME_PATTERN.test(good));
  for (const bad of ["ab", "a@b.ge", "me too", ".abc", "კომპანია", "a".repeat(41)]) assert.ok(!USERNAME_PATTERN.test(bad));
});
