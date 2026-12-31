// Display settings. On THIS device (the Aa box; each laptop / phone chooses its own):
// text size (Auto / Normal / Large / Extra large), colour theme, and a full-screen button.
// Everything on the Settings screen (gear button) belongs to the WORKSPACE (migration 035, workspaces.app_settings):
// every user and device of the workspace sees the same; only the administrator changes them.
// Auto = Large on a laptop (1100px and wider), Normal on phones and tablets.
const KEY = "display";
export const SIZES = [["auto", "Auto", null], ["normal", "Normal", 1], ["large", "Large", 1.15], ["xl", "Extra large", 1.3]];
export const THEMES = [
  { id: "contrast", name: "High contrast", rec: true, desc: "Black text on white, dark lines. Easiest to read for weak eyesight.",
    c: { bg: "#FFFFFF", card: "#FFFFFF", head: "#E6E9EF", ink: "#000000", line: "#3D4552", accent: "#0033A0", on: "#fff" } },
  { id: "ledger", name: "Ledger paper", desc: "Cream pages, brown ink, green buttons. Less glare, feels like a cash book.",
    c: { bg: "#EFE7D6", card: "#FFFBF0", head: "#F3EAD3", ink: "#2B2118", line: "#B9A47A", accent: "#1F6B45", on: "#fff" } },
  { id: "standard", name: "Standard", desc: "The usual light grey and blue.",
    c: { bg: "#F5F6F8", card: "#FFFFFF", head: "#F1F3F6", ink: "#1B2430", line: "#C5CBD6", accent: "#2358D6", on: "#fff" } },
  { id: "mint", name: "Soft green", desc: "Pale green pages, teal buttons. Calm and easy on the eyes for long hours.",
    c: { bg: "#EAF3EE", card: "#FAFDFB", head: "#DDEDE3", ink: "#12261C", line: "#9CB9A7", accent: "#0F766E", on: "#fff" } },
  // Lavender and Sunrise (owner: "research and place other good looking designs"), then Dark and Warm night back (owner:
  // "urgently add the previous 2 black screens in Aa; one user complains")
  { id: "lavender", name: "Lavender", desc: "Soft violet pages, deep purple buttons. Fresh and modern, still calm to read.",
    c: { bg: "#F3F1FA", card: "#FFFFFF", head: "#E9E5F6", ink: "#1E1A2E", line: "#BFB6DC", accent: "#5B3FC4", on: "#fff" } },
  { id: "sunrise", name: "Sunrise", desc: "Warm peach pages, terracotta buttons. Cheerful and warm without glare.",
    c: { bg: "#FBF1E9", card: "#FFFCF9", head: "#F6E3D5", ink: "#2A1B12", line: "#DDB99F", accent: "#B4441A", on: "#fff" } },
  { id: "dark", name: "Dark", desc: "Light text on dark grey, for night use. Some people with weak eyesight find it harder.",
    c: { bg: "#121418", card: "#1C2026", head: "#262B33", ink: "#EEF1F5", line: "#56606E", accent: "#7FA6FF", on: "#0D1220" } },
  { id: "night", name: "Warm night", desc: "Cream text on dark brown, amber buttons. Gentler than Dark late in the evening.",
    c: { bg: "#1A1612", card: "#241E18", head: "#2F271F", ink: "#F3E9DA", line: "#6B5A47", accent: "#E3A857", on: "#1A1612" } },
];

// the Dashboard calendar's look (CSS .cal-s-<id> in styles.css; calendar.js adds it to the month grid)
export const CALSTYLE = [
  ["boxes", "Boxes", "Each day in a box with a border; the number of entries in a bordered label (“3 entries”)."],
  ["clean", "Clean", "No borders: the days sit on the page, the number of entries in plain blue text."],
  ["badges", "Badges", "Light boxes; the number of entries in a round coloured badge, no words."],
  ["shaded", "Shaded", "Days with entries are shaded, darker for busier days; the number big in the middle."],
  ["ledger", "Ledger", "Ruled like a paper register: one grid of lines, a ✎ and the number."]];
export const WS_KEYS = ["lnote", "lmark", "backclr", "books", "words", "groups", "start", "runbal", "tbcols", "calday", "calacc", "calaccName", "neg", "bookcols", "dashstmts", "calstyle", "grpdrill", "figs", "paise", "units", "colllay", "screen", "npa_days", "prsize", "prweight", "font", "collod", "collpay", "colltot", "thou", "dashfirst", "calopen", "tblook", "tbrow", "railstyle", "raillbl", "focustop", "tbcolor", "tbhead", "tbcursor", "tbtotal", "tbbar", "tbframe", "dcorder", "bsside", "plside", "mkdate", "mkdup", "mkover", "mkbook", "nrbold", "nrsize", "collgap", "ppdays", "shortpct", "shortcap", "fugrace", "duewk", "odword", "rpdays", "grw", "gr10", "gr14", "grm"];
let wsSet = null, wsSave = null;   // the workspace's settings (my_workspace().settings) and how to save a change
const deviceRaw = () => { try { return JSON.parse(localStorage.getItem(KEY) || "{}") || {}; } catch (e) { return {}; } };
// the old per-device values of the workspace settings (used once to start a workspace that has none yet)
export const deviceWsValues = () => { const d = deviceRaw(), o = {}; WS_KEYS.forEach(k => { if (typeof d[k] === "string") o[k] = d[k]; }); return o; };
// app.js calls this after loading the workspace: settings object, save(patch) -> Promise (null = this user may not change them)
export function useWorkspaceSettings(settings, save) { wsSet = settings && typeof settings === "object" ? { ...settings } : null; wsSave = save || null; applyDisplay(); }
export const canChangeSettings = () => !wsSet || !!wsSave;
// MARKS (migration 129): the symbol a condition shows at the left edge of an entry line; markEl(h, setting key, how many
// lines share it, tip, extra class) draws it (null = None). "count" shows the number of lines ("2"), "dot" a theme dot.
export const MARKS = [["dot", "●", "Dot"], ["count", "2", "Count"], ["bang", "!", "!"], ["warn", "⚠", "⚠"], ["flag", "⚑", "⚑"],
  ["star", "★", "★"], ["diam", "◆", "◆"], ["eq", "=", "="], ["rup", "₹↑", "₹↑"], ["off", "", "None"]];
