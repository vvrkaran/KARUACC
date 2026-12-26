# Plan: "Collected On" vs "Posting Date" in Collections

Status: **plan only**. No migration, no change to any record. Written from the code as it is on main after PR 327
(latest migration 130).

---

## 0. What the code does today (important findings)

1. **There is no Monday / weekly setting anywhere today.** The app has ONE date per collection: `collections.coll_date`.
   The "Monday" practice is the staff's habit (they open Monday's sheet and type the whole week there); the app does
   not know it. So "Posting Date" is not something to rename: it is `coll_date` as it is used now.
2. **One sheet = one company + one date.** `collection_days (company_id, coll_date)` holds the version;
   `collections` is unique on `(company_id, coll_date, line_no)`. The day's accounting posting is ONE posting per
   company per date (`post_collection_day`, source 'collection'), split to branches.
3. **Almost all loan analytics read collections through three internal helpers**:
   `loan_rpt_colls` (every loan report, branch shares), `loan_due_alloc` (which due a receipt paid, the paid-on date,
   days late) and `rpt_loan_flows` (the "Rate now" / "Rate realized" sums). Changing which date these return moves most
   of the analytics in one place.
4. **The phone approval queue already exists** (migrations 100, 101: "My collections" for agents, offline, "Approve
   collections" for admin / manager). Its `agent_collections.coll_date` is already the date the money was collected.
   Part B is an extension, not a new build.
5. **There is no penalty and no interest-on-overdue calculation** in the app (interest and documents are deducted at
   payout). "Interest / penalty driven by Collected On" therefore means: days late, overdue ageing, NPA, rate now /
   realized (IRR), last paid, closed on.
6. **No cheque register exists.** Mode "Bank" (code CHEQUE) is only a label on a collection line. Part C is new.

---

## 1. Schema & migration plan

### 1.1 The decision that makes it zero-impact: a NULLABLE column, read through COALESCE

```sql
alter table collections add column if not exists collected_on date;          -- null = same as coll_date
alter table agent_collections ...                                             -- nothing: its coll_date already IS collected on
```

- Adding a nullable column with no default is **instant** (no table rewrite, no row is touched).
- **No backfill UPDATE.** Every function reads `coalesce(c.collected_on, c.coll_date)`. Old rows keep NULL and
  behave exactly as today. This is safer than `update ... set collected_on = coll_date`, because that update would:
  - be **refused** by the trigger `collections_import_lock` for every imported row (it blocks any change to DOS rows),
  - need `app.loan_import` switched on to get through, and
  - rewrite every row of the biggest table in one go (locks, a long transaction on the live system).
- New lines always store collected_on (the screen sends it; `save_collections` fills `coll_date` when it is missing).

Constraints (new migration, re-run safe):

```sql
alter table collections drop constraint if exists collections_collected_chk;
alter table collections add constraint collections_collected_chk
  check (collected_on is null or collected_on between coll_date and coll_date + 31) not valid;   -- never BEFORE the posting date; the real limit is the setting (1.2)
alter table collections validate constraint collections_collected_chk;                              -- every old row is null: passes
create index if not exists collections_collected_idx on collections (company_id, (coalesce(collected_on, coll_date)));
```

The expression index serves the Collections report "by Collected on" (From – To). The loan reports go through
`loans` → `collections (loan_id)`, which is already indexed, so they need nothing new.

### 1.2 The posting date is the USER'S choice; the app only checks the gap

Owner: "it is the user's decision in the Collections screen which posting date, regardless; no automatic; we only
validate the posting date vs Collected On difference".

- **No automatic Monday, no weekly / daily company setting.** The posting date is simply the date of the
  Collections sheet the user opens (as today). The user decides: Monday's sheet for the whole week, or any other day.
- Each line has its own Collected On (default: see 3.2).
- **The only rule: the gap.** A new App setting (per workspace, like the other Collections settings) `collgap`
  = "Collected On may be up to N days AFTER the posting date" (0 – 31; never before it; owner: "only 6 days after"):
  - **0 = off (DEFAULT):** Collected On = the posting date, the column is hidden, nothing changes for anyone. This is the
    rollback switch too.
  - **6** (the owner's choice when switched on): a line on the Monday 21/12 sheet may be collected 21/12 – 27/12; 20/12 (before) or 28/12 (7 days after) is refused.
- Checked in `save_collections` (the database, so the phone approval and the cheques obey it too) and live on screen.
- Key added to `app_setting_keys()`, display.js normDisplay / WS_KEYS, docs/SETTINGS.md (Settings > Collections).

### 1.3 Posting Date and Collected On, the rules

| Rule | Where |
|---|---|
| Posting Date = the sheet's date (`coll_date`). Unchanged meaning: the accounts, the Cash book, period lock and financial-year checks use it. | existing |
| Collected On from the posting date to N days after it (setting `collgap`, 6); never before; with 0 it equals the posting date. | save_collections + the screen |
| Collected On never before the loan date; never later than today + 1 (India just after midnight, as agent_coll_save already allows). | save_collections, loans_coll_guard |
| No other rule: a gap across 31/03 is allowed (the accounts follow the posting date, the loan reports the collected date). | – |
| Manual override of the Posting Date = moving the line to another sheet (a line belongs to one sheet). | screen |

### 1.4 Part C tables (cheques)

```sql
create table if not exists loan_cheques (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null default ws_default(),
  company_id uuid not null references companies(id),
  loan_id uuid not null references loans(id) on delete restrict,
  party_id uuid not null references parties(id),
  cheque_no text not null, bank text, amount numeric(14,2) not null check (amount > 0),
  cheque_date date not null,               -- the date on the cheque
  present_on date not null,                -- next presentation date (starts = cheque_date); the alert date
  status text not null default 'PENDING' check (status in ('PENDING','COLLECTED','BOUNCED','CANCELLED')),
  collection_id uuid references collections(id) on delete set null,   -- the line it became
  bounce_charge numeric(14,2), note text,
  created_by uuid, created_at timestamptz default now(), decided_by uuid, decided_at timestamptz
);
create table if not exists loan_cheque_log (cheque_id uuid, at timestamptz, by uuid, action text, old_date date, new_date date, note text);
create index if not exists loan_cheques_alert on loan_cheques (company_id, present_on) where status = 'PENDING';
```

Like `agent_collections`: RLS on, no direct access, only functions (`cheque_save`, `cheque_list(company, to)`,
`cheque_collected(ids, collected_on)`, `cheque_bounced(id, charge, note)`, `cheque_reschedule(id, new_date, note)`,
`cheque_cancel`). An Activity-log trigger (rule: every new money table gets one). Bounce charges are **recorded
only** in the first step (a label like NPA); posting them needs a new head "Bounce charges" (later, if wanted).

---

## 2. Impact audit: every place that reads the collection date

"POST" = stays on the Posting Date (`coll_date`). "COLL" = switches to `coalesce(collected_on, coll_date)`.
(Latest definition of each function; migration numbers in brackets.)

### 2.1 Database: accounting and the sheet (stay on POST)

| Function / table | Why it stays |
|---|---|
| `collections` unique (company, coll_date, line_no), `collection_days` | the sheet is per posting date |
| `save_collections` (117), `save_collections_day` (062) | saves a sheet; ADD: store / check collected_on (1.3) |
| `post_collection_day`, `post_collection_later`, `clean_imported_collections` (117) | the accounts post by posting date |
| `coll_split_parts` (117) and the running total in `loan_rpt_colls` (061) | branch split ORDER: keep posting date + line_no in BOTH, so the reports' branch shares and the postings still agree to the rupee |
| `collection_context` (100) day lines, `rpt_my_recent` (110), `act_day` (070) | open / log the sheet; ADD collected_on to the line data |
| `rpt_loan_days` (054, calendar Collections marks) | the calendar shows what was posted that day |
| `collections_import_lock` (057), `delete_loan` (062), `loan_collected` (034) | no date meaning (totals / the sheet) |
| `import_loans_*` (082, 083) | the import leaves collected_on NULL (= the old date) |

### 2.2 Database: loan analytics (switch to COLL)

| Function | What changes for the user |
|---|---|
| `loan_rpt_colls` (061) | returns `coll_date` = collected on (and a new `posted_on`); the as-on filter uses collected on |
| `loan_due_alloc` (122) | paid-on date of each due, days late |
| `rpt_loan_status`, `rpt_loan_npa` (078) | last receipt, closed on, NPA since, recovered since NPA |
| `loan_npa` / `npa_days` | oldest unpaid due as on a date |
| `rpt_loan_detail` (121) | Collections list: show Collected on (and Posted on); dues paid on / late |
| `rpt_loan_flows` (061) | Rate now / Rate realized (IRR by the real day) |
| `rpt_loan_due_list`, `rpt_loan_forecast` (061 / 048) | last paid; what is still due |
| `rpt_loan_history` (110) | show both dates |
| `collection_context` 'paid' of other days (100) | the Due / Overdue shown on a line as on its collected-on day |
| `agent_coll_check`, `agent_coll_list`, `agent_coll_approve`, `agent_coll_save` (100, 101) | the agent's date = collected on; approve puts the line on the POSTING sheet of that date (2.4) |
| `loans_coll_guard` (076) | "a loan cannot be dated after its first collection": check both dates |

### 2.3 Database: reports where the user chooses ("by Collected on / by Posting date")

| Function | Default |
|---|---|
| `rpt_collections` (114) (Loan reports > Collections, Loans & Collections drill-down) | Collected on (follow-up); Posting date to tally with the Cash book |
| `rpt_coll_lines` (078) (Common reports collections) | the same choice |

### 2.4 Screens (web/)

| File | Change |
|---|---|
| `collections.js` | new column "Coll. on" (Part A), shown when `collgap` > 0; the sheet's date box is called "Posting date" |
| `agentcoll.js` | the date box stays (it is collected on); approve message says which posting sheet |
| `loanreports.js` (19 uses) | Collections lists: "Collected" and "Posted" columns; the by-date choice in Collections |
| `commonreports.js` (4), `loans.js` (8: Status tab, delete check) | show collected on; the delete check reads counts only |
| `calendar.js`, `recent.js`, `activity.js` | stay on the posting date; tips show collected on |
| `rate.js` | no change (it gets the dates from rpt_loan_flows) |

---

## 3. Workflow and grid design

### 3.1 The flow

```
 Phone (agent)                Cheques (PDC)                  Office
 My collections  ──Waiting──► Approve collections ─┐
   (Collected On = date        (admin / manager)    │
    on the phone)                                   ▼
                    Cheque alert list ──Collected──► Collections sheet of the POSTING DATE (chosen)
                    (present_on ≤ today)             lines: Coll. on Mon..Sun, amount, mode
                      ├─Bounced → status BOUNCED     │
                      └─Present on another date      ▼  Save
                         → present_on moves      post_collection_day(posting date) = ONE posting per sheet
```

Nothing reaches the accounts before the sheet is saved; approving and "Collected" both write into the sheet
through `save_collections_day`, so all the existing checks, the activity log and the branch split apply.

### 3.2 Part A: the Collections grid

- Column order (laptop): No · **Coll. on** · Customer · Loan date · Loan amt · Due · Balance · Amount · Mode · Narration.
  On a DAILY company the column is hidden (Collected On = the sheet date); nothing changes for them.
- Width 70 px, "Mon 21" (weekday + day; the tip shows the full date). Keyboard (same as the other cells):
  - `+` / `-` = a day later / earlier (↑ ↓ keep meaning "line above / below", as in every grid),
    `T` = today, digits type a day of the month (`23`), Enter / Tab accept.
  - Default for a NEW line: the line above's Coll. on; the first line of a sheet: today when today is within posting date .. + N,
    else the posting date.
  - A date more than N days away: refused with a short red note "Collected on: 21/12 to 27/12 for the posting date 21/12" (a date before the posting date or more than N days after).
- The cursor flow does NOT get a new stop: Enter after the date box of the sheet still goes to the first Customer;
  Coll. on is reached by ← from Customer or Alt+O ("collected On"), because most lines just take the default.
- The total row and F6 "Totals per Line / Mode" get a third choice "per Collected day" (Mon … Sun totals).
- Phone: a small "Mon 21" chip under the customer; tap = a date box.

### 3.3 Part B: phone collections

Already built: "My collections" (online / offline) → "Approve collections" → the day's sheet. Changes:

1. The approver chooses the POSTING DATE in "Approve collections" (a date box, default the receipt's own date, as
   today); each receipt goes to that sheet with `collected_on = a.coll_date`; one outside the gap is refused with the reason.
2. The approve list shows "Collected Thu 24/12 → posting 21/12".
3. Fields are already Date | Loan | Amount | Mode | Note | entered by / at. A "reference" (UPI / cheque no.) can go in Note.

### 3.4 Part C: the cheque alert list

- Where: a strip on the Collections screen "Cheques due: 3 · ₹45,000 ›" (only when some are due on or before the
  sheet's last day) and a full list as a pop-up (standard popup.js look): Present on · Customer · Loan · Cheque no ·
  Bank · Amount · actions. Also a "Cheques" tab in Loan reports for the future ones.
- Entering cheques: in the loan form (a "Cheques" button next to the dues: a row per cheque, "Fill from dues"
  makes one per due with the due date and amount) and a "+ Cheque" in the alert list.
- Actions:
  1. **Collected** (date box, default = present_on): adds a line to the sheet of the posting date the user chooses
     (default the sheet open now; Coll. on = the collected date, mode Bank, the cheque no. in the narration), status COLLECTED, collection_id kept.
     If the sheet is open with unsaved lines, the line is added to the screen (saved with the sheet), not behind it.
  2. **Bounced** (charge, note): status BOUNCED, the alert closes; the due stays unpaid (nothing was collected).
  3. **Present on another date** (date, note): present_on moves; the log keeps every move.
- A bounce AFTER it was collected (the bank returns it later): the sheet line is deleted from its sheet (normal sheet
  save: posting redone, activity log), then the cheque is marked BOUNCED. See open question 6.4.

---

## 4. Testing & rollback

### 4.1 Before any change: a baseline

1. On the big made-up data (tbig): dump every loan report for every company and a few as-on dates
   (rpt_loan_status, rpt_loan_npa, rpt_loan_detail for 50 loans, rpt_loan_due_list, rpt_loan_forecast,
   rpt_collections, rpt_coll_lines, rpt_loan_flows, loan_due_alloc) and the postings table (sum per source / date / account).
2. The DB test suite baseline (dbt130.log, 29 expected errors).

### 4.2 Parity (the zero-impact proof)

- After the migration, with `collgap` 0 and every old row NULL: the same dumps must be **identical row by row**
  (the same check that proved migration 078). Postings: identical.
- Timing on tbig: every loan report within 10% of the baseline (coalesce on a column costs nothing measurable;
  measured, not assumed).

### 4.3 Test cases (database tests in tests/ + e2e)

| # | Case | Expected |
|---|---|---|
| T1 | Daily company, save a sheet | collected_on = sheet date; postings as today |
| T2 | Gap 6: Mon–Sun receipts typed on Monday's sheet | ONE posting on Monday = the week total; Loan detail shows each Collected on |
| T3 | **Sunday** 27/12 receipt on the Monday 21/12 sheet (gap 6) | accepted; posted 21/12; days late counted to 27/12 |
| T4 | Gap 6 on the 21/12 sheet: collected 28/12 (7 days after) and 20/12 (1 day before) | both refused with the message; gap 0: any other date refused |
| T5 | Due on Wed, paid Thu, posted Mon before | 1 day late (not -2 or +5) |
| T6 | NPA: oldest unpaid due crosses N days between collected on and posting date | NPA by collected on |
| T7 | Posting 30/03, collected 02/04 (3 days after) | accepted; posted in the old year, the loan reports show 02/04 |
| T8 | Period lock on the posting date | the sheet is locked (posting date decides), whatever the collected dates |
| T9 | Branch shares | branch report shares = branch postings to the rupee (split order by posting date) |
| T10 | Collected on before the loan date | refused |
| T11 | Agent receipt Thursday, approved Saturday | goes to the posting date chosen by the approver, collected_on Thursday, 📱 flag kept |
| T12 | Offline agent receipt sent twice | one receipt (unchanged rule) |
| T13 | Cheque collected | line on the right sheet, status COLLECTED, alert gone |
| T14 | Cheque bounced | status BOUNCED, alert gone, due still unpaid, nothing posted |
| T15 | Cheque presented again 3 times | present_on moves each time; the log has 3 rows; the alert shows on the new date only |
| T16 | Bounce after collected | the line leaves its sheet, posting redone, cheque BOUNCED |
| T17 | Two users: one approves agent receipts into a sheet while another has it open | the second save is refused by the version (unchanged rule) |
| T18 | Imported (DOS) rows | collected_on NULL, untouched; the import lock still refuses changes |
| T19 | Collections report "by Collected on" vs "by Posting date" | the same total over a whole week; different per day |
| T20 | Gap changed 6 → 0 | old lines stay valid (checked only when saved again: then they must equal the posting date, a clear message says so) |

Screens at 1280 and 390 px; console errors; Enter / +/- / Alt+O keys; 50-line sheet speed.

### 4.4 Rollout and rollback

1. **Step 1 (migration A):** the column, the check, the index, the `collgap` setting (default 0), the functions
   reading `coalesce(...)`. Proven by 4.2. Rollback: a migration that puts back the previous function bodies; the
   column can stay (nulls, unused).
2. **Step 2 (screens):** the Coll. on column, only when `collgap` > 0. Rollback: set it back to 0.
3. **Step 3 (migration B):** cheques (new tables only). Rollback: hide the screen; the tables stay empty.
4. Set the gap in ONE test workspace first; run a full week in parallel with the old practice before others.

---

## 5. Load / speed (working rule)

- Migration A: instant (no row rewritten). The loan reports read one more column per collection: no measurable cost
  expected; it will be measured on tbig before the PR (target: within 10%).
- The Collections sheet: one more cell per line, no extra database call (the dates come with the day, as now).
- The cheque strip: one small query per sheet load (indexed on PENDING cheques of the company); the full list only
  on tap.
- Pros: correct days late / NPA / rates while the accounts stay as the user posts them. Cons: two dates to explain to staff; reports
  must say which date they use; when a week is posted on Monday, the Cash book shows the whole week's collections on the
  Monday, so its Tuesday–Sunday balances are higher than the cash really in hand on those days.

---

## 6. Questions for the owner (needed before coding)

1. ~~Which Monday?~~ **Decided:** the user chooses the posting date (the sheet); the app only checks the gap (setting `collgap`). Gap: up to **6 days AFTER** the posting date, never before (owner).
2. ~~Company or workspace level?~~ Workspace App setting (like the other Collections settings).
3. Collections report default: by Collected on or by Posting date?
4. A cheque that bounces after it was collected: delete its line (as planned), or keep the line and add a "bounced"
   reversal (would need negative lines, which the app refuses today)?
5. Bounce charges: record only (as planned) or post to a new "Bounce charges" income account?
6. Should a cheque collected also be allowed in mode Cash / RTGS (cheque replaced by cash)?
