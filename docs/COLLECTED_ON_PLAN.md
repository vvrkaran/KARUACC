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
6. **No cheque register exists.** Mode "Bank" (code CHEQUE) is only a label on a collection line. Part C is a due alert list worked out from the loans (1.4).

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

### 1.4a UPDATE (owner, at the start of step 2): the "DUES LIST MASTER to be collected"

Owner: "We are building a Dues List Master to be collected, which helps the user prior to collections entry. The Dues
List Master can be customised by adding some old dues too. Reschedule the dates if the client opted to postpone
(mutually agreed)." What this changes in Part C below:

- It is a **working list made BEFORE the collections entry** (who is to pay, how much, on which day), not only an alert
  box: Loan menu > **Dues list** (its own screen, the Dues reconciliation look), and the same list in the Collections
  entry screen (the strip + pop-up of 3.4), where its rows become sheet lines.
- **Filled by itself** with the unpaid dues of live loans falling in the chosen week (as planned), **plus OLD DUES added
  by hand**: "+ Add old dues" picks a customer / loan and ticks its overdue dues (or "all overdue"). An added row is
  STORED (due_alerts gets the action `ADDED`, with its expected date), so it stays on the list until it is collected,
  marked Not collected or taken off (Undo).
- **Reschedule (postpone, mutually agreed)** = a new EXPECTED date on the row (the `alert_on` date, with a note and the
  Activity log: old → new). As decided, the loan's own due dates, the days late and NPA do not change; the receipt,
  when it comes, keeps its real Collected On.
- From the list, a row **goes to the sheet** with its Collected On = the expected date (within the posting-date gap of
  step 2), the amount = what is left on the due; Collected-Phone / Collected stay automatic.
- Load: the list is worked out by one function per week and company (like the Forecast); only the hand actions are
  stored, so it costs nothing while it is not open.

**Built (step 3a, migration 134):** the Dues list screen as above, with the table `due_list_marks` (one row per due:
added, expect_on, status, cheque, note) in place of `due_alerts` below; states COLLECTED / PART / PHONE / POSTPONED are
worked out. **Built (step 3b, no migration):** the list in the Collections entry screen (3.4): the strip, F7 pop-up, a row (or all) turning into a sheet line; the row actions stay on the Dues list screen.

### 1.4 Part C: the DUE ALERT list (dues of the coming week)

Owner: "Alert list for dues that fall in the coming week → an alert is cleared by selecting Collected-Cheque, Not
collected, Postpone date. If any phone collection is entered against one in the alert list, it is automatically marked
Collected-Phone." Earlier: "bounce charges not required"; "a postponed date is a 'collected on' change only"; "we derive
this list for approval in the original Collection entry screen".

