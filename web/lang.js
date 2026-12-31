// LANGUAGE: ENGLISH / தமிழ் (owner: "a setting Tamil / English: if Tamil is selected all the words translated in Tamil"; stage 1 =
// the menu, screen titles, buttons, tabs, filter labels and column headings, and the customers' Tamil names (parties.name_ta,
// migration 098) wherever a customer name is shown). "Just for you": each person on their own device (display.js getSides lang).
// The screens are still written in English: once Tamil is chosen, a watcher (MutationObserver) puts the Tamil word in place of
// every text that is EXACTLY one of the words below (plus a few patterns: "‹ Back to X", "X - CODE", "+ New X"), as soon as it
// is drawn, before the screen shows. Typed values (inputs) are never changed. A NEW screen word: add it to TA.
// Stage 2 (Settings, notes, pop-ups) and stage 3 (messages) add more words here.
export const TA = {
  // menu, groups, report tabs
  "Dashboard": "டாஷ்போர்டு", "Master": "மாஸ்டர்", "Transactions": "பரிவர்த்தனைகள்", "Reports": "அறிக்கைகள்", "REPORTS": "அறிக்கைகள்",
  "Accounts": "கணக்குகள்", "Loans": "கடன்கள்", "Common": "பொது", "Settings": "அமைப்புகள்", "Extras": "கூடுதல்", "Under Dev": "உருவாக்கத்தில்",
  "Recent": "சமீபத்தியவை", "Entry / Edit": "பதிவு / திருத்தம்", "Entries": "பதிவுகள்", "Entry/Edit": "பதிவு/திருத்தம்", "Extra": "கூடுதல்", "Reports - Accounts": "அறிக்கைகள் - கணக்குகள்", "Reports - Loans": "அறிக்கைகள் - கடன்கள்", "Work": "பணி",
  "Cash / Bank book": "ரொக்கம் / வங்கிப் புத்தகம்", "Cash book": "ரொக்கப் புத்தகம்", "Bank book": "வங்கிப் புத்தகம்",
  "Journals": "பொதுப் பதிவுகள்", "Opening balances": "தொடக்க இருப்புகள்", "Collections": "வசூல்", "My collections": "என் வசூல்", "Approve collections": "வசூல் ஒப்புதல்", "Waiting": "காத்திருப்பு", "Approved": "ஒப்புதல் ஆனது", "Rejected": "நிராகரிப்பு", "Bank import": "வங்கி இறக்குமதி",
  "Reconciliation": "சரிபார்ப்பு", "Ledger": "பேரேடு", "Trial Balance": "இருப்பாய்வு", "Profit & Loss": "லாப நஷ்டம்",
  "Balance Sheet": "ஐந்தொகை", "Working Capital": "நடைமுறை மூலதனம்", "Day book": "நாளேடு", "Trading": "வியாபாரக் கணக்கு",
  "Loan status": "கடன் நிலை", "Line balances": "லைன் நிலுவைகள்", "Line status": "லைன் நிலை", "Forecast": "வசூல் எதிர்பார்ப்பு", "Loan detail": "கடன் விவரம்",
  "Loans & Collections": "கடன்கள் & வசூல்", "Loans & collections": "கடன்கள் & வசூல்", "Closed loans": "முடிந்த கடன்கள்",
  "Loans given": "கொடுத்த கடன்கள்", "Loan reports": "கடன் அறிக்கைகள்", "Statements": "நிதி அறிக்கைகள்",
  "Customers": "வாடிக்கையாளர்கள்", "Customer": "வாடிக்கையாளர்", "Line Master": "லைன் பட்டியல்", "A/C Master": "கணக்குப் பட்டியல்",
  "Account groups": "கணக்குக் குழுக்கள்", "Chart of accounts": "கணக்கு வரைபடம்", "Account chart": "கணக்கு வரைபடம்",
  "Standing entries": "நிலையான பதிவுகள்", "Companies": "நிறுவனங்கள்", "Users": "பயனர்கள்", "Workspaces": "பணியிடங்கள்",
  "App settings": "செயலி அமைப்புகள்", "Activity log": "செயல்பாட்டுப் பதிவு", "Recent entries": "சமீபத்திய பதிவுகள்",
  "Statement Analyser": "வங்கி அறிக்கை ஆய்வு", "Posting Accounts Assignment": "பதிவுக் கணக்கு ஒதுக்கீடு", "Period lock": "காலப் பூட்டு",
  "Import (old DOS)": "இறக்குமதி (பழைய DOS)", "Menu & Dashboard": "மெனு & டாஷ்போர்டு", "Calculator (F9)": "கணிப்பான் (F9)",
  "Get the latest version": "புதிய பதிப்பைப் பெறு", "Financial years": "நிதியாண்டுகள்",
  // top bar and buttons
  "⌂ Home": "⌂ முகப்பு", "Home": "முகப்பு", "Sign out": "வெளியேறு", "Save": "சேமி", "Close": "மூடு", "Save & close": "சேமித்து மூடு",
  "Print": "அச்சிடு", "Apply": "செயல்படுத்து", "Cancel": "ரத்து", "Delete": "நீக்கு", "Clear": "அழி", "✎ Edit": "✎ திருத்து",
  "⌨ Keys": "⌨ விசைகள்", "Undo": "செயல்தவிர்", "Undo changes": "மாற்றங்களைத் தவிர்", "Show inactive": "செயலற்றவையும் காட்டு",
  "OK": "சரி", "Keep working": "தொடர்ந்து பணிபுரி", "Close without saving": "சேமிக்காமல் மூடு", "⋯ More": "⋯ மேலும்",
  "Delete loan": "கடனை நீக்கு", "New loan": "புதிய கடன்", "+ New loan": "+ புதிய கடன்", "+ Add entry": "+ பதிவு சேர்",
  "Copy settings from…": "அமைப்புகளை நகலெடு…", "Package": "தொகுப்பு", "அ Fill Tamil names": "அ தமிழ்ப் பெயர்களை நிரப்பு",
  // filters, tabs, periods
  "As on": "தேதிப்படி", "From": "முதல்", "To": "வரை", "By": "வாரியாக", "Show": "காட்டு", "Line": "லைன்", "All lines": "எல்லா லைன்களும்",
  "Week": "வாரம்", "Month": "மாதம்", "Day": "நாள்", "Today": "இன்று", "Calendar": "நாள்காட்டி", "Active days": "செயல் நாட்கள்",
  "Current month": "இந்த மாதம்", "Last month": "கடந்த மாதம்", "Last 3 months": "கடந்த 3 மாதங்கள்", "Tap a period": "காலத்தைத் தொடவும்",
  "Show its lines": "அதன் லைன்கள்", "Customer list": "வாடிக்கையாளர் பட்டியல்", "Running": "நடப்பில்", "All": "அனைத்தும்",
  "Live loans": "நடப்புக் கடன்கள்", "NPA loans": "NPA கடன்கள்", "Live and NPA": "நடப்பு & NPA", "Format": "வடிவம்", "Condition": "நிபந்தனை",
  "Full": "முழு", "Balance only": "இருப்பு மட்டும்", "Totals by": "மொத்தம் வாரியாக", "Grouped by": "குழு வாரியாக",
  // column headings
  "No": "எண்", "No.": "எண்", "#": "#", "Date": "தேதி", "Amount": "தொகை", "Balance": "இருப்பு", "Narration": "குறிப்பு",
  "Particulars": "விவரங்கள்", "Phone": "தொலைபேசி", "Area": "பகுதி", "Address": "முகவரி", "Notes": "குறிப்புகள்",
  "Customer name": "வாடிக்கையாளர் பெயர்", "Tamil name": "தமிழ்ப் பெயர்", "Loan": "கடன்", "Loan date": "கடன் தேதி",
  "Loan amt": "கடன் தொகை", "Loan amount": "கடன் தொகை", "Interest": "வட்டி", "Documents": "ஆவணக் கட்டணம்", "Due": "தவணை",
  "Dues": "தவணைகள்", "Due date": "தவணை தேதி", "Overdue": "தவறிய தவணை", "Collected": "வசூலானது", "Last paid": "கடைசியாகச் செலுத்தியது",
  "Paid": "செலுத்தியது", "Pending": "நிலுவை", "Receipts": "வரவுகள்", "Total": "மொத்தம்", "Paid in": "செலுத்திய கணக்கு",
  "Mode": "முறை", "Type": "வகை", "Rate %": "வட்டி %", "Status": "நிலை", "Closed": "முடிந்தது", "Last due": "கடைசி தவணை",
  "Due till now": "இதுவரை தவணை", "Sl.No": "வ.எண்", "Opening balance": "தொடக்க இருப்பு", "Closing balance": "இறுதி இருப்பு",
  "Opening Balance": "தொடக்க இருப்பு", "Closing Balance": "இறுதி இருப்பு", "Account": "கணக்கு", "A/C head": "கணக்குத் தலைப்பு",
  "A/C Head": "கணக்குத் தலைப்பு", "Group": "குழு", "Company": "நிறுவனம்", "Branch": "கிளை", "Loans (count)": "கடன்கள் (எண்ணிக்கை)",
  "Period": "காலம்", "Lines": "லைன்கள்", "Next due": "அடுத்த தவணை", "Closed on": "முடிந்த தேதி", "Rate given": "கொடுத்த வட்டி",
  "Rate realized": "கிடைத்த வட்டி",
  // calendar, loan types, totals, books
  "Mon": "திங்", "Tue": "செவ்", "Wed": "புத", "Thu": "வியா", "Fri": "வெள்", "Sat": "சனி", "Sun": "ஞாயி", "Active": "செயல்",
  "Monday": "திங்கள்", "Tuesday": "செவ்வாய்", "Wednesday": "புதன்", "Thursday": "வியாழன்", "Friday": "வெள்ளி", "Saturday": "சனி", "Sunday": "ஞாயிறு",
  "Weekly": "வாராந்திரம்", "Monthly": "மாதாந்திரம்", "Line total": "லைன் மொத்தம்", "Grand total": "மொத்தம்", "Day total": "நாள் மொத்தம்",
  "Cash": "ரொக்கம்", "Bank": "வங்கி", "+ Add line": "+ வரி சேர்", "Search": "தேடு", "Coll.": "வசூல்", "Collections:": "வசூல்:", "Loans:": "கடன்கள்:",
  "Opening balance b/d": "தொடக்க இருப்பு", "Split": "பிரிவு", "Bill": "ரசீது", "Total of the day": "நாள் மொத்தம்", "Cheque": "காசோலை", "No line": "லைன் இல்லை", "Pymts": "பற்று", "Rcpts": "வரவு", "Pymt": "பற்று", "Rcpt": "வரவு", "When": "எப்போது", "Who": "யார்", "Person": "நபர்", "Details": "விவரம்", "Name": "பெயர்", "Code": "குறியீடு",
};
const PAT = [
  [/^‹ Back to (.+)$/, m => "‹ " + tr(m[1]) + " - திரும்பு"],
  [/^\+ New (.+)$/, m => "+ புதிய " + tr(m[1])],
  [/^New (.+)$/, m => "புதிய " + tr(m[1])],
  [/^Edit (.+)$/, m => tr(m[1]) + " - திருத்தம்"],
  [/^(.+?) - ([A-Z0-9]{1,12})$/, m => TA[m[1]] ? TA[m[1]] + " - " + m[2] : null],
];
const MONTHS = { January: "ஜனவரி", February: "பிப்ரவரி", March: "மார்ச்", April: "ஏப்ரல்", May: "மே", June: "ஜூன்", July: "ஜூலை",
  August: "ஆகஸ்ட்", September: "செப்டம்பர்", October: "அக்டோபர்", November: "நவம்பர்", December: "டிசம்பர்" };
