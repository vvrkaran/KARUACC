# Loan & Accounts app (modernised Clipper/DBF DOS program)

The owner is a business user, new to development. Explain decisions in plain words, work in small steps, and say
exactly what to do for anything only they can do (Supabase password, GitHub login). Do not ask them to paste SQL if the
Supabase CLI can apply it.

## Stack
- Supabase (Postgres + Auth + RLS). Business rules live in the DATABASE (security definer functions); the front end only calls them.
- Front end: `web/` static PWA, vanilla JavaScript ES modules, NO build step, no framework. supabase-js from a CDN.
  Hosted on Cloudflare Pages from GitHub (a push publishes it). Phone, tablet and web layouts; breakpoint 760px.
- `web/config.js` holds the Supabase URL and PUBLISHABLE key only. NEVER put a service_role / secret key in the app or repo. Do not overwrite the owner's config.js.
- Migrations in `supabase/migrations/` (timestamp names). They must be SAFE TO RE-RUN (create or replace, if not exists, drop if exists).
  Prefer adding a new migration over editing an applied one (edit only if the change stays re-run safe).
- Supabase blocks bare `DELETE`/`UPDATE` without WHERE (use `truncate` for temp tables).
- When web files change: add new files to `FILES` in `web/sw.js` and bump its cache version `V`.
- Test data only for now. No real customer data until the owner says go-live.

