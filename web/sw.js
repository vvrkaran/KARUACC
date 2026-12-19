// Minimal offline shell: the app files load without network. (Data sync for collections comes in a later step.)
const V = "shell-v148";
const FILES = ["./", "index.html", "app.js", "voucher.js", "voucher-dos.js", "years.js", "journal.js", "picker.js", "reports.js", "loanreports.js", "opening.js", "loans.js", "rate.js", "collections.js", "display.js", "import.js", "importloans.js", "dashboard.js", "calendar.js", "bankimport.js", "bankbooks.js", "pdfstatement.js", "workspaces.js", "logins.js", "ledgeredit.js", "layout.js", "datebox.js", "leave.js", "calc.js", "pwbox.js", "bills.js", "stmtread.js", "stmtanalyse.js", "stmtanalyser.js", "styles.css", "config.js", "icon.svg"];
self.addEventListener("install", e => { e.waitUntil(caches.open(V).then(c => c.addAll(FILES)).then(() => self.skipWaiting())); });
self.addEventListener("activate", e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== V).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener("fetch", e => {
  const u = new URL(e.request.url);
  if (e.request.method !== "GET" || u.origin !== location.origin) return;   // never cache API calls
  e.respondWith(fetch(e.request).then(r => { const c = r.clone(); caches.open(V).then(x => x.put(e.request, c)); return r; }).catch(() => caches.match(e.request)));
});
