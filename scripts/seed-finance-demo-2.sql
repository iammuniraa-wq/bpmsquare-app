-- Sample bank, rates and reminders data for the demo workspace (docs/design/finance.md 10, 12, 8.4). Run by hand AFTER
-- 0324_finance_bank_vat_fx.sql and AFTER seed-finance-demo.sql, in the SQL editor of each database that has a demo workspace.
-- Finds the workspace by is_demo; stops before writing anything if there is none. Touches only that workspace, sends nothing.
-- Idempotent: rates are upserted, the statement is added once (by its file name) and its lines are skipped when present.
--
-- What it does:
--   Exchange rates for USD, EUR and AED on the go-live date.
--   A three-line statement on the main bank account: the opening deposit (matched to the opening balances journal), a bank
--     charge and a customer transfer, both left to match on the Bank screen.

do $seed$
declare
  t uuid; v_live date; v_bank uuid; v_led uuid; v_st uuid; v_line uuid; v_entry_line uuid; v_cur text;
begin
  select id into t from tenants where is_demo order by created_at limit 1;
  if t is null then raise exception 'No demo workspace found. Nothing was created.'; end if;
  if (select count(*) from tenants where is_demo) > 1 then raise exception 'More than one demo workspace. Nothing was created.'; end if;
  select go_live_date, base_currency into v_live, v_cur from fin_books where tenant_id = t;
  if v_live is null then raise exception 'Run seed-finance-demo.sql first. Nothing was created.'; end if;
  if (select owner from fin_books where tenant_id = t) <> 'bpmsquare' then raise notice 'The demo books are kept in an ERP; nothing added.'; return; end if;

  insert into fin_exchange_rates (tenant_id, currency, rate_date, rate)
  select t, c, v_live, r from (values ('USD', 3.75), ('EUR', 4.05), ('AED', 1.0211)) x(c, r) where c <> v_cur
  on conflict (tenant_id, currency, rate_date) do update set rate = excluded.rate;

  select b.id, b.account_id into v_bank, v_led from fin_bank_accounts b join fin_accounts a on a.id = b.account_id
    where b.tenant_id = t and a.code = '1010' and b.active limit 1;
  if v_bank is null then raise notice 'No bank account on ledger account 1010; no statement added.'; return; end if;

  select id into v_st from fin_bank_statements where tenant_id = t and bank_account_id = v_bank and file_name = 'demo-statement.csv';
  if v_st is null then
    insert into fin_bank_statements (tenant_id, bank_account_id, file_name, from_date, to_date, closing_balance, lines_added)
    values (t, v_bank, 'demo-statement.csv', v_live, v_live + 9, 255735, 3) returning id into v_st;
  end if;

  -- The fingerprint is built exactly as src/lib/finance/bank/parse.ts builds it: date|amount|text|balance.
  insert into fin_bank_statement_lines (tenant_id, statement_id, bank_account_id, line_date, description, reference, amount, balance, fingerprint)
  select t, v_st, v_bank, d, txt, ref, amt, bal,
         d::text || '|' || to_char(amt, 'FM999999999990.000') || '|' || lower(txt) || '|' || to_char(bal, 'FM999999999990.000')
  from (values
    (v_live, 'Opening deposit', null::text, 250000::numeric, 250000::numeric),
    (v_live + 5, 'Monthly account fee', null, -15, 249985),
    (v_live + 9, 'Transfer from customer INV-DEMO', 'TRF-55120', 5750, 255735)
  ) x(d, txt, ref, amt, bal)
  on conflict (tenant_id, bank_account_id, fingerprint) do nothing;

  select id into v_line from fin_bank_statement_lines where tenant_id = t and bank_account_id = v_bank and status = 'open' and description = 'Opening deposit' limit 1;
  select l.id into v_entry_line from fin_entry_lines l join fin_entries e on e.id = l.entry_id
    where l.tenant_id = t and l.account_id = v_led and l.debit = 250000 and e.source_ref = 'JV-DEMO-0001'
      and not exists (select 1 from fin_bank_matches m where m.entry_line_id = l.id) limit 1;
  if v_line is not null and v_entry_line is not null then
    perform fin_bank_match(t, v_line, array[v_entry_line], null);
  end if;
end $seed$;