## Business rules already decided (do not change without asking)
- Company types INDIVIDUAL, COMMON (has branches), BRANCH. `business` is LOANS or ACCOUNTS (accounts only: vouchers, journals, reports). Common is always LOANS; a branch follows its common company.
- A BRANCH has no loans/collections/parties of its own; it has vouchers, journals, reports, and receives its share of the Common company's loan/collection postings (percentage mode, different % per branch totalling 100, whole rupees, MANUAL rounding adjustments, a mismatch blocks saving).
- Ledger accounts and account heads are COMMON to all companies; parties are company specific. 8 account heads: Cash, Loan, Interest, Document charges, Collections, Mediator commission, Pending loans, Loan write-off (one-time setup).
- Each account belongs to a group; each group sits on one of 9 FIXED chart lines (read-only): 1 Current Assets (BS/WC), 2 Fixed Assets (BS/BS), 3 Current Liabilities (BS/WC), 4 LongTerm Liabilities (BS/BS), 5 Capital Accounts (BS/BS), 6 Trading A/C (TPL/TPL), 7 Income (PL/PL), 8 Expenses (PL/PL), 9 NonOperative Inc/Exp (PL/NPL). REPTYPE picks the report, SUBTYPE the section (WC = Working Capital report). Ledger `nature` is derived from the group.
- Money lives in `postings` (Dr positive, Cr negative, every row has `fy_id`); all writes go through `repost_source` (delete-and-repost per source; per-company balance check; role, access, period lock and financial-year status checks).
- Financial years live INSIDE one company: OPEN -> CLOSING (only admin/manager may post) -> FINALIZED (admin only). Opening balances carry forward by "Transfer opening balances" (source 'opening'; carried postings are not counted twice in reports - see `counts_in_cumulative`). Profit & loss is closed to Capital MANUALLY with a Journal; the transfer refuses until it is closed.
- Loans (migrations 015, 016; screen follows the owner's design canvas: web / tablet / phone): dues repeat EVERY N DAYS (frequency DAYS + every_days 1-365; chips week/10/15 days) or MONTHLY; max 100 dues (warning over 50). Interest and document charges are DEDUCTED AT PAYOUT, the borrower repays the loan amount in dues (equal whole rupees, last due takes the rest, editable, add/delete rows). Payout may be split Cash + Bank(s), each line with a ref (cheque no.) used in the posting narration. Postings are GROSS: Loan Dr amount / payout lines Cr / Cash Cr int+doc, then Cash Dr / Interest Cr and Cash Dr / Documents Cr. Common company: shares go ONLY to the branches (Common keeps nothing), % typed on each loan (no saved ratio), whole rupees, the whole loan posts to the branches. Loan amounts are whole rupees. Every edit/delete stores the old loan in `loan_history`.
- Opening balances (migration 014): first year typed in; later years = previous closing, a typed difference is stored as 'opening_adj'. Editable in any year incl. Finalized (admin/manager). May be out of balance; the Balance Sheet shows "Difference in opening balances".
- Loan number: one globally unique running number across all companies (plain sequence, gaps OK); head loan and each branch child loan get own numbers linked to the head. A party may have 2-3 loans but the loan date is unique per (company, party, loan date). Loans and collections span years (no year on the loan; a collection posts on its own date; dues allocated oldest first across years).
- Users see only assigned companies (admin sees all). Roles: admin, manager, agent, viewer.
- Every account choice uses the searchable picker (like the party picker).
- Account (ledger) CODES are NOT shown on screens (lists, pickers, reports, dashboard); only the Ledger accounts edit form shows the code field. Typing a code in a picker still finds the account. Party IDs stay visible.
- Voucher books (setting `books` in web/display.js, per device, Aa box): "cash" = Cash book only (no Cash/Bank switch on the Vouchers screen; bank money is a line with the bank as Particulars; no cv/bv marks) or "cashbank" (default) = Cash and Bank books, ledger lines marked cv / bv, journals jv N. Ledger Particulars = the OTHER account (migration 020 rpt_ledger: vtype, book, contra, jno): in a book's own ledger the line's account, elsewhere the book; journals/loans the other side ("X + N more"). Helpers `ledgerLine`, `voucherName`.
- Balance Sheet / Working Capital, a balance on the other side (setting `neg` in web/display.js, per device; also chosen on the Dashboard and Reports): "brackets" (default, stays on its side as (amount)), "group" (a group whose total is on the other side moves there whole - old DOS way), "account" (each such account moves, under its group). Shared helper `arrangeNegatives`. P&L always splits accounts by side.
- Display (web/display.js, per device in localStorage): text size Auto (Large 115% on laptop >=1100px, Normal on phone) / Normal / Large / Extra large 130% via CSS zoom on body; screens choose layout from window.innerWidth / window.appZoom. Colour themes High contrast (suggested for weak eyesight), Ledger paper, Standard, Dark. ALL colours in CSS and inline styles use the theme variables (var(--ink), --muted, --accent, --card, --line ...); never write a fixed hex colour. Laptop uses the full screen width.
- Old DOS accounts import (migration 018): the DBF files are read IN THE BROWSER (web/import.js) by the admin and sent to admin-only functions; real data never goes into the repo. Each old SITE = one company. LEDGER: ACCODE = cash/bank book, ACC = other account, TRTYPE 1 = other account Dr (money out of the book), 2 = Cr; grouped into one voucher per (company, date, book). ACBAL.ACOPBAL = opening balance, CLBAL is used to prove the import (every account must match). ACMAST TNGST 'BANK VCHER' = kind Bank. Import first CLEARS all accounts data (postings, vouchers, journals, loans, openings, heads, ledgers, groups); companies, parties, users stay.
- Dashboard (migration 019, web/dashboard.js, first menu item): tiles Balance Sheet / Working Capital / Profit & Loss as on one date (P&L from the year start). Each statement shows GROUPS closed (with totals); tap a group to open its accounts (A/C heads), an account for its ledger (year start .. as on), a ledger line for the whole voucher / journal (rpt_entry), an account there for its ledger; a path at the top goes back. "Open in the Vouchers screen" jumps to that book and date (own company only).
- Voucher screen (migration 017) is a traditional cash / bank book: Dr = received, Cr = paid. Ruled like a paper book: Opening balance b/d, the lines, Total row (Dr total / Cr total, opening included), then Closing balance at the bottom (Dr total - Cr total, on the Dr side when positive, double rule); no ₹ on book figures, no Dr/Cr sentence under the lines. Laptop (>=1100px): No / Particulars / Dr / Cr / Narration / Bill; phone and tablet: No / Particulars / Dr / Cr only; small ✎ (narration) and 📎 (bill) marks under the line number, both opened from the marks or the line menu (…); narration edited in a small sheet. One bill (photo or PDF, max 5 MB, photos shrunk to 1600px JPEG) per voucher line, kept in the PRIVATE storage bucket `bills` at `<company id>/<file>`; opened with a 5-minute signed link.

## Done so far
Companies/branches, heads, ledger/groups/chart, vouchers, journals, financial years + opening transfer, users + company access, reports (Day book, Ledger, P&L with Trading, Balance Sheet, Working Capital), opening balances, loan entry (migrations 015-016, `web/loans.js`), voucher bills (migration 017), display settings, import of the old DOS ACCOUNTS files (migration 018, Settings > Import (old DOS), `web/import.js`), Dashboard with drill-down to ledger and voucher (migration 019, `web/dashboard.js`).

## Next
1. Loans, still to do: mediator commission, pending loans, loan write-off; block or limit loan edits once collections exist.
2. Collection entry (by date / by loan, branch split by due ratio, offline sync, heads Cash + Collections).
3. DBF -> Supabase import of the LOANS side (parties, loans, collections; accounts files are done: GROUP/ACMAST/ACBAL/LEDGER; merge year-wise companies by loan number; list clashes, never silently merge) and a parallel run.
4. Update the Development Design Document with the decisions above.

## Working rules
- After a change: run the database tests in `tests/` if the database changed; check the screens at ~1280px and ~390px wide and the browser console for errors.
- Tell the owner in plain words what changed and what they must do (usually: push, and `supabase db push`).
- The old DOS program is documented by the owner; ask instead of guessing when behaviour is unclear.

## How changes reach the live system (browser-only workflow)
- Work happens in Claude Code on the web (no install on the owner's laptop): Claude Code edits the repository, pushes a BRANCH and opens a pull request. The owner reviews and clicks Merge on GitHub.
- Merging to `main` publishes the web app (Cloudflare Pages) and, when `supabase/migrations/` changed, the GitHub Action `.github/workflows/supabase-migrate.yml` applies the new migrations to Supabase (`supabase db push`).
- So: a database change = add ONE new migration file with the next timestamp (20260101000015_..., then 16, ...). Do not renumber or rewrite applied files. Never put keys or passwords in files; the Action uses GitHub secrets SUPABASE_ACCESS_TOKEN, SUPABASE_DB_PASSWORD, SUPABASE_PROJECT_ID.
- The cloud session usually cannot reach the owner's Supabase. Do NOT try to run `supabase db push` there. If a local Postgres is available run `tests/`; otherwise say clearly that the database tests were not run and review the SQL twice.
- In every pull request description say, in plain words: what changed, which screens to try, whether a migration is included, and what could go wrong.
