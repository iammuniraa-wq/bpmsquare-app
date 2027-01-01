-- Acceptance checks of the ledger functions (docs/design/finance.md). Run after 0320 (and, when they exist, 0321 to 0324)
-- in the SQL editor, on any database with a demo workspace. It works inside one block that ALWAYS ends with an error, so
-- nothing is kept:
--   "FINANCE CHECK PASSED (nothing was kept)"  = all good
--   "CHECK n FAILED: ..." or any other error   = tell the developer
-- Not covered here because it needs two sessions: two postings at the same moment get consecutive JE numbers (advisory lock).

do $$
declare
  t uuid; acc uuid; u1 uuid := gen_random_uuid(); u2 uuid := gen_random_uuid();
  a_bank uuid; a_ar uuid; a_rev uuid; a_rent uuid; a_accr uuid;
  e1 uuid; e2 uuid; r1 uuid; j uuid; p uuid; v numeric; v2 numeric; n int; s text; ok boolean;
  inv uuid; bk uuid; it uuid; pay uuid; al uuid;
begin
  select id into t from tenants where is_demo order by created_at limit 1;
  if t is null then raise exception 'No demo workspace found'; end if;

  if not exists (select 1 from fin_books where tenant_id = t) then
    perform fin_setup(t, jsonb_build_object('base_currency', 'SAR', 'fy_start_month', 1, 'go_live_date', date_trunc('year', now())::date,
      'country', 'SA', 'vat_scheme', 'ksa', 'owner', 'bpmsquare', 'settings', '{}'::jsonb),
      '[{"code":"1010","name":"Bank","type":"asset","subtype":"current_asset","control":"bank"},
        {"code":"1100","name":"Trade receivables","type":"asset","subtype":"current_asset","control":"ar"},
        {"code":"2030","name":"Accrued expenses","type":"liability","subtype":"current_liability"},
        {"code":"4000","name":"Sales revenue","type":"income","subtype":"revenue"},
        {"code":"6010","name":"Rent","type":"expense","subtype":"operating_expense"},
        {"code":"6220","name":"Rounding","type":"expense","subtype":"other_expense"}]'::jsonb,
      '[{"role":"ar","code":"1100"},{"role":"revenue","code":"4000"},{"role":"rounding","code":"6220"}]'::jsonb, '[]'::jsonb, null);
  end if;
  update fin_books set owner = 'bpmsquare', status = 'active', go_live_date = least(go_live_date, date_trunc('year', now())::date),
         settings = settings || '{"allow_own_approval": false, "journal_approval": "always"}'::jsonb where tenant_id = t;
  update fin_periods set status = 'open' where tenant_id = t and current_date between start_date and end_date;
  select id into a_bank from fin_accounts where tenant_id = t and code = '1010';
  select id into a_ar from fin_accounts where tenant_id = t and code = '1100';
  select id into a_rev from fin_accounts where tenant_id = t and code = '4000';
  select id into a_rent from fin_accounts where tenant_id = t and code = '6010';
  select id into a_accr from fin_accounts where tenant_id = t and code = '2030';
  if a_bank is null or a_ar is null or a_rev is null or a_rent is null or a_accr is null then
    raise exception 'The demo chart of accounts lacks 1010, 1100, 2030, 4000 or 6010';
  end if;
  insert into accounts (tenant_id, ref, name, type) values (t, 'ZZ-CHK-ACC', 'ZZ finance check customer', 'direct') returning id into acc;

  -- 1: a balanced entry posts with a JE number
  e1 := fin_post(t, jsonb_build_object('entry_date', current_date, 'source_type', 'journal', 'event', 'journal.manual', 'controller', true),
        jsonb_build_array(jsonb_build_object('account_id', a_rent, 'debit', 100), jsonb_build_object('account_id', a_bank, 'credit', 100)), null, null);
  select ref into s from fin_entries where id = e1;
  if s !~ '^JE-\d{6}$' then raise exception 'CHECK 1 FAILED: entry number %', s; end if;

  -- 2: an unbalanced entry is refused
  ok := false;
  begin
    perform fin_post(t, jsonb_build_object('entry_date', current_date, 'source_type', 'journal', 'event', 'journal.manual', 'controller', true),
      jsonb_build_array(jsonb_build_object('account_id', a_rent, 'debit', 100), jsonb_build_object('account_id', a_bank, 'credit', 99)), null, null);
  exception when others then ok := sqlerrm like '%FN001%';
  end;
  if not ok then raise exception 'CHECK 2 FAILED: an unbalanced entry was accepted'; end if;

  -- 3: the ledger cannot be changed, not even by this session
  perform set_config('bpm.fin_writer', 'off', true);
  ok := false;
  begin
    update fin_entry_lines set debit = debit + 1 where entry_id = e1;
  exception when others then ok := sqlerrm like '%FN007%';
  end;
  if not ok then raise exception 'CHECK 3 FAILED: a posted line was changed'; end if;
  ok := false;
  begin
    delete from fin_entries where id = e1;
  exception when others then ok := sqlerrm like '%FN007%';
  end;
  if not ok then raise exception 'CHECK 3 FAILED: a posted entry was deleted'; end if;

  -- 4: a receivable line needs a customer of this workspace
  ok := false;
  begin
    perform fin_post(t, jsonb_build_object('entry_date', current_date, 'source_type', 'journal', 'event', 'journal.manual', 'controller', true),
      jsonb_build_array(jsonb_build_object('account_id', a_ar, 'debit', 50), jsonb_build_object('account_id', a_rev, 'credit', 50)), null, null);
  exception when others then ok := sqlerrm like '%FN005%';
  end;
  if not ok then raise exception 'CHECK 4 FAILED: a receivable line without a customer was accepted'; end if;
  ok := false;
  begin
    perform fin_post(t, jsonb_build_object('entry_date', current_date, 'source_type', 'journal', 'event', 'journal.manual', 'controller', true),
      jsonb_build_array(jsonb_build_object('account_id', a_ar, 'debit', 50, 'party_type', 'account', 'party_id', gen_random_uuid()),
                        jsonb_build_object('account_id', a_rev, 'credit', 50)), null, null);
  exception when others then ok := sqlerrm like '%FN005%';
  end;
  if not ok then raise exception 'CHECK 4 FAILED: a customer of another workspace was accepted'; end if;

  -- 5: reversal mirrors the entry, links both ways, and happens once
  r1 := fin_reverse(t, e1, current_date, null, 'check');
  select coalesce(sum(debit), 0), coalesce(sum(credit), 0) into v, v2 from fin_entry_lines where entry_id in (e1, r1) and account_id = a_rent;
  if v <> v2 then raise exception 'CHECK 5 FAILED: rent after reversal % / %', v, v2; end if;
  if (select reversed_by_id from fin_entries where id = e1) is distinct from r1 then raise exception 'CHECK 5 FAILED: the entry does not point to its reversal'; end if;
  ok := false;
  begin
    perform fin_reverse(t, e1, current_date, null, 'again');
  exception when others then ok := true;
  end;
  if not ok then raise exception 'CHECK 5 FAILED: an entry was reversed twice'; end if;

  -- 6: a manual journal needs a second person; own approval is refused until allowed
  insert into fin_journals (tenant_id, ref, journal_date, description, status, created_by)
  values (t, 'ZZ-CHK-J1', current_date, 'check', 'submitted', u1) returning id into j;
  insert into fin_journal_lines (tenant_id, journal_id, line_no, account_id, debit, credit, party_type, party_id, due_date) values
    (t, j, 1, a_ar, 1150, 0, 'account', acc, current_date - 45), (t, j, 2, a_rev, 0, 1150, null, null, null);
  ok := false;
  begin
    perform fin_post_journal(t, j, u1, true);
  exception when others then ok := sqlerrm like '%FN011%';
  end;
  if not ok then raise exception 'CHECK 6 FAILED: the maker approved their own journal'; end if;
  e2 := fin_post_journal(t, j, u2, true);
  if (select status from fin_journals where id = j) <> 'posted' then raise exception 'CHECK 6 FAILED: journal not posted'; end if;

  -- 7: the receivable line made an open item, aged 31-60 days
  select count(*), max(bucket) into n, v from fin_ageing(t, 'ar', current_date) where party_id = acc;
  if n <> 1 or v <> 2 then raise exception 'CHECK 7 FAILED: % open items, bucket %', n, v; end if;

  -- 8: the trial balance balances
  select coalesce(sum(closing), 0) into v from fin_trial_balance(t, date_trunc('year', now())::date, current_date, null, null, null);
  if v <> 0 then raise exception 'CHECK 8 FAILED: trial balance out by %', v; end if;

  -- 9: a closed period refuses a manual journal but a document moves to the next open period
  select id into p from fin_periods where tenant_id = t and current_date between start_date and end_date;
  perform fin_set_period(t, p, 'closed', u2);
  ok := false;
  begin
    perform fin_post(t, jsonb_build_object('entry_date', current_date, 'source_type', 'journal', 'event', 'journal.manual'),
      jsonb_build_array(jsonb_build_object('account_id', a_rent, 'debit', 10), jsonb_build_object('account_id', a_accr, 'credit', 10)), null, null);
  exception when others then ok := sqlerrm like '%FN002%';
  end;
  if not ok then raise exception 'CHECK 9 FAILED: a journal posted into a closed period'; end if;
  e2 := fin_post(t, jsonb_build_object('entry_date', current_date, 'source_type', 'invoice', 'source_id', gen_random_uuid(), 'event', 'invoice.issue'),
        jsonb_build_array(jsonb_build_object('account_id', a_ar, 'debit', 10, 'party_type', 'account', 'party_id', acc),
                          jsonb_build_object('account_id', a_rev, 'credit', 10)), null, null);
  if not (select date_shifted and entry_date > current_date from fin_entries where id = e2) then
    raise exception 'CHECK 9 FAILED: the document was not moved to the next open period';
  end if;

  -- 10: the balance check at commit catches lines written around fin_post
  perform set_config('bpm.fin_writer', 'on', true);
  ok := false;
  begin
    insert into fin_entry_lines (tenant_id, entry_id, line_no, entry_date, account_id, debit, credit)
    values (t, e2, 99, (select entry_date from fin_entries where id = e2), a_rent, 5, 0);
    set constraints all immediate;
  exception when others then ok := true;
  end;
  if not ok then raise exception 'CHECK 10 FAILED: an unbalanced line was kept'; end if;

  -- 11-14: receivables (0321). Skipped on a database without it.
  if to_regclass('public.fin_payments') is not null then
    perform set_config('bpm.fin_writer', 'off', true);
    insert into invoices (tenant_id, account_id, ref, status, total) values (t, acc, 'ZZ-CHK-INV', 'sent', 1000) returning id into inv;
    select id into bk from fin_bank_accounts where tenant_id = t and account_id = a_bank;
    if bk is null then
      insert into fin_bank_accounts (tenant_id, name, kind, account_id, currency) values (t, 'ZZ check bank', 'bank', a_bank, (select base_currency from fin_books where tenant_id = t)) returning id into bk;
    end if;
    perform fin_post(t, jsonb_build_object('entry_date', current_date, 'source_type', 'invoice', 'source_id', inv, 'event', 'invoice.issue', 'source_ref', 'ZZ-CHK-INV'),
      jsonb_build_array(jsonb_build_object('account_id', a_ar, 'debit', 1000, 'party_type', 'account', 'party_id', acc),
                        jsonb_build_object('account_id', a_rev, 'credit', 1000)),
      jsonb_build_array(jsonb_build_object('control', 'ar', 'party_type', 'account', 'party_id', acc, 'doc_type', 'invoice', 'doc_id', inv, 'doc_ref', 'ZZ-CHK-INV', 'amount', 1000, 'amount_base', 1000)),
      '[]'::jsonb);
    select id into it from fin_open_items where tenant_id = t and doc_id = inv;

    -- 11: a receipt of 400 allocated to the invoice writes the mirror payment row and makes the invoice partial
    pay := fin_post_payment(t, jsonb_build_object('direction', 'in', 'party_type', 'account', 'party_id', acc, 'payment_date', current_date,
             'bank_account_id', bk, 'amount', 400, 'method', 'bank_transfer'),
           jsonb_build_object('header', jsonb_build_object('event', 'payment.in'),
             'lines', jsonb_build_array(jsonb_build_object('account_id', a_bank, 'debit', 400), jsonb_build_object('account_id', a_ar, 'credit', 400, 'party_type', 'account', 'party_id', acc)),
             'items', jsonb_build_array(jsonb_build_object('control', 'ar', 'party_type', 'account', 'party_id', acc, 'amount', -400, 'amount_base', -400))),
           jsonb_build_array(jsonb_build_object('item_id', it, 'amount', 400)), u1);
    perform set_config('bpm.fin_writer', 'off', true);
    select paid_amount, status into v, s from invoices where id = inv;
    if v <> 400 or s <> 'partial' then raise exception 'CHECK 11 FAILED: invoice shows % / %', v, s; end if;
    if not exists (select 1 from invoice_payments where invoice_id = inv and fin_allocation_id is not null and amount = 400) then
      raise exception 'CHECK 11 FAILED: no mirror payment row';
    end if;

    -- 12: a posted invoice refuses a change of amount and a direct payment row
    ok := false;
    begin update invoices set total = 900 where id = inv; exception when others then ok := sqlerrm like 'FN006%'; end;
    if not ok then raise exception 'CHECK 12 FAILED: the total of a posted invoice changed'; end if;
    ok := false;
    begin insert into invoice_payments (tenant_id, invoice_id, amount, paid_on) values (t, inv, 1, current_date); exception when others then ok := sqlerrm like 'FN006%'; end;
    if not ok then raise exception 'CHECK 12 FAILED: a payment row was written around the receipt'; end if;

    -- 13: undoing the allocation gives the money back to the invoice and removes the mirror row
    select id into al from fin_allocations where tenant_id = t and debit_item_id = it and status = 'active';
    perform fin_unallocate(t, al, u1);
    perform set_config('bpm.fin_writer', 'off', true);
    select paid_amount, status into v, s from invoices where id = inv;
    select open_amount into v2 from fin_open_items where id = it;
    if v <> 0 or s <> 'sent' or v2 <> 1000 then raise exception 'CHECK 13 FAILED: % / % / open %', v, s, v2; end if;
    if exists (select 1 from invoice_payments where invoice_id = inv) then raise exception 'CHECK 13 FAILED: the mirror row is still there'; end if;

    -- 14: more than what is open is refused
    ok := false;
    begin perform fin_allocate(t, it, (select open_item_id from fin_payments where id = pay), 5000, current_date, u1, null);
    exception when others then ok := sqlerrm like 'FN010%'; end;
    if not ok then raise exception 'CHECK 14 FAILED: an over-allocation was kept'; end if;
  end if;

  raise exception 'FINANCE CHECK PASSED (nothing was kept)';
end $$;