export function markEl(h, key, n, tip, cls) {
  const m = getDisplay()[key]; if (m === "off") return null;
  const txt = m === "dot" ? "" : m === "count" ? String(n || 2) : (MARKS.find(x => x[0] === m) || MARKS[2])[1];
  return h("i", { class: "rmk mk-" + m + (cls ? " " + cls : ""), title: tip || null, "aria-label": tip || null }, txt);
}
export function getDisplay() {
  const dev = deviceRaw(); let d = dev;
  if (wsSet) { d = { theme: dev.theme, size: dev.size }; WS_KEYS.forEach(k => { if (k in wsSet) d[k] = wsSet[k]; }); }
  return normDisplay(d);
}
// raw values -> every setting with its default
function normDisplay(d) {
  return { theme: THEMES.some(t => t.id === d.theme) ? d.theme : "standard", size: SIZES.some(s => s[0] === d.size) ? d.size : "auto",
    neg: NEG.some(n => n[0] === d.neg) ? d.neg : "brackets",
    books: BOOKS.some(b => b[0] === d.books) ? d.books : "cashbank",
    bookcols: d.bookcols === "dc" ? "dc" : "dos",   // Cash / Bank book: Payments first like the old DOS book (default) or Dr first
    groups: d.groups === "open" ? "open" : "closed",
    start: ["bs", "wc", "pl"].includes(d.start) ? d.start : "bs",   // the Statements tab's first statement (the Dashboard opens on the Calendar)
    runbal: d.runbal === "hide" ? "hide" : "show",
    figs: d.figs === "intl" ? "intl" : "in",          // figures: Indian 1,00,000 (default) / International 100,000
    paise: ["always", "none"].includes(d.paise) ? d.paise : "auto",  // .00: accounts only (default) / always / never on whole rupees
    units: UNITS[d.units] ? d.units : "rs",           // summary screens in rupees (default) / thousands / lakhs / crores
    grpdrill: d.grpdrill === "on" ? "on" : "off",
    // Collections screen on a laptop (owner: more lines for 50+ entries; "make it different options in settings"):
    // std = as before · slim = one bar on top · compact = one bar + compact rows · focus (default) = compact, menu and top bar hidden
    colllay: ["std", "slim", "compact", "focus"].includes(d.colllay) ? d.colllay : "focus",
    // NPA after N days late (migration 059, ONE number per WORKSPACE = per client; the owner: "NPA is a workspace level setting")
    npa_days: /^[0-9]{1,4}$/.test(String(d.npa_days || "")) && Number(d.npa_days) > 0 ? String(Number(d.npa_days)) : "90",
    prsize: ["s", "n", "l", "xl"].includes(d.prsize) ? d.prsize : "n",   // printed reports: text size for the whole workspace (owner)
    prweight: d.prweight === "b" ? "b" : "n",
    font: FONTS.some(f => f[0] === d.font) ? d.font : "dev",            // letter shape for the whole workspace, screen and print (owner)                            // printed reports: Normal / Dark (thicker) text
    collod: d.collod === "hide" ? "hide" : "red",
    collpay: d.collpay === "multi" ? "multi" : "cash",   // Collections: every line to Cash (default) / choose Cash or a bank book per line
    thou: d.thou === "t" ? "t" : "k",
    dashfirst: ["cal", "statements", "recent"].includes(d.dashfirst) ? d.dashfirst : "cal",
    calopen: ["last", "month", "week", "active"].includes(d.calopen) ? d.calopen : "last",
    focustop: ["s", "m", "l"].includes(d.focustop) ? d.focustop : "m",   // the top bar's size in focus (migration 097)
    railstyle: ["dark", "light", "soft", "black"].includes(d.railstyle) ? d.railstyle : "dark",   // the menu rail's colours (migration 094)
    raillbl: d.raillbl === "icons" ? "icons" : "labels",
    // BACK BUTTON COLOUR (owner: "give color for back button color setting; currently it is brown"; migration 123): Green
    // (default), the theme colour, Amber (as before) or Dark; theme colours only, so the dark themes keep working
    backclr: ["good", "accent", "warn", "ink"].includes(d.backclr) ? d.backclr : "good",                                          // icon and name / icons only
    tblook: ["lines", "stripes", "boxes", "clean", "popup", "cols", "grid", "ledger", "shaded", "paper"].includes(d.tblook) ? d.tblook : "popup",   // report tables' look (migration 092)
    tbrow: ["compact", "normal", "roomy"].includes(d.tbrow) ? d.tbrow : "normal",
    // MARKS ON ENTRY LINES (owner: "give various conditions in settings with options (explore more icons)"; migration 129)
    mkdate: MARKS.some(m => m[0] === d.mkdate) ? d.mkdate : "dot", mkdup: MARKS.some(m => m[0] === d.mkdup) ? d.mkdup : "count",
    mkover: MARKS.some(m => m[0] === d.mkover) ? d.mkover : "bang", mkbook: MARKS.some(m => m[0] === d.mkbook) ? d.mkbook : "count",
    // DAY BOOK / LEDGER NARRATION (owner: "narration bold / bigger; some clients want the party name bolder only for loans")
    nrbold: ["off", "all", "loans"].includes(d.nrbold) ? d.nrbold : "off", nrsize: d.nrsize === "l" ? "l" : "n",
    // REPORT TABLE COLOURS (migration 102): the table colour, headings, cursor and grand total, each on its own
    tbcolor: "theme",   // ONE LOOK (owner: "follow the style set in Aa"): the table colour is always the Aa style's
    tbhead: ["light", "tint", "solid", "dark"].includes(d.tbhead) ? d.tbhead : "tint",
    tbcursor: "frame",   // one selection look everywhere (style guide)
    tbtotal: ["plain", "tint", "solid"].includes(d.tbtotal) ? d.tbtotal : "plain",
    tbbar: ["full", "slim", "off"].includes(d.tbbar) ? d.tbbar : "full",
    tbframe: ["none", "slim", "bold"].includes(d.tbframe) ? d.tbframe : "slim",   // the grid's border while it has the cursor (migration 106)   // the grid's bar above the table (migration 103)           // report tables' row height   // the calendar view that opens (migration 091)   // the Dashboard tab that opens first                 // amount boxes: the letter for thousand after a number, 50K (default) / 50T
    // COLLECTED ON (migration 132): how many days AFTER the posting date (the sheet) a collection may be collected; "0" = the same day
    ppdays: ["7", "14", "30", "0"].includes(String(d.ppdays)) ? String(d.ppdays) : "14",
    // SMALL SHORT TOLERANCE (migration 144): % of the due (0 = off, the default) and a rupee cap; a due short by at most
    // the smaller of the two counts as paid for status / days late / NPA / Dues list (the money is never changed)
    shortpct: ["0", "0.5", "1", "2"].includes(String(d.shortpct ?? "")) ? String(d.shortpct) : "0",
    shortcap: ["100", "500", "1000"].includes(String(d.shortcap ?? "")) ? String(d.shortcap) : "500",
    // FOLLOW-UP GRACE (migration 145): a due counts as behind this many days after its date (Loan reports > Follow-up)
    duewk: d.duewk === "week" ? "week" : "old",
    odword: d.odword === "pend" ? "pend" : "over",
    lnote: ["full", "short", "dues"].includes(d.lnote) ? d.lnote : "full",   // the Loan column in reports (migration 193)
    lmark: ["words", "dot", "off"].includes(d.lmark) ? d.lmark : "words",   // Arrears / NPA tags and "Nd over" (migration 193)
    fugrace: ["0", "3", "6", "10"].includes(String(d.fugrace ?? "")) ? String(d.fugrace) : "6",
    rpdays: ["15", "30", "45", "60"].includes(String(d.rpdays ?? "")) ? String(d.rpdays) : "30",
    // GRACE DAYS BY LOAN TYPE (migration 176): This week counts a due as missed only after these days
    grw: ["0", "1", "2", "3"].includes(String(d.grw ?? "")) ? String(d.grw) : "0",
    gr10: ["0", "2", "3", "5"].includes(String(d.gr10 ?? "")) ? String(d.gr10) : "3",
    gr14: ["0", "2", "3", "5", "7"].includes(String(d.gr14 ?? "")) ? String(d.gr14) : "3",
    grm: ["0", "3", "5", "7", "10"].includes(String(d.grm ?? "")) ? String(d.grm) : "7",
    collgap: /^[0-9]{1,2}$/.test(String(d.collgap ?? "")) && Number(d.collgap) <= 31 ? String(Number(d.collgap)) : "0",
    colltot: d.colltot === "mode" ? "mode" : "line",   // Collections totals at the bottom: per Line (default) / per Mode (Cash / RTGS / Bank / GPay)   // Collections lines: overdue shown in red (default) / hidden
    screen: d.screen === "std" ? "std" : "full",   // laptop: the side menu and the top bar hidden on every screen (full, default) / always shown   // a ledger line of a group entry (loan, journal, collection) opens the whole entry: off (default) / on
    dashstmts: d.dashstmts === "hide" ? "hide" : "show",
    calstyle: CALSTYLE.some(c => c[0] === d.calstyle) ? d.calstyle : "boxes",   // the Dashboard calendar's look   // Dashboard Statements tab (Balance Sheet / Working Capital / P&L) shown or hidden
    tbcols: d.tbcols === "full" ? "full" : "closing",
    dcorder: d.dcorder === "cr" ? "cr" : "dr",   // Ledger / Trial Balance / Common Trial Balance: which amount column comes first (migration 107)   // Trial Balance: Closing Dr / Cr only (default) or with Opening, Debit, Credit
    calday: CALDAY.some(c => c[0] === d.calday) ? d.calday : "count",
    words: d.words === "tl" ? "dc" : WORDS.some(w => w[0] === d.words) ? d.words : "en",   // default Payments / Receipts in the book (other screens Dr / Cr)
    calacc: typeof d.calacc === "string" ? d.calacc : "", calaccName: typeof d.calaccName === "string" ? d.calaccName : "" };
}
// Dashboard calendar: what each day shows (calacc = the account whose closing balance is shown; empty = the Cash head)
export const CALDAY = [["count", "Number of entries", "How many cash / bank book entries were made that day."],
  ["balance", "Closing balance", "The chosen account's balance at the end of the day."],
  ["both", "Both", "The number of entries and the closing balance."]];

// Vouchers: one person keeps only a cash book (bank money is a line in it); another keeps cash AND bank books.
export const BOOKS = [["cash", "Cash book only", "Every entry is in the Cash book. Bank money is a line with the bank as Particulars. No cv / bv marks in the ledger."],
  ["cashbank", "Cash and Bank books", "Choose the Cash book or a Bank book. The ledger marks each line cv (cash book) or bv (bank book)."]];
// Dr / Cr words (ALL screens; Dr always before Cr): Dr / Cr (default), English Rcpt / Pymt in the Cash / Bank book (Dr / Cr elsewhere),
// or the traditional Tamil வரவு (received, Dr) / பற்று (paid out, Cr)
export const WORDS = [["en", "Payments / Receipts", "Pymts / Rcpts in the book, Dr / Cr elsewhere"], ["ta", "தமிழ்", "பற்று / வரவு"], ["dc", "Dr / Cr", "Dr / Cr"]];
const WORD_SETS = {
  en: { pay: "Pymt", rcpt: "Rcpt", payS: "P", rcptS: "R", ty: "Rcpt / Pymt", tyS: "R/P", dr: "Dr ₹ (Rcpt)", cr: "Cr ₹ (Pymt)", drS: "Dr", crS: "Cr", payL: "Payment", rcptL: "Receipt" },
  ta: { pay: "பற்று", rcpt: "வரவு", payS: "ப", rcptS: "வ", ty: "வரவு / பற்று", tyS: "வ/ப", dr: "வரவு ₹", cr: "பற்று ₹", drS: "வரவு", crS: "பற்று", payL: "பற்று (Payment)", rcptL: "வரவு (Receipt)" },
  dc: { pay: "Cr", rcpt: "Dr", payS: "Cr", rcptS: "Dr", ty: "Dr / Cr", tyS: "Dr/Cr", dr: "Dr ₹", cr: "Cr ₹", drS: "Dr", crS: "Cr", payL: "Cr (paid out)", rcptL: "Dr (received)" },
};
// the old DOS book's words (Settings > Cash / Bank book > Columns "Payments first"): Type Pymts / Rcpts, Payments ₹ / Receipts ₹
const DOS_SET = { pay: "Pymts", rcpt: "Rcpts", payS: "P", rcptS: "R", ty: "Type", tyS: "P/R", dr: "Receipts ₹", cr: "Payments ₹", drS: "Rcpt", crS: "Pymt", payL: "Payment", rcptL: "Receipt", pt: "A/C Head" };
const TA_DOS = { ...WORD_SETS.ta, ty: "பற்று / வரவு", tyS: "ப/வ", pt: "A/C Head" };
const DC_DOS = { ...WORD_SETS.dc, ty: "Cr / Dr", tyS: "Cr/Dr", pt: "A/C Head" };
// the book follows the Words setting (Payments / Receipts, Tamil or Dr / Cr) in both column orders
export const bookWords = () => { const d = getDisplay();
  if (d.bookcols === "dos") return d.words === "ta" ? TA_DOS : d.words === "dc" ? DC_DOS : DOS_SET;
  return { pt: "Particulars", ...(WORD_SETS[d.words] || WORD_SETS.dc) }; };
