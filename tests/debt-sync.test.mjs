import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { PGlite } from "@electric-sql/pglite";

// The real migrations on PostgreSQL; only the two Supabase extensions (timer and outgoing HTTP) are replaced.
const sql = name => fs.readFileSync(`supabase/migrations/${name}.sql`, "utf8");
const pg = await PGlite.create();
await pg.exec(`
  create role anon; create role authenticated; create role service_role;
  create schema auth; create table auth.users (id uuid primary key);
  create table public.sourcing_companies (id uuid primary key default gen_random_uuid(), name text not null);
  create table public.sourcing_products (id uuid primary key default gen_random_uuid());
  create schema net; create table net._http_response (id bigint, status_code integer, timed_out boolean, error_msg text);
  create table net.calls (id bigint generated always as identity, url text, body jsonb, headers jsonb);
  create function net.http_post(url text, body jsonb, headers jsonb, timeout_milliseconds int) returns bigint language sql as
    'insert into net.calls (url, body, headers) values ($1, $2, $3) returning id';
  create schema cron; create table cron.job (jobid bigint generated always as identity, jobname text unique, schedule text, command text);
  create table cron.job_run_details (jobid bigint, end_time timestamptz);
  create function cron.schedule(text, text, text) returns bigint language sql as
    'insert into cron.job (jobname, schedule, command) values ($1, $2, $3) on conflict (jobname) do update set schedule = excluded.schedule returning jobid';
`);
await pg.exec(sql("20261017_company_portal"));
await pg.exec(sql("20261018_company_payments"));
const migration = sql("20261023_debt_sync").replace(/create extension.*;/g, "");
await pg.exec(migration);
await pg.exec(migration);

const one = async (query, values) => (await pg.query(query, values)).rows[0];
const tick = () => pg.exec("select public.sourcing_debt_sync_tick()");
const calls = async () => (await pg.query("select * from net.calls order by id")).rows;
const answer = async code => { await pg.query("insert into net._http_response (id, status_code) select request_id, $1 from public.sourcing_debt_sync", [code]); await tick(); };
const state = () => one("select * from public.sourcing_debt_sync");
const sent = call => JSON.parse(call.body.text.slice(call.body.text.indexOf(": [") + 2));

const company = (await one("insert into public.sourcing_companies (name) values ('Shop') returning id")).id;
const order = (await one("insert into public.sourcing_company_orders (company_id, status, note) values ($1, 'accepted', 'company text') returning id", [company])).id;
const addLine = (price, quantity = 10) => pg.query("insert into public.sourcing_company_order_items (order_id, sku, product_name, quantity, unit_price) values ($1, 'P1', 'LED', $2, $3)", [order, quantity, price]);
const addPayment = (amount, status, by = "staff") => pg.query("insert into public.sourcing_company_payments (order_id, paid_on, amount, status, entered_by, note) values ($1, '2026-12-27', $2, $3, $4, 'typed note')", [order, amount, status, by]);

test("nothing is sent before the address and token are saved", async () => {
  await addLine(25);
  await tick(); await tick(); await tick();
  assert.equal((await calls()).length, 0);
  await assert.rejects(pg.query("update public.sourcing_debt_sync set fire_url = 'https://example.com/fire'"));
  await pg.query("update public.sourcing_debt_sync set fire_url = 'https://api.anthropic.com/v1/claude_code/routines/trig_1/fire', fire_token = 'test-token-test-token-1'");
});

test("a change is sent once, after it has stayed the same for a minute", async () => {
  await tick();
  await addLine(5.5);
  await tick();
  assert.equal((await calls()).length, 0);
  await tick();
  const [call] = await calls();
  assert.equal(call.headers.Authorization, "Bearer test-token-test-token-1");
  const [row] = sent(call);
  assert.deepEqual(row.total, { GEL: 305 });
  assert.equal(row.order, "CO-0001");
  assert.deepEqual(row.lines, ["P1 LED 10 x 25 GEL", "P1 LED 10 x 5.5 GEL"]);
  assert.ok(!call.body.text.includes("company text"));
  await tick();
  assert.equal((await calls()).length, 1);
  await answer(200);
  await tick(); await tick();
  assert.equal((await calls()).length, 1);
  assert.ok((await state()).last_ok_at);
});