**The list itself is NOT stored: it is worked out** from the loans: every unpaid due of a LIVE loan whose due date
(or postponed date) falls in the coming week (the sheet's posting date .. + 6 days), with what is still to pay on it
(the same oldest-first figures as the Forecast / collection list, `rpt_loan_due_list`). Only the ACTION taken on a due
is stored, in one small new table:

```sql
create table if not exists due_alerts (
  company_id uuid not null references companies(id),
  loan_id    uuid not null references loans(id) on delete cascade,
  due_no     integer not null,
  action     text not null check (action in ('CHEQUE', 'NOT_COLLECTED', 'POSTPONED')),
  alert_on   date,                 -- POSTPONED: the new date it shows again (the loan's due date does NOT change)
  cheque_no  text, cheque_bank text,
  collection_id uuid references collections(id) on delete set null,   -- CHEQUE: the sheet line it became
  note text, by uuid, at timestamptz not null default now(),
  primary key (loan_id, due_no)
);
create index if not exists due_alerts_co on due_alerts (company_id, alert_on);
```

RLS on, no direct access, only functions; an Activity-log trigger (each action, and every postpone: old → new date).

| State of a due in the list | How it gets there | Clears the alert? |
|---|---|---|
| **Open** | due date in the coming week, nothing done | no |
| **Collected-Cheque** | user: cheque no, bank, Collected On, amount (default what is left on the due) → a line is added to the OPEN SHEET (mode Bank, "Chq <no> <bank>" as narration); saved with the sheet's Save | yes (after Save) |
| **Not collected** | user, with an optional note | yes, and it does NOT come back next week (owner: "clear from the alert list, with the possibility of undo"); Undo puts it back as Open; the due stays unpaid, so it shows as overdue in the loan reports as today |
| **Postponed to <date>** | user: a new date (+ note); the alert leaves this week and comes back on that date. Only the alert's date (the expected Collected On) changes: the due date, the dues list and the days late do not | yes for now; back on the new date |
| **Collected-Phone** | AUTOMATIC: a phone receipt ("My collections", waiting or approved) for the same loan with a date in that week | yes, nothing to do |
| **Collected** | AUTOMATIC (owner: "if a due is entered in Collections and saved, then clear"): a SAVED sheet line for the loan with Collected On in that week (an unsaved line does not count) | yes |

The phone / typed marks are worked out when the list is read (no trigger, nothing stored), so they can never go
wrong when a receipt is changed or deleted: delete the phone receipt and the due is Open again.

Functions: `due_alert_list(company, from, to)` (the dues + their state), `due_alert_set(company, loan, due_no, action,
alert_on, cheque_no, bank, note)`, `due_alert_clear(loan, due_no)` (undo an action); the cheque line itself goes
through the normal sheet save (`save_collections_day`), which then stores `collection_id`.
Admin / manager / agent (as Collections).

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
| `rpt_collections` (114) (Loan reports > Collections, Loans & Collections drill-down) | **Collected on (DEFAULT, owner)**; Posting date one tap away, to tally with the Cash book |
| `rpt_coll_lines` (078) (Common reports collections) | the same choice, default Collected on |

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
 Loans (dues of the coming week, worked out)          Phone (agent, My collections)
          │                                                    │ a receipt for that loan
          ▼                                                    ▼
   DUE ALERT LIST in the Collections entry screen ◄── automatically "Collected-Phone"
          │  per due: Collected-Cheque │ Not collected │ Postpone date
          │
          ├─ Collected-Cheque → a line on THIS sheet (posting date = the sheet, Collected On = the cheque's date)
          ├─ Not collected    → cleared, the due stays unpaid (overdue as usual)
          └─ Postpone         → back in the list on the new date (only the expected Collected On changes)
                     │
 Phone receipts → Approve collections (as today) → lines on the sheet
                     │
                     ▼ Save
   post_collection_day(posting date) = ONE posting per sheet
```

Nothing reaches the accounts before the sheet is saved; cheque lines and approved phone receipts are written into the
sheet through `save_collections_day`, so all the existing checks, the activity log and the branch split apply.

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

### 3.4 Part C: the due alert list in the Collections entry screen

- A strip in the Collections bar: **"Dues this week: 42 open · 18 done ›"** (the week = the sheet's posting date
  .. + 6 days). It is filled AFTER the sheet is on screen, so typing is never held up.
- Tap (or F7) = the standard pop-up (popup.js look) "Dues · <posting date> – <+6 days>": chips Open / Cheque / Phone /
  Not collected / Postponed; a table Due date (and "postponed from …") · Customer · Line · Loan · Due no · To pay ·
  State · actions; filter by Line; Open first, by date.
  - **Collected-Cheque**: a small form on the row (Cheque no, Bank, Collected On (default the due date, within the
    gap), Amount (default what is left)) → Enter adds the line to the sheet below the others (not saved until Save);
    the row shows "Cheque · on the sheet, not saved yet"; after Save "Collected-Cheque".
  - **Not collected**: optional note.
  - **Postpone**: a date box (default + 7 days, the date box rules) and a note.
  - **Undo** on a done row (except Collected-Phone, which follows the phone receipt).
  - Keys: ↑ ↓ rows, C cheque, N not collected, P postpone, U undo, Esc closes.
- **Collected-Phone** rows show 📱 with the agent's name and say whether the receipt is still waiting for approval.
- The phone screen "My collections" can show the same week's open dues as a "To collect" list (optional, later).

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
| T13 | Due on Thu 24/12, sheet 21/12: Collected-Cheque, Save | line on 21/12, Collected On 24/12, mode Bank, the alert shows Collected-Cheque |
| T14 | Not collected | cleared; the due stays unpaid and is overdue after 24/12 in Loan status / NPA as usual |
| T15 | Postponed 24/12 → 31/12 → 07/01 | gone from this week, back on 31/12 and then 07/01; the due date and days late unchanged; 2 Activity log rows |
| T16 | Agent enters a phone receipt for that loan on 23/12 | the due shows Collected-Phone at once; the agent deletes it → the due is Open again |
| T16b | Collected-Cheque added, then the sheet's Save fails (version) | nothing stored; the due is Open again |
| T16d | Due Not collected, then Undo | back to Open in this week's list; Activity log has both |
| T16e | Cash line typed for the loan on 22/12, not saved / saved | Open until saved; after Save "Collected" |
| T16c | A loan with 2 dues in the week, one receipt | the receipt pays the OLDER due (oldest first); the other stays Open |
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
3. **Step 3 (migration B):** the due alert list (one new table `due_alerts`, functions). Rollback: hide the strip; the table stays unused.
4. Set the gap in ONE test workspace first; run a full week in parallel with the old practice before others.

---

## 5. Load / speed (working rule)

- Migration A: instant (no row rewritten). The loan reports read one more column per collection: no measurable cost
  expected; it will be measured on tbig before the PR (target: within 10%).
- The Collections sheet: one more cell per line, no extra database call (the dates come with the day, as now).
- The due alert list: worked out like the Forecast's weekly collection list (about 0.6 s for a week on the big made-up
  data, to be measured again); it runs AFTER the sheet is on screen (the strip fills a moment later) and again only when
  the list is opened or an action is taken. Lighter option if needed: count only on tap.
- Pros: correct days late / NPA / rates while the accounts stay as the user posts them. Cons: two dates to explain to staff; reports
  must say which date they use; when a week is posted on Monday, the Cash book shows the whole week's collections on the
  Monday, so its Tuesday–Sunday balances are higher than the cash really in hand on those days.

---

## 6. Questions for the owner (needed before coding)

1. ~~Which Monday?~~ **Decided:** the user chooses the posting date (the sheet); the app only checks the gap (setting `collgap`). Gap: up to **6 days AFTER** the posting date, never before (owner).
2. ~~Company or workspace level?~~ Workspace App setting (like the other Collections settings).
3. ~~Collections report default~~ **Decided:** Collected on (Posting date one tap away).
4. ~~Cheque register~~ **Decided:** no register and no bounce charges: the coming week's dues are the alert list,
   cleared by Collected-Cheque / Not collected / Postpone (Collected-Phone automatic).
5. ~~Typed dues~~ **Decided:** a due entered in Collections and SAVED clears by itself (state "Collected").
6. ~~Not collected~~ **Decided:** cleared from the alert list for good, with Undo (back to Open).

All questions are answered; the plan is ready for coding in the three steps of 4.4 once the owner says go.