// Payments column first (the old DOS book) or the Dr (receipts) column first
export const payFirst = () => getDisplay().bookcols === "dos";
// the Dr / Cr words for every other screen (reports, dashboard, journals, openings): Dr / Cr, or வரவு / பற்று in Tamil
// LEDGER / TRIAL BALANCE COLUMN ORDER (owner: "a setting: in Ledger / Trial Balance / Common trial balance பற்று / வரவு or
// வரவு / பற்று"; App setting dcorder dr (default) / cr): only the ORDER of the two columns; the Dr column (வரவு) still holds Dr
export const crFirst = () => getDisplay().dcorder === "cr";
// LEDGER / TRIAL BALANCE / COMMON TRIAL BALANCE WORDS (owner, then showing the old DOS TRIAL BALANCE "Debit | Credit" with CASH
// under Debit: "with பற்று | வரவு, Cash under பற்று"): with Tamil words and "பற்று | வரவு" these three reports use the accounts
// book meaning, பற்று = Dr (debit, the first column), வரவு = Cr (credit); every other screen keeps வரவு = Dr (the cash book
// way). With Dr / Cr or English words "Cr | Dr" still only puts the Cr column first.
export const rpWords = () => { const w = dcWords(); return getDisplay().words === "ta" && crFirst() ? { dr: w.cr, cr: w.dr } : w; };
export const dcPair = (dr, cr) => (crFirst() && getDisplay().words !== "ta" ? [cr, dr] : [dr, cr]);
export const dcWords = () => getDisplay().words === "ta" ? { dr: "வரவு", cr: "பற்று" } : { dr: "Dr", cr: "Cr" };
// how a ledger line is described: main text (the other account), a small mark (cv / bv / jv 12) and the narration
export function ledgerLine(r) {
  const two = getDisplay().books !== "cash";
  if (r.type === "opening" || r.type === "opening_adj") return { main: r.ref, tag: "" };
  const tag = r.type === "voucher" ? (two ? r.vtype : "")
    : r.type === "journal" ? (two ? "jv " + (r.jno || "") : "Journal " + (r.jno || ""))
    : (r.contra ? r.ref : "");
  return { main: r.contra || r.ref, tag };
}
// a voucher's name: "cv · Cash" / "bv · HDFC" (cash and bank books) or just the book name (cash book only)
export function voucherName(book, isBank) {
  return getDisplay().books === "cash" ? (book || "Cash book") : (isBank ? "bv" : "cv") + " · " + (book || "");
}
// Balance Sheet / Working Capital: a balance on the "wrong" side (e.g. a liability group with a debit balance)
export const NEG = [["brackets", "Keep, in brackets ( )", "Stays on its own side, the figure in brackets."],
  ["group", "Move group to other side", "A group whose total is on the other side moves there as a whole (old DOS way)."],
  ["account", "Move account to other side", "Every account with a balance on the other side moves there, under its group."]];
// left / right: account rows with amt (positive = normal for that side). Returns the two lists after the chosen move.
export function arrangeNegatives(left, right, mode) {
  if (mode !== "group" && mode !== "account") return [left, right];
  const neg = list => { if (mode === "account") return new Set(list.filter(r => r.amt < 0));
    const tot = {}; for (const r of list) tot[r.group_id] = (tot[r.group_id] || 0) + r.amt;
    return new Set(list.filter(r => Math.round((tot[r.group_id] || 0) * 100) < 0)); };
  const nl = neg(left), nr = neg(right);
  // a moved line keeps its own section, named so it is clear why it is on this side
  const flip = word => r => ({ ...r, amt: -r.amt, moved: true, chart_code: r.chart_code + "m", ord: (r.ord || 0) + 0.5, chart_name: r.chart_name + " (" + word + " balance)" });
  return [left.filter(r => !nl.has(r)).concat([...nr].map(flip("credit"))), right.filter(r => !nr.has(r)).concat([...nl].map(flip("debit")))];
}
// FONT (owner: "lot of fonts available, why don't we use different fonts"; chose a WORKSPACE setting, Inter / Roboto /
// Noto Sans, the same on paper): id, label, CSS stack (Tamil letters from Noto Sans Tamil), Google Fonts family list, explanation.
// The font file is fetched only when chosen; offline or blocked, the device font shows instead.
const TAMIL = '"Noto Sans Tamil"';
export const FONTS = [["dev", "Device font", 'system-ui,-apple-system,"Segoe UI",Roboto,sans-serif', null, "Each device's own font (Segoe on Windows, Roboto on Android, San Francisco on Apple)."],
  ["inter", "Inter", '"Inter",' + TAMIL + ',system-ui,sans-serif', "Inter:wght@400;500;600;700;800", "Clean and modern, very clear figures."],
  ["roboto", "Roboto", '"Roboto",' + TAMIL + ',system-ui,sans-serif', "Roboto:wght@400;500;700;900", "Android's own font: familiar to phone users, also on laptops."],
  ["noto", "Noto Sans", '"Noto Sans",' + TAMIL + ',system-ui,sans-serif', "Noto+Sans:wght@400;500;600;700;800", "The same family as the Tamil letters: Tamil and English look alike."]];
