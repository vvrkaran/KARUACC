# FINyx Books: the settings, and where each one is kept

FINyx Books has **three levels** of settings. To keep every office the same, set the **workspace** level once, as the administrator, and leave the other two levels at the recommended values on every laptop and phone.

| Level | Where you change it | Who can change it | Who it affects |
|---|---|---|---|
| **1. Workspace** | ⚙ Settings (gear button): every tab except "Just for you" | Administrator only | Every user, every laptop and phone of the workspace |
| **2. User ("Just for you")** | ⚙ Settings > General > Just for you | Each user | That user, **on that device only** |
| **3. Device** | **Aa** button (Display) and a few remembered switches | Anyone on that device | That laptop or phone only, whoever signs in |

> Levels 2 and 3 are saved in the browser of the device. A new laptop, a cleared browser or another browser starts again from the defaults. That is the main cause of "it looks different on my machine".

---

## 1. Workspace level (administrator, the same for everyone)

Saved in the database for the workspace (`workspaces.app_settings`). Changes take effect for everyone when the administrator taps **Apply**.

### General tab
| Card | Setting | Choices (default first) | Recommended |
|---|---|---|---|
| Words on screen | Words | Payments / Receipts · பற்று / வரவு · Dr / Cr | பற்று / வரவு (the way the office reads the books) |
| Font | Font style | Device font · Inter · Roboto · Noto Sans | Inter |
| Figures | Grouping | 1,00,000 · 100,000 | 1,00,000 |
| Figures | Paise (.00) | Accounts only · No .00 · Always .00 | Accounts only |
| Figures | Show in | Rupees · 1000s · Lakhs · Crores | Rupees |
| Figures | Thousand key | K · T | the key the operators are used to (K) |

### Dashboard & reports tab
| Card | Setting | Choices | Recommended |
|---|---|---|---|
| Dashboard | Opens on | Calendar · Statements · Recent | Calendar |
| Dashboard | Statements | Show (and which one opens first) · Hide | Show, Balance Sheet |
| Dashboard | Statement groups | Closed · Open | Closed |
| Calendar | Each day shows | Number of entries · Closing balance · Both | Number of entries |
| Calendar | Opens on | Last used · Month · Week · Active days | Last used |
| Calendar | Look | Boxes · Clean · Badges · Shaded · Ledger | Boxes |
| Calendar | Balance of | an account (empty = Cash) | Cash |
| Ledger and statements | Phone ledger balance | Show · Hide | Show |
| Ledger and statements | Group entries in a ledger | No drill down · Drill down | Drill down |
| Ledger and statements | Dr / Cr columns | Dr first · Cr first | Dr first |
| Ledger and statements | Trial Balance | Closing Dr / Cr · With movements | Closing Dr / Cr |
| Ledger and statements | Other side (negative figures) | Brackets · … | Brackets |

### Entries & loans tab
| Card | Setting | Choices | Recommended |
|---|---|---|---|
| Cash / Bank book | Books | Cash and Bank books · Cash book only | Cash and Bank books |
| Cash / Bank book | Columns | Payments first (old DOS) · Dr first | Payments first |
| Collections | Paid in | Always Cash · Choose per line | Always Cash |
| Collections | Totals at the bottom | Line totals · Mode totals | Line totals |
| Loans | Flag NPA after | a number of days | 90 |

### Screen & print tab
| Card | Setting | Choices | Recommended |
|---|---|---|---|
| Screen | Menu and top bar | Hide on every screen · Always show | Hide on every screen |
| Screen | Top bar in focus | Small · Medium · Large | Medium |
| Screen | Collections (laptop layout) | Focus · Compact · Slim · Standard | Focus |
| Screen | Overdue in Collections | Show · Hide | Show |
| Menu | Colours | Dark · Light · Soft · Black | Dark |
| Menu | Show | Icon and name · Icons only | Icon and name |
| Report tables | Lines | Pop-up look and 9 others | Pop-up look |
| Report tables | Rows | Compact · Normal · Roomy | Normal |
| Report tables | Colour | App colour · Blue · Teal · Green · Maroon · Purple · Brown · Slate | App colour |
| Report tables | Headings | Light · Tinted · Solid · Dark | Tinted |
| Report tables | Cursor | Soft line · Bar · Cell | Soft line |
| Report tables | Grid bar | Full · Slim · Off | Full |
| Report tables | Border in use | None · Slim · Bold | Slim |
| Report tables | Grand total | Plain · Tinted · Solid | Plain |
| Print | Text size | Small · Normal · Large · Extra large | Normal |
| Print | Text weight | Normal · Dark | Normal (Dark for a light printer) |

