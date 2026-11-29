-- Supplier order payments may be negative (money taken out of an overpaid balance to use on another order).
do $$
declare c record;
begin
  for c in
    select conname from pg_constraint
    where conrelid = 'public.sourcing_order_payments'::regclass and contype = 'c' and pg_get_constraintdef(oid) ilike '%amount%'
  loop
    execute format('alter table public.sourcing_order_payments drop constraint %I', c.conname);
  end loop;
end $$;

alter table public.sourcing_order_payments
  add constraint sourcing_order_payments_amount_check check (amount <> 0 and abs(amount) <= 999999999);