const fontLinks = {};
export function loadFont(id) {
  const f = FONTS.find(x => x[0] === id);
  if (!f || !f[3] || fontLinks[id]) return;
  const l = document.createElement("link"); l.rel = "stylesheet";
  l.href = "https://fonts.googleapis.com/css2?family=" + f[3] + "&family=Noto+Sans+Tamil:wght@400;600;700&display=swap";
  document.head.appendChild(l); fontLinks[id] = l;
}
export function zoomOf(d) {
  const s = SIZES.find(x => x[0] === d.size);
  return s && s[2] ? s[2] : (window.innerWidth >= 1100 ? 1.15 : 1);
}
// apply to the page; screens read window.appZoom to pick their layout from the width that is really left
// EVERY figure on every screen goes through nf() (owner: Settings > Figures): Indian 1,00,000 or International 100,000,
// paise as the screen shows them or always .00. o = toLocaleString options; o.count = a count (never gets paise).
let numCfg = { loc: "en-IN", paise: "auto", units: "rs" };
// Settings > Figures > Show in (owner): the SUMMARY screens (Dashboard, Calendar day totals, Trial Balance, P&L,
// Balance Sheet, Working Capital, Loan reports' Loan status / Line balances / Forecast / NPL) show figures in
// thousands, lakhs or crores with two decimals (1,88,000 = 1.88 in lakhs) through nfu(), and say so (unitNote).
// Entry screens, Day book, ledgers, single entries and single loans' dues stay in rupees: a 150 entry would read 0.00.
export const UNITS = { rs: [1, ""], k: [1e3, "thousands"], l: [1e5, "lakhs"], cr: [1e7, "crores"] };
// REPORTS .00 SWITCH (owner: "in all reports add a small switch which removes .00 - on / off, override the settings"): the
// ".00" button next to Print in Reports (Accounts, Common) and Loan reports; per DEVICE (localStorage "rpPaise" show / hide,
// none = follow Settings > Figures); app.js render turns report mode on only while a report screen is drawn
let repOn = false;
const repOv = () => { try { return localStorage.getItem("rpPaise") || ""; } catch (e) { return ""; } };
export function setReportMode(on) { repOn = !!on; }
// the switch: kind "acc" (account reports: .00 by default with "Accounts only") or "loan" (whole rupees by default)
export function paiseSwitch(h, render, kind) {
  const ov = repOv(), base = numCfg.paise === "always" || (numCfg.paise === "auto" && kind !== "loan");
  const shown = ov ? ov === "show" : base;
  return h("button", { class: "mini rp-paise noprint" + (shown ? " on" : ""), "aria-pressed": shown ? "true" : "false",
    title: (shown ? "Showing .00 · tap to hide it" : "No .00 · tap to show it") + " in reports on this device" + (ov ? " (Settings say: " + (base ? "show" : "hide") + "; tap until it matches to follow Settings again)" : " (as Settings > Figures)"),
    onclick: () => { const next = shown ? "hide" : "show"; try { if ((next === "show") === base) localStorage.removeItem("rpPaise"); else localStorage.setItem("rpPaise", next); } catch (e) { /* private mode */ } render(); } },
    shown ? ".00" : h("s", {}, ".00"));
}
export function nf(n, o) {
  const { count, ...opt } = o || {};
  const ov = repOn && !count ? repOv() : "";
  if (ov === "show") { opt.minimumFractionDigits = 2; opt.maximumFractionDigits = 2; return Number(n).toLocaleString(numCfg.loc, opt); }
  if (ov === "hide") { opt.minimumFractionDigits = 0; opt.maximumFractionDigits = 0; return Number(n).toLocaleString(numCfg.loc, opt); }   // the switch: no paise at all
  if (numCfg.paise === "always" && !count) { opt.minimumFractionDigits = 2; opt.maximumFractionDigits = 2; }
  else if (numCfg.paise === "none" && !count) { opt.minimumFractionDigits = 0; opt.maximumFractionDigits = 2; }   // 1,500 · real paise stay: 1,500.5
  return Number(n).toLocaleString(numCfg.loc, opt);
}
// PAISE BY KIND (owner: ".00 Paise setting not reflected correctly; check across all screens"): with "Accounts only" (auto)
// account money (books, ledgers, statements, the calendar's book figures) has .00 and loan / collection money is whole
// rupees; "No .00" / "Always .00" decide for both. Use these two instead of writing fraction digits by hand.
export const nfAcc = n => nf(n, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const nfLoan = n => nf(n, { minimumFractionDigits: 0, maximumFractionDigits: 2 });
export function nfu(n, o) {
  const [div] = UNITS[numCfg.units] || UNITS.rs;
  return div === 1 ? nf(n, o) : Number(n / div).toLocaleString(numCfg.loc, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
export function unitNote() { const u = (UNITS[numCfg.units] || UNITS.rs)[1]; return u ? "₹ in " + u : ""; }
export function applyDisplay() {
  const d = getDisplay(), z = zoomOf(d), t = THEMES.find(x => x.id === d.theme);
  numCfg = { loc: d.figs === "intl" ? "en-US" : "en-IN", paise: d.paise, units: d.units };
  document.documentElement.dataset.theme = d.theme;
  document.documentElement.dataset.focustop = d.focustop;   // FOCUS = SMALL TOP BAR (styles.css)
  document.documentElement.dataset.backclr = d.backclr;
  document.documentElement.dataset.railstyle = d.railstyle; document.documentElement.dataset.raillbl = d.raillbl;   // MENU RAIL (rail.js)
  document.documentElement.dataset.tblook = d.tblook;   // REPORT TABLES (styles.css end): look and row height, the whole workspace
  document.documentElement.dataset.tbrow = d.tbrow;
  document.documentElement.dataset.nrbold = d.nrbold; document.documentElement.dataset.nrsize = d.nrsize;   // Day book / Ledger narration
  for (const k of ["tbcolor", "tbhead", "tbcursor", "tbtotal", "tbbar", "tbframe"]) document.documentElement.dataset[k] = d[k];   // REPORT TABLE COLOURS
  document.documentElement.dataset.runbal = d.runbal;      // phone ledger: running balance shown or hidden
  document.documentElement.dataset.prsize = d.prsize;      // print text size and weight (styles.css @media print)
  document.documentElement.dataset.prweight = d.prweight;
  const fo = FONTS.find(x => x[0] === d.font) || FONTS[0];   // workspace font, screen and print
  loadFont(fo[0]); document.documentElement.dataset.font = fo[0]; document.documentElement.style.setProperty("--font", fo[2]);
  document.documentElement.style.setProperty("--zoom", String(z));
  window.appZoom = z;
  const m = document.querySelector('meta[name="theme-color"]'); if (m) m.content = t.c.accent;
}
export function setDisplay(patch) {
  const dev = {}, ws = {};
  Object.entries(patch).forEach(([k, v]) => { (wsSet && WS_KEYS.includes(k) ? ws : dev)[k] = v; });
  if (Object.keys(dev).length) try { localStorage.setItem(KEY, JSON.stringify({ ...deviceRaw(), ...dev })); } catch (e) {}
  let saving = null;
  if (Object.keys(ws).length && wsSave) { const before = wsSet; wsSet = { ...wsSet, ...ws };
    saving = wsSave(ws).then(r => { if (r && typeof r === "object") wsSet = { ...r }; }, e => { wsSet = before; applyDisplay(); throw e; }); }
  applyDisplay();
  return saving || Promise.resolve();
}
// the width the screens can use, after the text size is applied
export const viewWidth = () => window.innerWidth / (window.appZoom || 1);

// STATEMENT SIDES (owner: "a user preference: Assets / Liabilities, Profit / Loss left / right; one user wants Assets
// left, another right"): kept for EACH USER on this device (localStorage "sides:<user id>"), not for the workspace.
// bs: "la" Liabilities left | Assets right (default, the Indian way) or "al"; pl: "ei" Expenses (Dr) left | Income (Cr) right (default) or "ie".
// Balance Sheet, Working Capital, Trading and P&L on Reports, the Dashboard and Reconciliation use sideSwap(kind).
let sideUser = "";
export function setSideUser(uid) { sideUser = uid || ""; }
const sideKey = () => "sides:" + sideUser;
// NOW FOR THE WHOLE WORKSPACE (owner: "move current user level setting to Workspace Level"; migration 118): the workspace's
// value wins; the old per-user value on this device is used only until the workspace has one (an administrator's start it).
export const localSides = () => { try { return JSON.parse(localStorage.getItem(sideKey()) || "{}") || {}; } catch (e) { return {}; } };
export const sidesOf = s => ({ bsside: s.bsside === "al" ? "al" : "la", plside: s.plside === "ie" ? "ie" : "ei", lang: s.lang === "ta" ? "ta" : "en" });
// LANGUAGE PER USER AGAIN (owner: "Language setting keep at user level"): lang is only this person's choice on this device
// (localStorage "sides:<user>"); the statement sides stay workspace settings
export function getSides() { const s = { ...localSides() }; if (wsSet) SIDE_KEYS.forEach(k => { if (k in wsSet) s[k] = wsSet[k]; }); return sidesOf(s); }   // lang: lang.js
export function setSides(p) { try { localStorage.setItem(sideKey(), JSON.stringify({ ...getSides(), ...p })); } catch (e) {} }
// kind "bs" (Balance Sheet, Working Capital) or "pl" (Trading, P&L): true = draw the right-hand side on the left
export const sideSwap = kind => kind === "pl" ? getSides().plside === "ie" : getSides().bsside === "al";
export const SIDE_KEYS = ["bsside", "plside"];   // workspace keys too (WS_KEYS); lang is per user (setSides)

// The Aa box: only text size, colours and full screen. Everything else is on the Settings screen (settingsPage).
export function displaySheet(h, close, render, openSettings) {
  const d = getDisplay();
  const pick = patch => { setDisplay(patch); render(); };
  const fs = !!document.fullscreenElement;
  const canFs = !!document.documentElement.requestFullscreen;
  const preview = c => h("div", { class: "pv", style: `background:${c.bg};color:${c.ink}` },
    h("div", { style: `background:${c.card};border:1px solid ${c.line};border-radius:6px;overflow:hidden` },
      h("div", { class: "pr", style: `background:${c.head};border-color:${c.line};font-weight:700` }, h("span", {}, "Particulars"), h("span", {}, "Dr")),
      h("div", { class: "pr", style: `border-color:${c.line}` }, h("span", {}, "Opening b/d"), h("span", {}, "1,500")),
      h("div", { class: "pr", style: `border-color:transparent` }, h("span", {}, "General Expenses"), h("span", {}, "500"))),
    h("span", { class: "pb", style: `background:${c.accent};color:${c.on}` }, "Save"));
  return h("div", { class: "modal", onclick: e => { if (e.target === e.currentTarget) close(); } },
    h("div", { class: "sheet disp", style: "max-width:760px" },
      h("div", { class: "disp-head" }, h("div", { class: "row", style: "justify-content:space-between" }, h("h2", { style: "margin:0" }, "Display"), h("button", { class: "btn", onclick: close }, "Done")),
        h("div", { class: "s", style: "margin-top:4px" }, "Saved on this device only. Each laptop or phone can have its own setting.")),
      h("h3", {}, "Text size"),
      h("div", { class: "disp-sizes" }, SIZES.map(([id, label, z]) => h("button", { class: d.size === id ? "on" : "", onclick: () => pick({ size: id }) },
        h("span", { style: z ? `font-size:${Math.round(15 * z)}px` : "" }, label), id === "auto" && h("span", { class: "s", style: "display:block;font-size:11px" }, "Large on laptop")))),
      h("h3", {}, "Colours"),
      h("div", { class: "disp-themes" }, THEMES.map(t => h("button", { class: "disp-theme" + (d.theme === t.id ? " on" : ""), onclick: () => pick({ theme: t.id }) },
        preview(t.c), h("b", {}, t.name, t.rec && h("span", { class: "disp-rec" }, "Suggested")), h("span", { class: "s" }, t.desc)))),
      h("h3", {}, "Full screen"),
      canFs ? [h("button", { class: "btn sec", onclick: async () => { try { fs ? await document.exitFullscreen() : await document.documentElement.requestFullscreen(); } catch (e) {} render(); } },
          fs ? "Leave full screen" : "Use full screen"),
        h("div", { class: "s", style: "margin-top:6px" }, "Hides the browser bars so the app uses the whole screen. Press Esc (or F11) to leave.")]
        : h("div", { class: "s" }, "This browser cannot switch to full screen. On an iPhone or iPad: Share \u2192 Add to Home Screen, then open the app from its icon."),
      openSettings && h("button", { class: "disp-more", onclick: () => { close(); openSettings(); } },
        h("span", { class: "grow" }, h("b", {}, "\u2699 More settings"), h("span", { class: "s", style: "display:block" }, "Dr / Cr words, dashboard, Cash / Bank book, ledger and statements (whole workspace)")), h("span", { "aria-hidden": "true" }, "\u203a"))));
}

// a small sample of the calendar in a style (Settings > Dashboard > Calendar look)
function calPreview(h, st) {
  const day = (n, c, x) => h("span", { class: "cal-d" + (c ? " has lv" + (c >= 10 ? 3 : c >= 4 ? 2 : 1) : "") + (x || "") },
    h("span", { class: "cal-n" }, n), c ? h("span", { class: "cal-chip" }, h("span", { class: "sym" }), h("b", {}, c)) : null);
  return h("span", { class: "cal-grid cal-mini cal-s-" + st, "aria-hidden": "true" }, day(2, 3), day(3, 12));
}

// The Settings screen: every other per-device choice, grouped by screen. Each row: what it is + a segmented choice.
// accountField: a picker for the calendar's balance account (made by app.js, which has the accounts list)
// other = { name, settings, save(patch) -> Promise }: the owner sets ANOTHER workspace's settings (Settings > Workspaces)
// APPLY (owner: "a proper slim screen to do the settings and apply; till Apply it should not change"): a tap only
// changes the DRAFT (marked on screen); "Apply" saves every change at once, "Undo changes" drops them; leaving with
// changes asks first. Everything, the language and statement sides (SIDE_KEYS) too, is saved for the workspace.
const drafts = {};
// SETTINGS IN TABS (owner: "make this screen sleek and slim like tabs instead of scroll bars"): each card belongs to a tab;
// a tab with a change not applied shows a dot. The tab is remembered while the app is open.
const SET_TABS = [["general", "General"], ["dash", "Dashboard & reports"], ["entries", "Entries & loans"], ["screen", "Screen & print"]];
const TAB_OF = { "Language": "general", "Statement sides": "general", "Words on screen": "general", "Figures": "general", "Font": "general",
  "Dashboard": "dash", "Calendar": "dash", "Ledger and statements": "dash",
  "Cash / Bank book": "entries", "Collections": "entries", "Loans": "entries", "Marks on entry lines": "entries", "Screen": "screen", "Report tables": "screen", "Menu": "screen", "Print": "screen" };
let setTab = "general";
// COPY SETTINGS FROM ANOTHER WORKSPACE (owner; an administrator too, migration 126): web/workspaces.js registers how to list workspaces and read their
// settings (owner only); the copied choices go into the DRAFT, so every changed row shows "• changed" before Apply.
// Not copied: the calendar's "Balance of" account (an account of one workspace).
let copyHook = null;
export function setSettingsCopy(hook) { copyHook = hook; }
const NO_COPY = ["calacc", "calaccName", "dashstmts", "start"];
let copied = null;   // { from, n }: the note under the tabs after a copy
export function dropSettingsDrafts() { for (const k of Object.keys(drafts)) delete drafts[k]; }
export function settingsDirty(other) { const k = other ? "ws:" + other.id : "own"; return !!drafts[k] && Object.keys(drafts[k]).length > 0; }
export function settingsPage(h, render, accountField, bankRow, done, other) {
  const dk = other ? "ws:" + other.id : "own";
  const draft = (drafts[dk] ||= {});
  const base = other ? normDisplay(other.settings || {}) : getDisplay();
  Object.assign(base, other ? sidesOf(other.settings || {}) : getSides());
  if (other) delete base.lang;
  // one row for two settings: Statements tab Hide, or Show opening on a statement ("dashv" -> dashstmts + start)
  base.dashv = base.dashstmts === "hide" ? "hide" : base.start;
  const d = { ...base, ...draft };
  const can = other ? true : canChangeSettings();
  const changed = Object.keys(draft).filter(k => draft[k] !== base[k]);
  const pick = patch => {   // one choice, or several at once (Report tables > Ready-made)
    for (const k of Object.keys(patch)) { if (!can && k !== "lang") continue;
      if (patch[k] === base[k]) delete draft[k]; else draft[k] = patch[k]; }
    render(); };
  const undo = () => { for (const k of Object.keys(draft)) delete draft[k]; copied = null; render(); };
  const apply = () => {
    const ws = {};
    for (const k of changed) ws[k] = draft[k];
    if ("dashv" in ws) { const v = ws.dashv; delete ws.dashv; Object.assign(ws, v === "hide" ? { dashstmts: "hide" } : { dashstmts: "show", start: v }); }
    const jobs = [];
    const relang = !other && "lang" in ws;   // the language: this person's own (setSides), every screen is drawn afresh after it
    if (relang) { setSides({ lang: ws.lang }); delete ws.lang; }
    const fin = () => { for (const k of Object.keys(draft)) delete draft[k]; if (relang) setTimeout(() => location.reload(), 50); else render(); };
    if (Object.keys(ws).length) jobs.push(other ? (other.settings = { ...other.settings, ...ws }, other.save(ws)) : setDisplay(ws));
    if (!jobs.length) return fin();
    Promise.all(jobs).then(fin, e => { alert("Could not save the settings: " + (e && e.message || e)); render(); });
  };
  const leave = () => { if (changed.length && !confirm(changed.length + (changed.length === 1 ? " change is" : " changes are") + " not applied. Leave without applying them?")) return; undo(); done(); };
  // laptop: the explanation of the row under the mouse (or keyboard) shows in the bottom bar
  const footText = other ? "Settings of the workspace " + other.name + ": every user of it sees the same. Changes take effect when you tap Apply."
    : can ? "For the whole workspace: every user and every laptop or phone sees the same. Changes take effect when you tap Apply."
    : "Set by your administrator for the whole workspace. The language, text size and colours (Aa) are yours to choose.";
  const foot = h("div", { class: "s pg-desc" }, footText);
  const tell = t => () => { foot.textContent = t || footText; };
  // one setting: label, the chosen option's explanation, and the options as a segmented control
  const row = (label, key, opts, extra, rcls) => { const cur = opts.find(o => o[0] === d[key]) || opts[0];
    const lock = !can && key !== "lang";
    return h("div", { class: "set-row" + (key in draft ? " chg" : "") + (rcls ? " " + rcls : ""), onmouseenter: tell(label + ": " + (cur[2] || "")), onmouseleave: tell(), onfocusin: tell(label + ": " + (cur[2] || "")) },
      h("div", { class: "set-l" }, h("b", {}, label), cur[2] && h("span", { class: "s" }, cur[2])),
      h("div", { class: "set-r" }, h("div", { class: "seg-g", role: "radiogroup", "aria-label": label }, opts.map(([id, text]) =>
        h("button", { class: d[key] === id ? "on" : "", role: "radio", "aria-checked": d[key] === id ? "true" : "false", disabled: lock && d[key] !== id ? true : null, lang: key === "words" && id === "ta" ? "ta" : null, style: key === "font" ? "font-family:" + (FONTS.find(f => f[0] === id) || FONTS[0])[2] : null,
          onclick: () => pick({ [key]: id }) }, text))), extra || null)); };
  const tabChg = {};
  const card = (title, sub, ...rows) => { const t = TAB_OF[title] || "general";
    if (rows.some(r => r && r.classList && r.classList.contains("chg"))) tabChg[t] = true;
    return t !== setTab ? null : h("section", { class: "card set-card" }, h("div", { class: "set-h" }, h("h3", {}, title), sub && h("span", { class: "s" }, sub)), ...rows); };
  const tabsEl = h("div", { class: "set-tabs", role: "tablist" });
  const copyFrom = async () => {
    let list; try { list = (await copyHook.list()).filter(w => w.id !== (other ? other.id : copyHook.current())); } catch (e) { alert(e.message || e); return; }
    const box = h("div", { class: "modal" }), close = () => box.remove();
    const take = async w => { close(); let raw; try { raw = await copyHook.get(w.id); } catch (e) { alert(e.message || e); return; }
      const src = normDisplay(raw || {}); src.dashv = src.dashstmts === "hide" ? "hide" : src.start;
      let n = 0;
      for (const k of WS_KEYS.concat(["dashv"])) { if (NO_COPY.includes(k) || !(k in src)) continue;
        if (src[k] === base[k]) { if (k in draft) { delete draft[k]; } continue; }
        draft[k] = src[k]; n++; }
      copied = { from: w.name, n }; render(); };
    box.append(h("div", { class: "sheet cpop" }, h("div", { class: "cp-hd" }, h("b", {}, "Copy settings from"), h("span", { class: "grow" }), h("button", { class: "mini", onclick: close, title: "Close (Esc)" }, "✕")),
      h("div", { class: "s cp-sub" }, "The choices of that workspace come in as changes not applied yet: check them on each tab (• changed), then Apply. The calendar's \u201cBalance of\u201d account is not copied."),
      list.length ? list.map(w => h("button", { class: "pick", onclick: () => take(w) }, h("span", { class: "grow" }, h("span", { class: "t" }, w.name))))
        : h("div", { class: "s" }, copyHook.none ? copyHook.none() : "No other workspace.")));
    box.addEventListener("click", e => { if (e.target === box) close(); });
    box.addEventListener("keydown", e => { if (e.key === "Escape") { e.preventDefault(); close(); } });
    document.body.append(box); const f = box.querySelector("button.pick"); if (f) f.focus();
  };
  const out = h("div", { class: "set-page" },
    h("div", { class: "set-hd" }, h("h2", {}, other ? "Settings · " + other.name : "Settings"),
      changed.length ? h("span", { class: "set-pend" }, changed.length + (changed.length === 1 ? " change" : " changes") + " not applied") : h("span", { class: "s set-saved" }, "Tap a choice, then Apply"),
      h("span", { class: "grow" }),
      changed.length ? h("button", { class: "btn sec", onclick: undo }, "Undo changes") : null,
      h("button", { class: "btn", disabled: changed.length ? null : true, onclick: apply }, "Apply"),
      copyHook && copyHook.ok() && can && h("button", { class: "btn sec", onclick: copyFrom, title: "Take every setting of another workspace (you check, then Apply)" }, "Copy settings from…"),
      done && h("button", { class: "btn sec", onclick: leave }, "Close")),
    tabsEl,
    copied && changed.length ? h("div", { class: "s set-copied" }, "Copied from " + copied.from + ": " + copied.n + (copied.n === 1 ? " setting differs" : " settings differ") + ". Check each tab, then Apply.") : null,
    foot,
    h("div", { class: "set-cards" },
    !other && card("Language", "Just for you, on this device",
      // LANGUAGE (owner: "Tamil / English: if Tamil selected, all the words in Tamil"; lang.js; stage 1: menu, titles, buttons, headings, customer names)
      row("Language", "lang", [["en", "English", "The screens in English."], ["ta", "தமிழ்", "The menu, screen titles, buttons, tabs and column headings in Tamil, and customers by their Tamil name (where one is saved). More screens follow."]])),
    card("Statement sides", "The whole workspace",
      row("Balance Sheet", "bsside", [["la", "Liabilities | Assets", "Liabilities on the left, Assets on the right (also Working Capital)."], ["al", "Assets | Liabilities", "Assets on the left, Liabilities on the right (also Working Capital)."]]),
      row("Profit & Loss", "plside", [["ei", "Expenses | Income", "Expenses (Dr, loss side) on the left, Income (Cr, profit side) on the right (also Trading)."], ["ie", "Income | Expenses", "Income on the left, Expenses on the right (also Trading)."]])),
    card("Words on screen", "Every screen",
      row("Words", "words", [["en", "Payments / Receipts", "The Cash / Bank book says Pymts / Rcpts (columns Payments / Receipts); reports and other screens say Dr / Cr."],
        ["ta", "பற்று / வரவு", "Tamil on every screen: பற்று = paid out (Cr), வரவு = received (Dr)."],
        ["dc", "Dr / Cr", "Dr / Cr on every screen, the Cash / Bank book too: Cr = paid out, Dr = received."]])),
    card("Dashboard", "The first screen of the app",
      row("Opens on", "dashfirst", [["cal", "Calendar", "The Dashboard opens on the Calendar (default)."],
        ["statements", "Statements", "The Dashboard opens on the Statements (Balance Sheet / Working Capital / P & L). Needs Statements shown below; else the Calendar."],
        ["recent", "Recent entries", "The Dashboard opens on Recent entries: your own latest loans, collections and book entries."]]),
      row("Statements", "dashv", [["hide", "Hide", "No Statements tab: only the Calendar on the Dashboard, no money figures there (Reports still has the statements)."],
        ["bs", "B. Sheet", "A Statements tab (Balance Sheet, Working Capital, Profit & Loss), opening on the Balance Sheet."],
        ["wc", "W. Capital", "A Statements tab, opening on Working Capital."], ["pl", "P & L", "A Statements tab, opening on Profit & Loss."]]),
      row("Statement groups", "groups", [["closed", "Closed", "Only the group totals. Tap a group to see its accounts."], ["open", "Open", "Every group shows its accounts. Tap a group to close it."]])),
    card("Calendar", "Dashboard calendar",
      row("Each day shows", "calday", CALDAY.map(([id, label, desc]) => [id, label === "Number of entries" ? "Entries" : label === "Closing balance" ? "Balance" : label, desc]),
        d.calday !== "count" ? h("div", { class: "disp-acc" }, h("span", { class: "s" }, "Balance of"), (!other && accountField) || h("span", {}, d.calaccName || "Cash")) : null),
      row("Opens on", "calopen", [["last", "Last used", "The calendar opens on the view last used on this device: Month, Week or Active days (default)."],
        ["month", "Month", "The calendar always opens on the whole month."], ["week", "Week", "The calendar always opens on the week (from the company's Week start day)."],
        ["active", "Active days", "The calendar always opens on Active days: only the days of the month that have entries, loans, collections or standing entries due, as big cards. For a business that enters on a few days only (e.g. every Monday)."]]),
      row("Look", "calstyle", CALSTYLE.map(([id, label, desc]) => [id, h("span", { class: "cs-opt" }, calPreview(h, id), label), desc]))),
    card("Cash / Bank book", null,
      row("Books", "books", BOOKS.map(([id, label, desc]) => [id, id === "cash" ? "Cash book only" : "Cash and Bank", desc])),
      row("Columns", "bookcols", [["dos", "Payments first", "Like the old DOS book: Type Pymts / Rcpts, the Payments column, then Receipts (Tamil: பற்று, then வரவு). The ledger still shows Dr, then Cr."],
        ["dc", "Receipts first", "The Dr column (money received) first, then Cr (money paid out), like the ledger and reports."]]),
      (!other && bankRow) || null),
    card("Screen", "Laptop and tablet",
      row("Menu and top bar", "screen", [["full", "Hide on every screen", "More room on every screen: the side menu is hidden and the top bar is drawn smaller (focus); ☰ at its start brings back the menu and the normal top bar."],
        ["std", "Always show", "The side menu and the normal top bar always show; ⤢ at the start of the top bar switches to focus."]]),
      // owner: "the slim top bar make it a little bit big (give setting) - focused mode" (migration 097)
      row("Top bar in focus", "focustop", [["s", "Small", "The smallest top bar: the most room for the screen."], ["m", "Medium", "A little bigger: easier to read and tap (default)."],
        ["l", "Large", "Bigger still, but not changed by the Aa text size."]]),
      row("Collections", "colllay", [["std", "Standard", "Title line, the date in its own box, roomy lines, the buttons under the lines."],
        ["slim", "Slim bar", "Title, date, Line and the Close / Save buttons in ONE slim bar on top: about 2 more lines."],
        ["compact", "Compact", "The slim bar and compact one-line rows: almost twice the lines on the screen."],
        ["focus", "Focus", "Compact, and the side menu and top bar are hidden on this screen even when they show elsewhere (☰ Menu and ⌂ Home in the bar): the most lines, full width."]]),
      row("Overdue in Collections", "collod", [["red", "Show", "Each collection line shows what is overdue (“Overdue 1,500”, in red) under the due."],
        ["hide", "Hide", "No overdue on the collection lines, only the due (“7/20 · 03/08”); it still shows in the dues list (F3) and Loan reports."]])),
    // MARKS ON ENTRY LINES (owner: "Same date: coloured dot · Same collection: 2 · Over collection: !", migration 129)
    card("Marks on entry lines", "A small mark at the left of a line, before its number (the tip says what); the line is still allowed",
      ...[["Same due date (Loans)", "mkdate", "dot", "A due on the same date as another due of the loan."],
          ["Same loan twice (Collections)", "mkdup", "count", "The same loan on two or more lines of the day (Count shows how many)."],
          ["Over collection (Collections)", "mkover", "bang", "More than is due today, or over the loan balance (that one in red)."],
          ["Same entry twice (Cash / Bank book)", "mkbook", "count", "The same A/C head, side and amount on two lines of the day."]].map(([t, k, def, why]) =>
        row(t, k, MARKS.map(([id, sym, label]) => [id, id === "dot" ? "● Dot" : id === "count" ? "2 Count" : id === "off" ? "None" : sym, why + (id === def ? " (standard)" : "")])))),
    card("Collections", "Every collection sheet of the workspace",
      row("Paid in", "collpay", [["cash", "Always Cash", "No Paid in column: every collection goes to Cash. Each line has a Mode (Bank / Col Ac) for the totals only."],
        ["multi", "Multiple selection", "A Paid in column: each line goes to Cash or a bank book (or a collector's account set up as a bank book). The Mode stays too."]]),
      row("Totals at the bottom", "colltot", [["line", "Line totals", "The total row shows the totals of each Line (collection route); tap or F6 for the full list."],
        ["mode", "Mode totals", "The total row shows the totals of each Mode: Bank / Col Ac; tap or F6 for the full list."]]),
      // DUES LIST POSTPONE LIMIT (owner chose "agents limited"; migration 141 key ppdays): how far an agent may move a due
      row("Dues list: agent may postpone", "ppdays", [["7", "7 days", "An agent can move a due at most 7 days after its due date; a manager or administrator any date. A note is always needed."],
        ["14", "14 days", "An agent can move a due at most 14 days after its due date (standard); a manager or administrator any date. A note is always needed."],
        ["30", "30 days", "An agent can move a due at most 30 days after its due date; a manager or administrator any date. A note is always needed."],
        ["0", "No limit", "Agents can postpone to any date. A note is still needed."]]),
      row("Collected on", "collgap", [...new Set(["0", "6", d.collgap])].sort((a, b) => a - b).map(n => n === "0"
        ? ["0", "Same as posting date", "No Coll. on column: every collection is collected on the date of the sheet (the posting date); loans have no Effective date box (it is the loan date)."]
        : [n, "Up to " + n + " days after", "A Coll. on column: each line keeps the day the money came, from the posting date (the sheet) to " + n + " days after it (never before). The loan reports (days late, NPA, rates) go by it; the accounts post on the sheet date. Loans get an Effective date with the same rule: the dues start from it."]))),
    (FONTS.forEach(f => loadFont(f[0])), null),   // each choice shows in its own font
    card("Font", "Every screen and print, the whole workspace",
      row("Font style", "font", FONTS.map(([id, label, , , desc]) => [id, label, desc])),
      h("div", { class: "s fig-eg", style: "font-family:var(--font)" }, "Looks like: RENT FOR NOVEMBER 1,600.00 · வரவு / பற்று 4,49,750.00")),
    // REPORT TABLES (owner: "any table format designs to set in settings?"; migration 092): the look and the row height of
    // report tables (the standard grid and Loan reports), with a small sample drawn in the choices being picked
    // MENU RAIL (owner chose option C, "different color / style options to set in settings"; migration 094; laptop / tablet)
    card("Menu", "The icon rail on the left and the Back buttons (laptop / tablet), the whole workspace",
      row("Colours", "railstyle", [["dark", "Dark", "The app colour with white icons (as first shown)."], ["light", "Light", "White rail, icons and names in the app colour."],
        ["soft", "Soft", "A light tint of the app colour, dark icons."], ["black", "Black", "Near-black rail with white icons: strongest contrast."]]),
      row("Show", "raillbl", [["labels", "Icon and name", "Each icon with its name under it."], ["icons", "Icons only", "A narrower rail: icons only, the name shows as a tip."]]),
      row("Back button", "backclr", [["good", "Green", "Suggested: calm, easy to spot, never mistaken for a warning or an error."], ["accent", "Theme colour", "The same colour as the app's buttons and links."],
        ["warn", "Amber", "The amber / brown used before."], ["ink", "Dark", "Dark grey (light in the dark themes): the quietest."]]),
      h("div", { class: "s back-eg" }, h("span", { class: "btn sec back-sample", "aria-hidden": "true", style: "--back:var(--" + d.backclr + ")" }, "‹ Back to Loan status"), " Esc = one step back · on a screen's first step Esc = the Dashboard"),
      h("div", { class: "rail-eg rail rs-" + d.railstyle + " rl-" + d.raillbl }, [["✍", "Entry/Edit"], ["📊", "Reports"], ["⚙", "Settings"], ["✨", "Extra"]]
        .map(([i, t], k) => h("span", { class: "rail-b" + (k === 1 ? " on" : "") }, h("i", {}, i), h("span", { class: "rail-t" }, t))))),
    // READY-MADE (owner: "like this design, but like TBrowse"): one tap sets all the rows of the card (still a draft until Apply)
    card("Report tables", ["Reports, the whole workspace · Ready-made: ", h("span", { class: "tl-pre" }, [["Sleek", { tblook: "popup", tbrow: "normal", tbcolor: "theme", tbhead: "tint", tbcursor: "frame", tbtotal: "plain", tbframe: "slim" }], ["Paper", { tblook: "paper", tbrow: "normal", tbcolor: "brown", tbhead: "tint", tbcursor: "frame", tbtotal: "plain" }],
          ["TBrowse", { tblook: "grid", tbrow: "compact", tbcolor: "theme", tbhead: "solid", tbcursor: "frame", tbtotal: "tint" }],
          ["Modern", { tblook: "stripes", tbrow: "normal", tbcolor: "theme", tbhead: "tint", tbcursor: "frame", tbtotal: "tint" }]]
          .map(([t, v]) => h("button", { class: "mini", disabled: can ? null : true, title: "Set all the rows below to the " + t + " look (Apply saves it)", onclick: () => pick(v) }, t)))],
      row("Lines", "tblook", [["lines", "Lines", "A thin line under each row (as before)."], ["stripes", "Stripes", "Every other row lightly shaded, no lines: easy to follow a row across."],
        ["boxes", "Boxes", "Lines between the columns too, like a ledger or a spreadsheet."], ["clean", "Clean", "No lines between rows: the quietest look; totals keep their lines."],
        ["popup", "Sleek", "Like the search pop-ups (owner: \u201csleek / perfect for me\u201d; the standard): 13 px text, thin row lines only, close rows, the chosen line darker and semi-bold with a coloured edge."],
        // MORE LOOKS WITH LINES (owner: "I need some more table styles with horizontal / vertical lines")
        ["cols", "Columns", "Only up-and-down lines between the columns, no lines across: figures stay in their column."],
        ["grid", "Full grid", "Every cell in a box: lines across and up-and-down, a darker line under the headings."],
        ["ledger", "Ledger book", "Like a paper account book: light lines across, coloured lines between the columns, a double line over the totals."],
        ["shaded", "Shaded grid", "Full grid with shaded headings and every other row lightly shaded."],
        // PAPER (owner, showing Loan detail's Dues table in the Ledger paper colours: "make like this design / colours, but like TBrowse")
        ["paper", "Paper", "Quiet headings and lines like a printed page, in the colours of the Aa style."]], null, "set-wrap"),
      row("Rows", "tbrow", [["compact", "Compact", "Low rows: the most lines on the screen."], ["normal", "Normal", "As before."], ["roomy", "Roomy", "Taller rows: easier to read."]]),
      // REPORT TABLE COLOURS (owner: "a nice look combining TBrowse style and a modern look; the header looks light; give
      // me settings separately"; migration 102): the colour, the headings, the cursor and the grand total, each on its own
      // no Colour row any more: tables take the Aa style's colour (owner: "follow the style set in Aa")
      row("Headings", "tbhead", [["light", "Light", "Small grey headings (as the Lines look draws them)."], ["tint", "Tinted", "Format B: a light band of the colour, bold coloured headings, a line of the colour under them (the standard)."],
        ["solid", "Solid", "The colour with white text: the TBrowse look."], ["dark", "Dark", "Near-black with white text: the strongest."]]),
      row("Grid bar", "tbbar", [["full", "Full", "The line above each report grid: title, ⤒ ⇞ ⇟ ⤓, Find box, ⌨ Keys and \u201cLine n of N\u201d."],
        ["slim", "Slim", "Only the title and the Find box: the keys still work."], ["off", "Off", "No line at all: the keys still work, and typing shows the Find box in the grid's corner."]]),
      row("Border in use", "tbframe", [["none", "None", "No border round a report table, also while you scroll or move in it."],
        ["slim", "Slim", "A thin line of the colour round the table while it has the cursor (the standard)."], ["bold", "Bold", "A thick line of the colour while it has the cursor (as before)."]]),
      row("Grand total", "tbtotal", [["plain", "Plain", "As the Lines look draws it."], ["tint", "Tinted", "A light tint of the colour."], ["solid", "Solid", "The colour with white text."]]),
      h("div", { class: "tl-eg", "data-tbcolor": d.tbcolor, "data-tbhead": d.tbhead, "data-tbcursor": d.tbcursor, "data-tbtotal": d.tbtotal },
        h("table", { class: "lr-t gd-t tl-own tl-" + d.tblook + " trh-" + d.tbrow },
        h("thead", {}, h("tr", {}, h("th", {}, "Customer"), h("th", { class: "n" }, "Loan"), h("th", { class: "n" }, "Balance"))),
        h("tbody", {}, h("tr", { class: "grp" }, h("td", { colspan: 3 }, "East Route · 2 loans")),
          [["Customer one", "1,00,000", "40,000"], ["Customer two", "50,000", "12,500"]]
          .map((r, i) => h("tr", { class: i === 1 ? "gd-cur" : null }, h("td", {}, r[0]), h("td", { class: "n" + (i === 1 ? " gd-cc" : "") }, r[1]), h("td", { class: "n" }, r[2])))),
        h("tfoot", {}, h("tr", { class: "tot" }, h("td", {}, "Total"), h("td", { class: "n" }, "1,50,000"), h("td", { class: "n" }, "52,500")))))),
    card("Print", "Printed reports, the whole workspace",
      row("Text size", "prsize", [["s", "Small", "Printed reports a little smaller (90%): more lines on a page."], ["n", "Normal", "Printed reports at the normal size."],
        ["l", "Large", "Printed reports 115%: easier to read; wide reports may need landscape."], ["xl", "Extra large", "Printed reports 130%: for weak eyesight; choose landscape for wide reports."]]),
      row("Text weight", "prweight", [["n", "Normal", "Clear black text."], ["b", "Dark", "Thicker, darker text: for printers that print light."]]),
      h("div", { class: "s fig-eg" }, "Only paper changes; the screen keeps each person's own text size (Aa).")),
    card("Loans", "The whole workspace",
      row("NPA after closing date +", "npa_days", [...new Set(["90", "120", "150", "180", d.npa_days])].sort((a, b) => a - b).map(n => [n, n + " days",
        "A running loan becomes NPA by itself when its closing date (last due) is more than " + n + " days ago (until the balance is paid); loans can also be marked NPA by hand (Entries > NPA & Write-off). The same number sets Old arrears. Any other number: Loan reports > NPA."])),
      // SMALL SHORT (owner: a due paid 100 short made every later due look late; "% tolerance, for a 500 due 100 is 20%")
      row("Small short: % of the due", "shortpct", [["0", "Off", "A due is paid only when paid in full (standard): a short of even 1 rupee keeps it Part paid and makes the later dues look late."],
        ...["0.5", "1", "2"].map(p => [p, p + "%", "A due short by at most " + p + "% of it (and at most the cap below) counts as PAID on the day its money came: status, days late, NPA days, Forecast and the Dues list. The short still shows (\"short 100\") and stays in the balance and Pending. The last due must be paid in full."])]),
      // PAYING RECENTLY (owner, 28/12/2026; migration 170): Dues list > Weekly monitoring > Rest
      row("Paying recently (Weekly monitoring · Rest)", "rpdays", ["15", "30", "45", "60"].map(n => [n, n + " days",
        "Dues list: a loan with an unpaid past due and a receipt within the last " + n + " days stays on Weekly monitoring (🔄 on the Rest tab when no due falls in the week)." + (n === "30" ? " (standard)" : "")])),
      // GRACE DAYS BY LOAN TYPE (owner, 28/12/2026: a monthly due on Sunday paid on Monday showed as missed; "apply grace
      // logic for monthly or every 2 weeks loans"; migration 176). Daily: none; any other N days: about N / 4 (at most 7)
      row("Grace · Weekly", "grw", ["0", "1", "2", "3"].map(n => [n, n === "0" ? "None" : n + (n === "1" ? " day" : " days"),
        "This week, Weekly loans: a due counts as missed " + (n === "0" ? "the day after its date" : "only when it is still unpaid " + n + (n === "1" ? " day" : " days") + " after its date") + "." + (n === "0" ? " (standard)" : "")])),
      row("Grace · Every 10 days", "gr10", ["0", "2", "3", "5"].map(n => [n, n === "0" ? "None" : n + (n === "1" ? " day" : " days"),
        "This week, Every 10 days loans: a due counts as missed " + (n === "0" ? "the day after its date" : "only when it is still unpaid " + n + (n === "1" ? " day" : " days") + " after its date") + "." + (n === "3" ? " (standard)" : "")])),
      row("Grace · Every 2 weeks / 15 days", "gr14", ["0", "2", "3", "5", "7"].map(n => [n, n === "0" ? "None" : n + (n === "1" ? " day" : " days"),
        "This week, Every 2 weeks / 15 days loans: a due counts as missed " + (n === "0" ? "the day after its date" : "only when it is still unpaid " + n + (n === "1" ? " day" : " days") + " after its date") + "." + (n === "3" ? " (standard)" : "")])),
      row("Grace · Monthly", "grm", ["0", "3", "5", "7", "10"].map(n => [n, n === "0" ? "None" : n + (n === "1" ? " day" : " days"),
        "This week, Monthly loans: a due counts as missed " + (n === "0" ? "the day after its date" : "only when it is still unpaid " + n + (n === "1" ? " day" : " days") + " after its date") + "." + (n === "7" ? " (standard)" : "")])),
      row("Follow-up: a due is behind after", "fugrace", ["0", "3", "6", "10"].map(n => [n, n === "0" ? "Its date" : n + " days",
        "Loan reports > Follow-up and the Dues list: a due counts as behind " + (n === "0" ? "the day after its date" : n + " days after its date") + "; paid within that, it is not chased." + (n === "6" ? " (standard)" : "")])),
      // THE WORD (owner: "everywhere Pending / Overdue as a setting; in their language overdue is Pending"): odW()
      row("Dues not paid on time", "odword", [["over", "Overdue", "Screens and prints say Overdue (standard): \u201cOverdue 1,500\u201d, Overdue ageing, Overdue now."],
        ["pend", "Pending", "Screens and prints say Pending instead of Overdue: \u201cPending 1,500\u201d, Pending ageing, Pending now (Loan status already says Pending)."]]),
      // SLIM LOAN COLUMN (owner, 31/12/2026: "Loan details meant for reducing columns but it grows with symbols etc. Make a
      // setting to show status ... Arrear symbol like"; migration 193): what the Loan note shows and how the marks show
      row("Loan column in reports", "lnote", [["full", "Full", "Loan date – closing date · type · amount · dues paid(total) late↓ (standard)."],
        ["short", "No dates", "Type · amount · dues: 2WK · 25L · 6(10) 2↓. The dates are in the ⓘ card."],
        ["dues", "Dues only", "Only the dues: 6(10) 2↓. Everything else is in the ⓘ card."]]),
      row("Status marks", "lmark", [["words", "Words", "The Arrears / NPA tags by the customer and \u201c\u00b7 31d over\u201d in the Loan column (standard)."],
        ["dot", "Dots", "A small coloured dot instead (orange Arrears, red NPA, green Kept live; the days over red); the meaning shows on pointing."],
        ["off", "Off", "No tags and no days over (the State / Group buttons still pick them)."]]),
      // SWITCH (owner: "keep the old loan details as it is; put some flag to switch to this new logic"; migration 146)
      row("Dues list: a payment pays", "duewk", [["old", "Oldest due first", "As before (standard): in the Dues list, as in Loan detail, every payment pays the oldest unpaid due first, so a customer behind on old dues shows this week's due as Open although he paid it."],
        ["week", "This week's due first", "Only the Dues list: money received in the week first pays the week's due (Posted), the rest the older dues (Overdue, Past dues). Loan detail, Loan reports and the accounts stay oldest first."]]),
      row("Small short: at most", "shortcap", ["100", "500", "1000"].map(c => [c, "₹" + nf(Number(c), { count: true }), "The rupee cap: with 1%, a 5,50,000 due tolerates ₹" + c + " at most, a 10,000 due ₹100, a 500 due ₹5. Only used when the % is not Off."]))),
    card("Figures", "Every screen and print",
      row("Grouping", "figs", [["in", "1,00,000", "Indian: lakh and crore commas (1,00,000 · 1,00,00,000)."], ["intl", "100,000", "International: thousand commas (100,000 · 10,000,000)."]]),
      row("Paise (.00)", "paise", [["none", "No .00", "No .00 on any screen: 1,500 (an amount with paise still shows them: 1,500.50)."],
        ["auto", "Accounts only", "Accounts screens show .00 (1,500.00); loans and collections show whole rupees (1,500)."],
        ["always", "Always .00", "Every amount with .00, loans and collections too (1,500.00)."]]),
      row("Show in", "units", [["rs", "Rupees", "Full rupees everywhere (1,88,000)."], ["k", "1000s", "Summary screens in thousands: 1,88,000 shows as 188.00."],
        ["l", "Lakhs", "Summary screens in lakhs: 1,88,000 shows as 1.88."], ["cr", "Crores", "Summary screens in crores: 1,88,00,000 shows as 1.88."]]),
      row("Thousand key", "thou", [["k", "K", "In any amount box, K right after a number = thousand: 50K = 50,000 (L = lakh, C = crore)."],
        ["t", "T", "In any amount box, T right after a number = thousand: 50T = 50,000 (L = lakh, C = crore; K does nothing)."]]),
      // a live example (owner: the choices' meaning was not clear; laptop hides each row's explanation)
      h("div", { class: "s fig-eg" }, "Looks like: Cash book " + nf(125000, { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " · Loan " + nf(15000) +
        " · Balance Sheet " + nfu(1250000, { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + (unitNote() ? " (" + unitNote() + ")" : "")),
      d.units !== "rs" && h("div", { class: "s fig-eg" }, "Summary screens: Dashboard, calendar totals, Trial Balance, P&L, Balance Sheet, Working Capital, Loan status, Line balances, Forecast, NPL. Entry screens, the Day book, ledgers and a single loan's dues stay in rupees.")),
    card("Ledger and statements", "Dashboard and Reports",
      row("Narration (Day book / Ledger)", "nrbold", [["off", "Normal", "The narration under an entry in its normal weight."],
        ["all", "Bold", "Every narration under an entry in bold."],
        ["loans", "Bold for loans", "Only the narration of a loan entry (the customer's name) in bold; the others normal."]]),
      row("Narration size", "nrsize", [["n", "Normal", "Smaller than the entry line (as before)."], ["l", "Bigger", "The same size as the entry line."]]),
      row("Phone ledger balance", "runbal", [["show", "Show", "A small grey \u201cBal\u201d under each amount."], ["hide", "Hide", "Only the amounts; the opening and closing balance still show."]]),
      row("Group entries in a ledger", "grpdrill", [["off", "No drill down", "A line of a loan, journal or collection (\u201cHead + 3 more\u201d) does nothing when tapped."], ["on", "Drill down", "Tapping such a line shows the whole group of entries tied together."]]),
      row("Dr / Cr columns", "dcorder", d.words === "ta"
        ? [["dr", "வரவு | பற்று", "Ledger, Trial Balance and Common Trial Balance, the cash book way: வரவு = Dr (received, the first column), பற்று = Cr (paid out). Cash shows under வரவு."],
           ["cr", "பற்று | வரவு", "Ledger, Trial Balance and Common Trial Balance, the accounts book way (like the old DOS Debit / Credit): பற்று = Dr (debit, the first column), வரவு = Cr (credit). Cash shows under பற்று. Other screens keep வரவு = Dr."]]
        : [["dr", dcWords().dr + " | " + dcWords().cr, "Ledger, Trial Balance and Common Trial Balance: the " + dcWords().dr + " (Dr) column first, then " + dcWords().cr + " (the standard)."],
           ["cr", dcWords().cr + " | " + dcWords().dr, "Ledger, Trial Balance and Common Trial Balance: the " + dcWords().cr + " (Cr) column first, then " + dcWords().dr + ". Each figure stays in its own column; only the order changes."]]),
      row("Trial Balance", "tbcols", [["closing", "Closing Dr / Cr", "Only each account's closing balance, Dr or Cr."], ["full", "With movements", "Also Opening and the year's Dr and Cr movements (laptop and print)."]]),
      row("Other side", "neg", NEG.map(([id, label, desc]) => [id, id === "brackets" ? "Brackets" : id === "group" ? "Move group" : "Move A/c", desc])))));
  tabsEl.append(...SET_TABS.map(([id, t]) => h("button", { class: "seg" + (setTab === id ? " on" : ""), role: "tab", "aria-selected": setTab === id ? "true" : "false",
    onclick: () => { setTab = id; render(); } }, t, tabChg[id] ? h("span", { class: "set-dot", title: "Changes not applied" }, " •") : null)));
  return out;
}

// NO "PAID IN" ACCOUNT IN THE ACTIVITY (owner: "client wanted to remove CASH A/C in the activity log; check everywhere"):
// a collection line's "paid in" (Cash / a bank book) shows only with Settings > Collections > Paid in = Multiple selection;
// with Always Cash every line goes to Cash, so it says nothing (the record keeps it)
export const paidInOk = k => k !== "paid in" || getDisplay().collpay === "multi";
// THE WORD FOR DUES NOT PAID ON TIME (owner: "every where we need Pending / Over Due as a setting"; App setting odword):
// odW() = "Overdue" / "Pending", odW(1) = "overdue" / "pending". EVERY NEW loan screen text says it through odW().
export const odW = lower => { const w = getDisplay().odword === "pend" ? "Pending" : "Overdue"; return lower ? w.toLowerCase() : w; };