test("ready marks, notes, new orders and unconfirmed payments send nothing", async () => {
  await pg.query("update public.sourcing_company_order_items set quantity = quantity");
  await pg.query("update public.sourcing_company_orders set note = 'other'");
  await pg.query("insert into public.sourcing_company_orders (company_id) values ($1)", [company]);
  await addPayment(70, "pending", "company");
  await tick(); await tick();
  assert.equal((await calls()).length, 1);
});

test("confirming a payment sends it, without the company's own words", async () => {
  await pg.query("update public.sourcing_company_payments set status = 'confirmed'");
  await tick(); await tick();
  const list = await calls();
  assert.equal(list.length, 2);
  const [payment] = sent(list[1])[0].payments;
  assert.equal(payment.amount, 70);
  assert.equal(payment.note, undefined);
  await answer(200);
});

test("a failed call is repeated later, and a change made meanwhile is not lost", async () => {
  await addPayment(30, "confirmed");
  await tick(); await tick();
  await answer(401);
  assert.equal((await state()).last_error, "HTTP 401");
  await tick();
  assert.equal((await calls()).length, 3);
  await pg.query("update public.sourcing_debt_sync set next_try_at = now()");
  await tick();
  assert.equal((await calls()).length, 4);
  await addPayment(5, "confirmed");
  await answer(200);
  await tick(); await tick();
  const list = await calls();
  assert.equal(list.length, 5);
  assert.deepEqual(sent(list[4])[0].payments.map(row => row.amount), [70, 30, 5]);
  // No answer at all counts as a failure after five minutes.
  await tick();
  assert.equal((await state()).failures, 0);
  await pg.query("update public.sourcing_debt_sync set request_at = now() - interval '6 minutes'");
  await tick();
  assert.equal((await state()).last_error, "no answer");
  await pg.query("update public.sourcing_debt_sync set next_try_at = null");
  await tick(); await answer(200);
});

test("cancelling and deleting an order are sent", async () => {
  const before = (await calls()).length;
  await pg.query("update public.sourcing_company_orders set status = 'cancelled' where id = $1", [order]);
  await tick(); await tick();
  assert.equal(sent((await calls())[before])[0].status, "cancelled");
  await answer(200);
  await pg.query("delete from public.sourcing_company_orders where id = $1", [order]);
  await tick(); await tick();
  assert.deepEqual(sent((await calls())[before + 1]), []);
});

test("a very long state is sent without the product lines", async () => {
  await answer(200);
  const long = (await one("insert into public.sourcing_company_orders (company_id, status) values ($1, 'accepted') returning id", [company])).id;
  await pg.query("insert into public.sourcing_company_order_items (order_id, product_name, quantity, unit_price) select $1, repeat('x', 80), 1, 1 from generate_series(1, 700)", [long]);
  await tick(); await tick();
  const row = sent((await calls()).at(-1))[0];
  assert.deepEqual(row.total, { GEL: 700 });
  assert.equal(row.lines, undefined);
});

test("browser users can neither read the settings nor run the functions", async () => {
  for (const role of ["anon", "authenticated"]) {
    const row = await one(`select has_table_privilege($1, 'public.sourcing_debt_sync', 'select') as t,
      has_function_privilege($1, 'public.sourcing_debt_snapshot(boolean)', 'execute') as a, has_function_privilege($1, 'public.sourcing_debt_sync_tick()', 'execute') as b`, [role]);
    assert.deepEqual(row, { t: false, a: false, b: false });
  }
});

test("the settings form", async () => {
  const { parseDebtSync } = await import("../lib/debt-sync.ts");
  const url = "https://api.anthropic.com/v1/claude_code/routines/trig_1/fire";
  const token = "test-token-test-token-1";
  assert.deepEqual(parseDebtSync(` ${url} `, ` ${token}\n`), { fire_url: url, fire_token: token });
  assert.deepEqual(parseDebtSync(url, ""), { fire_url: url });
  assert.deepEqual(parseDebtSync("", token), { fire_url: null, fire_token: null });
  assert.throws(() => parseDebtSync("https://example.com/v1/claude_code/routines/trig_1/fire", token));
  assert.throws(() => parseDebtSync(url, "two words that are long"));
});