PAT.push([/^(January|February|March|April|May|June|July|August|September|October|November|December)( \d{4})?$/, m => MONTHS[m[1]] + (m[2] || "")],
  [/^(\d+) loans?$/, m => m[1] + " கடன்கள்"], [/^(\d+) customers?$/, m => m[1] + " வாடிக்கையாளர்கள்"], [/^(\d+) days$/, m => m[1] + " நாட்கள்"],
  [/^(\d+) entr(y|ies)$/, m => m[1] + " பதிவுகள்"], [/^(\d+) NPA loans$/, m => m[1] + " NPA கடன்கள்"]);
const lower = new Map(Object.entries(TA).map(([k, v]) => [k.toLowerCase(), v]));
const tr = s => TA[s] || lower.get(s.toLowerCase()) || s;

function pat(s) { for (const [re, f] of PAT) { const m = s.match(re); if (m) { const r = f(m); if (r && r !== s) return r; } } return null; }
let on = false, names = new Map(), skipNames = () => false, obs = null;
const SKIP = new Set(["INPUT", "TEXTAREA", "SCRIPT", "STYLE", "SELECT", "OPTION"]);
function one(t) {
  const raw = t.nodeValue, s = raw.trim();
  if (!s || s.length > 80) return;
  let v = TA[s] || (names.size && !skipNames() ? names.get(s) : null);
  if (!v) v = pat(s);
  // "Calendar · December 2026", "Grand total · 6 loans": each part on its own
  if (!v && s.includes(" · ")) { const parts = s.split(" · "), out = parts.map(x => TA[x] || pat(x) || x); if (out.some((x, k) => x !== parts[k])) v = out.join(" · "); }
  if (v && v !== s) t.nodeValue = raw.replace(s, v);
}
export function translate(root) {
  if (!on || !root) return;
  if (root.nodeType === 3) { if (!SKIP.has(root.parentNode && root.parentNode.nodeName)) one(root); return; }
  if (root.nodeType !== 1 || SKIP.has(root.nodeName) || root.closest?.(".no-ta")) return;
  const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, { acceptNode: n => (SKIP.has(n.parentNode.nodeName) || n.parentNode.closest(".no-ta") ? 2 : 1) });
  for (let n = w.nextNode(); n; n = w.nextNode()) one(n);
  // option texts of drop-downs (their value stays)
  for (const o of root.querySelectorAll ? root.querySelectorAll("option") : []) { const s = o.text.trim(), v = TA[s]; if (v) o.text = v; }
  for (const i of root.querySelectorAll ? root.querySelectorAll("input[placeholder]") : []) {
    const p = i.placeholder.match(/^🔍 Find in (.+)$/); if (p) i.placeholder = "🔍 " + tr(p[1]) + " - தேடு";
  }
}
// start: lang "ta" turns the watcher on; loadNames() gives [{name, name_ta}]; skip() = true where English names must stay
export function startLang(lang, loadNames, skip) {
  on = lang === "ta";
  document.documentElement.lang = on ? "ta" : "en";
  if (!on) { if (obs) obs.disconnect(); obs = null; return; }
  skipNames = skip || skipNames;
  if (!obs) {
    obs = new MutationObserver(ms => { for (const m of ms) for (const n of m.addedNodes) translate(n); });
    obs.observe(document.body, { childList: true, subtree: true });
  }
  translate(document.body);
  if (loadNames) Promise.resolve(loadNames()).then(rows => {
    names = new Map((rows || []).filter(r => r.name && r.name_ta).map(r => [String(r.name).trim(), r.name_ta]));
    translate(document.body);
  }).catch(() => {});
}
export const isTamil = () => on;
