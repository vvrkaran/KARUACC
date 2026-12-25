-- LOAN PAYOUT PER COMPANY (owner: "in the loan screen, share split by amount is important, rest all not necessary
-- (in the company we have a setting like Payout - Full Cash or other accounts)"): Settings > Companies > "Loan payout"
--   cash   = Full Cash (DEFAULT): the loan form pays the whole net amount from the Cash head; no Payout / Accounting tabs
--   choose = Choose each time: after the shares a Payout window asks Cash / bank lines (cheque no.)
-- A screen choice only: save_loan still takes whatever payout lines the form sends (checks unchanged).
alter table companies add column if not exists loan_payout text not null default 'cash';
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'companies_loan_payout_chk') then
    alter table companies add constraint companies_loan_payout_chk check (loan_payout in ('cash', 'choose'));
  end if;
end $$;