### Also kept for the whole workspace (other screens)
- **Settings > Menu & Dashboard:** the arrangement of the menus.
- **Settings > Posting Accounts Assignment:** Cash, Loan, Interest, Documents and the other posting accounts.
  - Collections are now credited to the **Loan** account (the reverse of the loan).
  - The **Collections account** row is no longer used for loan collections.
- **Chart of accounts:** the ⇅ Order of groups in each chart line, and the ⇅ Trial Balance order.

---

## 2. User level ("Just for you")

Saved **for that user on that device**, in the browser.

| Setting | Choices | Recommended for a uniform office |
|---|---|---|
| Language | English · தமிழ் | English (Tamil when a user needs it) |
| Balance Sheet | Liabilities \| Assets · Assets \| Liabilities | **Liabilities \| Assets** (the Indian way) for everyone |
| Profit & Loss | Expenses \| Income · Income \| Expenses | **Expenses \| Income** for everyone |

If two people set different sides, the same Balance Sheet looks mirrored on their screens. For a uniform office, everyone keeps the defaults.

---

## 3. Device level (Aa and remembered switches)

Saved in the browser of the laptop or phone, for whoever uses it.

| Setting | Where | Choices | Recommended |
|---|---|---|---|
| Text size | Aa | Auto (Large on laptop) · Normal · Large · Extra large | Auto |
| Colours | Aa | High contrast · Ledger paper · Standard · Soft green · Lavender · Sunrise | **one colour for every device**, e.g. Standard (or High contrast for weak eyesight) |
| Full screen | Aa | on / off | as the user likes |
| .00 switch on reports | the ".00" button on a report | on / off | leave as the workspace "Paise" setting |
| Leave out private details when printing | Print | on / off | on |
| Company list order | company picker | Recent · Setup order | Recent |
| Calendar view, Forecast tap, Calculator tape | their screens | remembered as last used | (no need to set) |

> The two dark colours (Dark, Warm night) were removed. A device that used one of them now shows Standard.

---

## Is there a preset?

**Not yet, apart from one tool:**
- **Copy settings from another workspace** (owner, Settings > Workspaces): copies every workspace-level choice into the draft. You check it, then Apply. It is a good way to make a new client's workspace the same as yours.

**Suggested next step (can be built on request):**
1. **"Apply recommended settings"** button on the Settings screen: sets every workspace-level row to the *Recommended* column above, in the draft, to check and Apply.
2. **Make "Just for you" and Aa follow the user** (saved with the user in the database instead of the browser), and optionally **let the administrator fix them for everyone**. Then a new laptop or a cleared browser looks the same at once.

---

## Settings to review for removal (once all packages are final)

These look **no longer needed or overlapping**. Decide once the app is final, then they can be removed together:

| Setting | Why it may go |
|---|---|
| Posting Accounts Assignment > **Collections account** | Not used for loan collections any more (they credit the Loan account). |
| Screen > **Menu and top bar** + **Top bar in focus** + **Collections layout** | Three settings for one idea (how much room the screen gets). One "Screen room: Normal / Focus" could replace them. |
| Report tables (**8 rows**) | Lines, Headings, Cursor, Grid bar, Border, Grand total, Colour, Rows: once one look is chosen, keep only Rows and Colour, or one "Table style" with 3 presets. |
| Calendar > **Look** (5 styles) | Keep the one the office uses. |
| Dashboard > **Opens on** + **Statements** | Fold into one setting if the Dashboard always opens the same way. |
| Words > **Payments / Receipts** choice | If the office always uses பற்று / வரவு or Dr / Cr. |
| The **.00 switch** on reports (device) | Overlaps the workspace "Paise" setting. |
